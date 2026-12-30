import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import { sql, type Kysely, type Transaction } from 'kysely';
import {
  DeviceFirmwareReasonSchema,
  parseWithSchema,
  type BoxCheckIn,
  type DeviceFirmwareRole,
  type DeviceFirmwareSendState,
  type GetDeviceFirmwareResponseDTO,
} from 'shared';

import type { Database } from '../../database/index.ts';
import { errorCode } from '../../helpers/errorCode.ts';
import { getFirmwarePath } from '../../mediaPaths.ts';
import type { FirmwareReport, NoticeReading } from '../devices/types.ts';
import { readFirmwareImage, type FirmwareImage } from './readFirmwareImage.ts';

/** No ESP32 slot is larger, whatever a check-in claims. */
const MAX_SLOT_BYTES = 16 * 1024 * 1024;
const NAME_CHARS = 100;
/** A check-in this soon after a send may have left before the notice arrived. */
const NOTICE_GRACE_MS = 60_000;

/** The names `storeFirmware` gives, so nothing else in the folder is touched. */
const STORED_NAME = /^\d+\.bin$/;
const TEMPORARY_NAME = /^[\da-f-]{36}\.tmp$/;

/** Temporary files of uploads under way, which are not leftovers. */
const liveTemporaries = new Set<string>();

interface FirmwareLogger {
  warn(message: string): void;
}

export class FirmwareFileUnknown extends Error {
  readonly statusCode = 404;
}

export class FirmwareRefused extends Error {
  readonly statusCode = 400;
}

/** Carries the error code alone: the full error names paths. */
export class FirmwareNotStored extends Error {
  readonly statusCode = 500;
}

/** What an upload has to fit. */
export interface FirmwareTarget {
  build: string;
  project: string;
  chip: number;
  slot: number;
}

export function firmwareTarget(report: FirmwareReport | null): FirmwareTarget {
  if (!report?.project || report.chip === null || !report.slot) {
    throw new FirmwareRefused("Box hasn't checked in yet");
  }
  const { build, project, chip } = report;
  const slot = Math.min(report.slot, MAX_SLOT_BYTES);
  return { build, project, chip, slot };
}

export function tooBigForSlot({ slot }: FirmwareTarget): FirmwareRefused {
  return new FirmwareRefused(
    `This firmware is bigger than the box's slot (${slot} bytes)`,
  );
}

export function firmwareFilePath(fileId: number): string {
  return join(getFirmwarePath(), `${fileId}.bin`);
}

/** What an image says of itself, once it is known to fit the device. */
function imageFor(target: FirmwareTarget, data: Buffer): FirmwareImage {
  if (data.length > target.slot) throw tooBigForSlot(target);
  const image = readFirmwareImage(data);
  if (!image) {
    throw new FirmwareRefused('This is not an ESP32 firmware image');
  }
  if (image.chip !== target.chip) {
    throw new FirmwareRefused(
      "This firmware is built for another chip than the box's",
    );
  }
  if (image.project !== target.project) {
    throw new FirmwareRefused(
      `This firmware is for ${image.project}, not ${target.project}`,
    );
  }
  if (!image.takesUpdates) {
    throw new FirmwareRefused(
      "This firmware is too old: with it, the box couldn't undo or collect updates",
    );
  }
  return image;
}

export interface FirmwareUpload {
  deviceId: number;
  target: FirmwareTarget;
  data: Buffer;
  fileName: string;
}

/**
 * Keeps an image that fits the device. The same image sent again is not stored
 * twice; it becomes the newest.
 */
