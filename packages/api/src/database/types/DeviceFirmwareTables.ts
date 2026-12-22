import type { Generated } from 'kysely';
import type { DeviceFirmwareReason, DeviceFirmwareSendState } from 'shared';

export interface DeviceFirmwareFileTable {
  id: Generated<number>;
  device_id: number;
  /** First 8 hex characters of the image's ELF SHA-256. */
  build: string;
  /**
   * The build machine's wall clock, with no time zone, as `yyyyMMddTHHmmss`:
   * the serialize plugin reads the separated form back as an instant.
   */
  built_at: string;
  size: number;
  md5: string;
  /** What the upload was called; the file on disk is named after `id`. */
  file_name: string;
  uploaded_at: number;
}

export interface DeviceFirmwareSendTable {
  id: string;
  /** Null once the file has been pruned. */
  file_id: number | null;
  device_id: number;
  build: string;
  /** Lets the holder download the file, so it stays out of responses and logs. */
  code: string;
  state: DeviceFirmwareSendState;
  /** Only words the app knows: the serialize plugin rewrites some strings. */
  reason: DeviceFirmwareReason | null;
  sent_at: number;
  finished_at: number | null;
}
