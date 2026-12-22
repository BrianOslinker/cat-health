/** What an ESP-IDF application image says about itself. */
export interface FirmwareImage {
  /** ESP-IDF chip id. */
  chip: number;
  /** The ESPHome node name. */
  project: string;
  /** First 8 hex characters of the ELF SHA-256. */
  build: string;
  version: string;
  /**
   * `yyyy-MM-ddTHH:mm:ss` on the wall clock of the machine that built it. The
   * image names no time zone, so this is not an instant. Null for a
   * reproducible build, which leaves both fields empty.
   */
  builtAt: string | null;
  /** Whether it can collect the next update from the app, and undo a bad one. */
  takesUpdates: boolean;
}

const IMAGE_MAGIC = 0xe9;
const APP_MAGIC = 0xabcd5432;
const HEADER_BYTES = 0xd0;
/**
 * Where the app serves updates, which firmware that collects them has to name.
 * The part that does so does not compile without undo.
 */
const DOWNLOAD_PATH = '/api/firmware/';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/**
 * Null unless the bytes start an ESP-IDF application whose text fields are
 * printable ASCII and whose build date and time can be read or are both empty.
 */
export function readFirmwareImage(file: Buffer): FirmwareImage | null {
  if (file.length < HEADER_BYTES) return null;
  if (file.readUInt8(0) !== IMAGE_MAGIC) return null;
  if (file.readUInt32LE(0x20) !== APP_MAGIC) return null;

  const version = readText(file, 0x30, 32);
  const project = readText(file, 0x50, 32);
  const time = readText(file, 0x70, 16);
  const date = readText(file, 0x80, 16);
  if (version === null || !project || time === null || date === null) {
    return null;
  }
  const dated = date !== '' || time !== '';
  const builtAt = dated ? readBuildTime(date, time) : null;
  if (dated && !builtAt) return null;

  return {
    chip: file.readUInt16LE(12),
    project,
    build: file.toString('hex', 0xb0, 0xb4),
    version,
    builtAt,
    takesUpdates: file.includes(DOWNLOAD_PATH, HEADER_BYTES, 'latin1'),
  };
}

/** A NUL-terminated field, or null when it holds anything unprintable. */
function readText(file: Buffer, start: number, length: number): string | null {
  const field = file.subarray(start, start + length);
  const end = field.indexOf(0);
  const text = field.toString('latin1', 0, end === -1 ? length : end);
  return /^[\x20-\x7e]*$/.test(text) ? text : null;
}

/** `__DATE__` and `__TIME__`: `Dec  2 2026` and `14:24:05`. */
function readBuildTime(date: string, time: string): string | null {
  const day = /^([A-Z][a-z]{2}) ([ 0-3]\d) (\d{4})$/.exec(date);
  if (!day || !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)) return null;

  const month = MONTHS.indexOf(day[1]) + 1;
  const iso = `${day[3]}-${pad(month)}-${pad(Number(day[2]))}`;
  // A day that does not exist rolls over into the next month.
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(iso)) {
    return null;
  }
  return `${iso}T${time}`;
}

const pad = (value: number) => String(value).padStart(2, '0');
