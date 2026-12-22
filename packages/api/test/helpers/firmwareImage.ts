export interface FirmwareImageFields {
  chip?: number;
  project?: string;
  /** First four bytes of the ELF SHA-256, as 8 hex characters. */
  build?: string;
  version?: string;
  time?: string;
  date?: string;
  size?: number;
  /** Whether it can collect an update from the app and undo one. */
  updates?: boolean;
}

/** An ESP-IDF application image, made up byte by byte. */
export function firmwareImage({
  chip = 9,
  project = 'litterbox-2',
  build = '7be20312',
  version = '2026.12.1',
  time = '14:24:05',
  date = 'Dec 22 2026',
  size = 1024,
  updates = true,
}: FirmwareImageFields = {}): Buffer {
  const image = Buffer.alloc(size);
  image.writeUInt8(0xe9, 0);
  image.writeUInt16LE(chip, 12);
  image.writeUInt32LE(0xabcd5432, 0x20);
  image.write(version, 0x30, 32, 'latin1');
  image.write(project, 0x50, 32, 'latin1');
  image.write(time, 0x70, 16, 'latin1');
  image.write(date, 0x80, 16, 'latin1');
  image.write(build, 0xb0, 4, 'hex');
  if (updates) image.write('/api/firmware/\0', 0x100, 'latin1');
  return image;
}