export async function storeFirmware(
  db: Kysely<Database>,
  { deviceId, target, data, fileName }: FirmwareUpload,
  logger: FirmwareLogger,
): Promise<void> {
  if (data.length === 0) throw new FirmwareRefused('The file is empty');
  const image = imageFor(target, data);

  const md5 = createHash('md5').update(data).digest('hex');
  const temporaryName = `${randomUUID()}.tmp`;
  const temporary = join(getFirmwarePath(), temporaryName);
  const discard = (path: string) => rm(path, { force: true }).catch(() => {});
  let added: string | undefined;
  let pruned: number[];
  liveTemporaries.add(temporaryName);
  try {
    await mkdir(getFirmwarePath(), { recursive: true });
    await writeFile(temporary, data, { mode: 0o600, flag: 'wx' });
    pruned = await db.transaction().execute(async (trx) => {
      const [same, newest] = await Promise.all([
        trx
          .selectFrom('device_firmware_file')
          .select('id')
          .where('device_id', '=', deviceId)
          .where('md5', '=', md5)
          .where('build', '=', image.build)
          .executeTakeFirst(),
        trx
          .selectFrom('device_firmware_file')
          .select('uploaded_at')
          .where('device_id', '=', deviceId)
          .orderBy('uploaded_at', 'desc')
          .executeTakeFirst(),
      ]);
      // Strictly increasing, so two uploads in one millisecond keep their order.
      const upload = {
        file_name: displayName(fileName),
        uploaded_at: Math.max(Date.now(), (newest?.uploaded_at ?? 0) + 1),
      };

      let fileId: number;
      if (same) {
        fileId = same.id;
        await trx
          .updateTable('device_firmware_file')
          .set(upload)
          .where('id', '=', fileId)
          .execute();
      } else {
        const inserted = await trx
          .insertInto('device_firmware_file')
          .values({
            ...upload,
            device_id: deviceId,
            build: image.build,
            built_at: storedBuildTime(image.builtAt),
            size: data.length,
            md5,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        fileId = inserted.id;
        added = firmwareFilePath(fileId);
      }
      await rename(temporary, firmwareFilePath(fileId));
      return pruneRows(trx, deviceId, target.build);
    });
  } catch (error) {
    if (added) await discard(added);
    const code = errorCode(error) ?? 'unknown';
    logger.warn(
      `A firmware file could not be stored: ${describeCause(error, code)}`,
    );
    throw new FirmwareNotStored(
      `The firmware file could not be stored (${code})`,
    );
  } finally {
    await discard(temporary);
    liveTemporaries.delete(temporaryName);
  }

  // Only once the rows are gone for good, so none is left without its file.
  await removeFiles(
    pruned.map((fileId) => `${fileId}.bin`),
    logger,
  );
}

async function removeFiles(
  names: string[],
  logger: FirmwareLogger,
): Promise<void> {
  await Promise.all(
    names.map((name) =>
      rm(join(getFirmwarePath(), name), { force: true }).catch(() => {
        logger.warn(`Firmware file ${name} could not be removed`);
      }),
    ),
  );
}

/**
 * Removes the files a crash left behind, which hold the household's Wi-Fi
 * password. The folder is read before the rows, so an upload that finishes in
 * between has its row by then. Never throws: it must not stop the app starting.
 */
export async function clearStrayFirmware(
  db: Kysely<Database>,
  logger: FirmwareLogger,
): Promise<void> {
  try {
    const names = await readdir(getFirmwarePath());
    const rows = await db
      .selectFrom('device_firmware_file')
      .select('id')
      .execute();
    const known = new Set(rows.map((row) => `${row.id}.bin`));
    const strays = names.filter((name) =>
      TEMPORARY_NAME.test(name)
        ? !liveTemporaries.has(name)
        : STORED_NAME.test(name) && !known.has(name),
    );
    await removeFiles(strays, logger);
  } catch (error) {
    const code = errorCode(error) ?? 'unknown';
    if (code === 'ENOENT') return;
    logger.warn(
      `Leftover firmware files could not be cleared: ${describeCause(error, code)}`,
    );
  }
}

/** An error's name and code. Its message can name paths. */
function describeCause(error: unknown, code: string): string {
  return `${error instanceof Error ? error.name : 'unknown error'} ${code}`;
}

interface FileFacts {
  id: number;
  build: string;
  uploaded_at: number;
}

interface SendFacts {
  file_id: number | null;
  build: string;
  state: DeviceFirmwareSendState;
  sent_at: number;
}

/**
 * Why each file is kept, by its id; one that is not here can go. The previous
 * build is the last other one the device reported installed. Of the uploads not
 * installed since they were made, only the newest and one the device still has
 * to collect are kept: a build from further back can be uploaded again.
 * Both lists are newest first.
 */
function fileRoles(
  files: readonly FileFacts[],
  sends: readonly SendFacts[],
  running: string | null,
): Map<number, DeviceFirmwareRole> {
  const installed = sends.filter(({ state }) => state === 'installed');
  const before = installed.find(
    ({ build }) =>
      build !== running && files.some((file) => file.build === build),
  )?.build;
  const waiting = sends.find(({ state }) => state === 'waiting');
  const newest = files.find(
    ({ build, uploaded_at }) =>
      build !== running &&
      build !== before &&
      !installed.some(
        (send) => send.build === build && send.sent_at >= uploaded_at,
      ),
  );

  const roleOf = ({ id, build }: FileFacts): DeviceFirmwareRole | null => {
    if (build === running) return 'running';
    if (build === before) return 'previous';
    return id === newest?.id || id === waiting?.file_id ? 'uploaded' : null;
  };
  const roles = new Map<number, DeviceFirmwareRole>();
  for (const file of files) {
    const role = roleOf(file);
    if (role) roles.set(file.id, role);
  }
  return roles;
}

/** Drops the rows of files nothing keeps, and says which they were. */
async function pruneRows(
  trx: Transaction<Database>,
  deviceId: number,
  runningBuild: string,
): Promise<number[]> {
  const [files, sends] = await Promise.all([
    trx
      .selectFrom('device_firmware_file')
      .select(['id', 'build', 'uploaded_at'])
      .where('device_id', '=', deviceId)
      .orderBy('uploaded_at', 'desc')
      .execute(),
    trx
      .selectFrom('device_firmware_send')
      .select(['file_id', 'build', 'state', 'sent_at'])
      .where('device_id', '=', deviceId)
      .orderBy('sent_at', 'desc')
      .orderBy(sql`rowid`, 'desc')
      .execute(),
  ]);
  const roles = fileRoles(files, sends, runningBuild);
  const ids = files.map(({ id }) => id).filter((id) => !roles.has(id));
  if (ids.length > 0) {
    await trx
      .deleteFrom('device_firmware_file')
      .where('id', 'in', ids)
      .execute();
  }
  return ids;
}

/**
 * The uploaded name without its folders or anything that cannot be shown. It
 * always ends in `.bin`, so the serialize plugin cannot take it for a boolean,
 * a date or JSON.
 */
function displayName(uploaded: string): string {
  const base = uploaded.split(/[\\/]/).pop() ?? '';
  const stem = base
    .replace(/\p{C}/gu, '')
    .trim()
    .replace(/\.bin$/i, '');
  return `${stem.slice(0, NAME_CHARS) || 'firmware'}.bin`;
}

/** `2026-12-22T14:24:05` as `20261222T142405`, or empty when it is not known. */
function storedBuildTime(builtAt: string | null): string {
  return builtAt?.replace(/[-:]/g, '') ?? '';
}

/** The reverse of `storedBuildTime`. */
function separatedBuildTime(stored: string): string | null {
  if (!stored) return null;
  return stored.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/, '$1-$2-$3T$4:$5:');
}

const ROLE_ORDER: readonly DeviceFirmwareRole[] = [
  'running',
  'previous',
  'uploaded',
];

export async function getDeviceFirmware(
  db: Kysely<Database>,
  deviceId: number,
  running: string | null,
  reading: NoticeReading | null,
): Promise<GetDeviceFirmwareResponseDTO> {
  const [files, sends] = await Promise.all([
    db
      .selectFrom('device_firmware_file')
      .select(['id', 'build', 'built_at', 'size', 'file_name', 'uploaded_at'])
      .where('device_id', '=', deviceId)
      .orderBy('uploaded_at', 'desc')
      .execute(),
    db
      .selectFrom('device_firmware_send')
      .select([
        'id',
        'file_id',
        'build',
        'state',
        'reason',
        'sent_at',
        'finished_at',
      ])
      .where('device_id', '=', deviceId)
      .orderBy('sent_at', 'desc')
      // Two within one millisecond.
      .orderBy(sql`rowid`, 'desc')
      .execute(),
  ]);
  const roles = fileRoles(files, sends, running);
  const iso = (ms: number) => new Date(ms).toISOString();

  return {
    running,
    files: ROLE_ORDER.flatMap((role) =>
      files
        .filter(({ id }) => roles.get(id) === role)
        .map((file) => ({
          id: file.id,
          build: file.build,
          builtAt: separatedBuildTime(file.built_at),
          size: file.size,
          fileName: file.file_name,
          uploadedAt: iso(file.uploaded_at),
          role,
        })),
    ),
    sends: sends.map((send) => ({
      id: send.id,
      build: send.build,
      state: send.state,
      reason: send.reason,
      sentAt: iso(send.sent_at),
      finishedAt: send.finished_at === null ? null : iso(send.finished_at),
      unseen:
        send.state === 'waiting' &&
        reading !== null &&
        reading.send !== send.id &&
        reading.atMs > send.sent_at + NOTICE_GRACE_MS,
    })),
  };
}

export interface FirmwareSend {
  deviceId: number;
  fileId: number;
  target: FirmwareTarget;
}

/**
 * Holds a stored file for the device until it collects it, in place of any
 * other still waiting. The file is read again, because the device may have
 * changed since the upload.
 */
export async function sendFirmware(
  db: Kysely<Database>,
  { deviceId, fileId, target }: FirmwareSend,
  logger: FirmwareLogger,
): Promise<void> {
  const findFile = (from: Kysely<Database>) =>
    from
      .selectFrom('device_firmware_file')
      .select(['build', 'md5'])
      .where('id', '=', fileId)
      .where('device_id', '=', deviceId)
      .executeTakeFirst();
  const unknown = () =>
    new FirmwareFileUnknown(`Firmware file ${fileId} not found`);

  const stored = await findFile(db);
  if (!stored) throw unknown();
  if (stored.build === target.build) {
    throw new FirmwareRefused('The box already runs this firmware');
  }
  const data = await readFile(firmwareFilePath(fileId)).catch((error) => {
    const code = errorCode(error) ?? 'unknown';
    logger.warn(
      `Firmware file ${fileId} could not be read: ${describeCause(error, code)}`,
    );
  });
  if (!data || createHash('md5').update(data).digest('hex') !== stored.md5) {
    throw new FirmwareRefused(
      'The stored firmware file is missing or damaged. Upload it again',
    );
  }
  imageFor(target, data);

  await db.transaction().execute(async (trx) => {
    // Pruning runs in a transaction too, and spares a file that is waiting.
    const file = await findFile(trx);
    if (!file) throw unknown();
    await cancelFirmwareSend(trx, deviceId);
    await trx
      .insertInto('device_firmware_send')
      .values({
        id: randomBytes(4).toString('hex'),
        file_id: fileId,
        device_id: deviceId,
        build: file.build,
        code: randomBytes(16).toString('hex'),
        state: 'waiting',
        reason: null,
        sent_at: Date.now(),
        finished_at: null,
      })
      .execute();
  });
}

export async function cancelFirmwareSend(
  db: Kysely<Database>,
  deviceId: number,
): Promise<void> {
  await db
    .updateTable('device_firmware_send')
    .set({ state: 'cancelled', finished_at: Date.now() })
    .where('device_id', '=', deviceId)
    .where('state', '=', 'waiting')
    .execute();
}

/**
 * Cancels a waiting send once another firmware was installed by hand, which it
 * would otherwise replace unasked. A build the app has sent before may be the
 * box undoing an update, and the waiting send's own is its trial: neither
 * cancels. Returns whether one was cancelled.
 */
export async function cancelOvertakenSend(
  db: Kysely<Database>,
  deviceId: number,
  builds: { before: string; now: string },
  heardAtMs: number,
): Promise<boolean> {
  const sentBefore = await db
    .selectFrom('device_firmware_send')
    .select('id')
    .where('device_id', '=', deviceId)
    .where('build', '=', builds.now)
    .executeTakeFirst();
  if (sentBefore) return false;
  const cancelled = await db
    .updateTable('device_firmware_send')
    .set({ state: 'cancelled', finished_at: Date.now() })
    .where('device_id', '=', deviceId)
    .where('state', '=', 'waiting')
    .where('build', '!=', builds.before)
    // One sent since then was sent over the new build.
    .where('sent_at', '<=', heardAtMs)
    .returning('id')
    .execute();
  return cancelled.length > 0;
}

/**
 * What the device's notice topic should hold: the waiting send as the box
 * reads it, or nothing. The box refuses any other shape.
 */
export async function firmwareNotice(
  db: Kysely<Database>,
  deviceId: number,
): Promise<string> {
  const send = await db
    .selectFrom('device_firmware_send as send')
    .innerJoin('device_firmware_file as file', 'file.id', 'send.file_id')
    .select(['send.id', 'send.build', 'send.code', 'file.size', 'file.md5'])
    .where('send.device_id', '=', deviceId)
    .where('send.state', '=', 'waiting')
    .executeTakeFirst();
  if (!send) return '';
  const { id, build, size, md5, code } = send;
  return JSON.stringify({ send: id, fw: build, size, md5, code });
}

/** What each result word makes of a send; any other changes nothing. */
const RESULT_STATES: ReadonlyMap<string, DeviceFirmwareSendState> = new Map([
  ['not_yet', 'waiting'],
  ['installed', 'installed'],
  ['went_back', 'went_back'],
  ['failed', 'failed'],
]);

/**
 * Takes in what a check-in says of a send, and returns whether that ended the
 * waiting one. `atMs` is when the box checked in, or null while its clock is not
 * set: the send's id is random, so naming it proves the box has read the
 * notice. So only a replayed check-in is refused for a time before the send; a
 * live one that names it just has a clock behind ours. The running build proves
 * nothing, as one on trial may still go back.
 *
 * Two ended sends can still change. One cancelled after the box had taken it is
 * installed all the same once the box says so. And the box may undo the latest update after it
 * reported it installed. A replayed check-in has to be from after that report,
 * so one without a time is not enough; the box repeats it at its next check-in.
 */
export async function recordFirmwareResult(
  db: Kysely<Database>,
  deviceId: number,
  { ota_send, ota_result, ota_reason }: BoxCheckIn,
  { atMs, replayed }: { atMs: number | null; replayed: boolean },
): Promise<boolean> {
  const state = ota_result === null ? undefined : RESULT_STATES.get(ota_result);
  if (ota_send === null || !state) return false;
  const send = await db
    .selectFrom('device_firmware_send')
    .select(['id', 'state', 'sent_at', 'finished_at'])
    .where('id', '=', ota_send)
    .where('device_id', '=', deviceId)
    .executeTakeFirst();
  if (!send) return false;
  const waiting = send.state === 'waiting';
  const tookAnyway = send.state === 'cancelled' && state === 'installed';
  const since = tookAnyway ? send.sent_at : (send.finished_at ?? send.sent_at);
  if (waiting || tookAnyway) {
    // The box's clock counts whole seconds.
    const sentInSecond = Math.floor(send.sent_at / 1000) * 1000;
    if (replayed && atMs !== null && atMs < sentInSecond) return false;
  } else {
    if (send.state !== 'installed' || state !== 'went_back') return false;
    if (replayed && (atMs === null || atMs <= since)) return false;
    if ((await latestSendId(db, deviceId)) !== send.id) return false;
  }

  const ended = state !== 'waiting';
  const now = Date.now();
  const endedAt = Math.max(since, Math.min(atMs ?? now, now));
  await db
    .updateTable('device_firmware_send')
    .set({
      state,
      reason: parseWithSchema(DeviceFirmwareReasonSchema, ota_reason) ?? null,
      finished_at: ended ? endedAt : null,
    })
    .where('id', '=', send.id)
    .where('state', '=', send.state)
    .execute();
  return waiting && ended;
}

async function latestSendId(
  db: Kysely<Database>,
  deviceId: number,
): Promise<string | undefined> {
  const latest = await db
    .selectFrom('device_firmware_send')
    .select('id')
    .where('device_id', '=', deviceId)
    .orderBy('sent_at', 'desc')
    .orderBy(sql`rowid`, 'desc')
    .executeTakeFirst();
  return latest?.id;
}

/**
 * The file a waiting send's code stands for, opened, or null. Every waiting
 * code is compared in full, so the time taken says nothing about them.
 */
export async function openFirmwareDownload(
  db: Kysely<Database>,
  code: string,
  logger: FirmwareLogger,
): Promise<{ size: number; content: Readable } | null> {
  const waiting = await db
    .selectFrom('device_firmware_send as send')
    .innerJoin('device_firmware_file as file', 'file.id', 'send.file_id')
    .select(['send.code', 'file.id', 'file.size'])
    .where('send.state', '=', 'waiting')
    .execute();
  const digest = (text: string) => createHash('sha256').update(text).digest();
  const asked = digest(code);
  const [file] = waiting.filter((send) =>
    timingSafeEqual(digest(send.code), asked),
  );
  if (!file) return null;

  try {
    const handle = await open(firmwareFilePath(file.id));
    const { size } = await handle.stat();
    if (size === file.size) return { size, content: handle.createReadStream() };
    await handle.close();
    logger.warn(`Firmware file ${file.id} no longer has its size`);
  } catch (error) {
    const cause = describeCause(error, errorCode(error) ?? 'unknown');
    logger.warn(`Firmware file ${file.id} could not be opened: ${cause}`);
  }
  return null;
}

/** Removes a device's files and their rows. */
export async function removeDeviceFirmware(
  db: Kysely<Database>,
  deviceId: number,
  logger: FirmwareLogger,
): Promise<void> {
  const removed = await db
    .deleteFrom('device_firmware_file')
    .where('device_id', '=', deviceId)
    .returning('id')
    .execute();
  await removeFiles(
    removed.map(({ id }) => `${id}.bin`),
    logger,
  );
}
