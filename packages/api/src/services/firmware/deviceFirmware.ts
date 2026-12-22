import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { Kysely, Transaction } from 'kysely';
import type { GetDeviceFirmwareResponseDTO } from 'shared';

import type { Database } from '../../database/index.ts';
import { errorCode } from '../../helpers/errorCode.ts';
import { getFirmwarePath } from '../../mediaPaths.ts';
import type { FirmwareReport } from '../devices/types.ts';
import { readFirmwareImage } from './readFirmwareImage.ts';

/** Besides the one the device runs and any waiting to be collected. */
const KEPT_FILES = 3;
/** No ESP32 slot is larger, whatever a check-in claims. */
const MAX_SLOT_BYTES = 16 * 1024 * 1024;
const NAME_CHARS = 100;

/** The names `storeFirmware` gives, so nothing else in the folder is touched. */
const STORED_NAME = /^\d+\.bin$/;
const TEMPORARY_NAME = /^[\da-f-]{36}\.tmp$/;

/** Temporary files of uploads under way, which are not leftovers. */
const liveTemporaries = new Set<string>();

interface FirmwareLogger {
  warn(message: string): void;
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
            built_at: image.builtAt.replace(/[-:]/g, ''),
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

/** Drops the rows of files past the newest few, and says which they were. */
async function pruneRows(
  trx: Transaction<Database>,
  deviceId: number,
  runningBuild: string,
): Promise<number[]> {
  const [files, waiting] = await Promise.all([
    trx
      .selectFrom('device_firmware_file')
      .select(['id', 'build'])
      .where('device_id', '=', deviceId)
      .orderBy('uploaded_at', 'desc')
      .execute(),
    trx
      .selectFrom('device_firmware_send')
      .select('file_id')
      .where('device_id', '=', deviceId)
      .where('state', '=', 'waiting')
      .execute(),
  ]);
  const needed = new Set(waiting.map((send) => send.file_id));
  const ids = files
    .slice(KEPT_FILES)
    .filter((file) => !needed.has(file.id) && file.build !== runningBuild)
    .map((file) => file.id);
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

/** `20261222T142405` as `2026-12-22T14:24:05`. */
function separatedBuildTime(stored: string): string {
  return stored.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/, '$1-$2-$3T$4:$5:');
}

export async function getDeviceFirmware(
  db: Kysely<Database>,
  deviceId: number,
  running: string | null,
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
      .select(['id', 'build', 'state', 'reason', 'sent_at', 'finished_at'])
      .where('device_id', '=', deviceId)
      .orderBy('sent_at', 'desc')
      .execute(),
  ]);
  const iso = (ms: number) => new Date(ms).toISOString();

  return {
    running,
    files: files.map((file) => ({
      id: file.id,
      build: file.build,
      builtAt: separatedBuildTime(file.built_at),
      size: file.size,
      fileName: file.file_name,
      uploadedAt: iso(file.uploaded_at),
      running: file.build === running,
    })),
    sends: sends.map((send) => ({
      id: send.id,
      build: send.build,
      state: send.state,
      reason: send.reason,
      sentAt: iso(send.sent_at),
      finishedAt: send.finished_at === null ? null : iso(send.finished_at),
    })),
  };
}
