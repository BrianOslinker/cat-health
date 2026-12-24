import { type Static, Type } from '@fastify/type-provider-typebox';

const Timestamp = Type.String({ format: 'date-time' });

/**
 * Why a file is kept: the device runs it, ran it before that, or it was
 * uploaded since.
 */
export const DeviceFirmwareRoleSchema = Type.Union([
  Type.Literal('running'),
  Type.Literal('previous'),
  Type.Literal('uploaded'),
]);
export type DeviceFirmwareRole = Static<typeof DeviceFirmwareRoleSchema>;

export const DeviceFirmwareFileSchema = Type.Object({
  id: Type.Integer(),
  /** First 8 hex characters of the image's ELF SHA-256. */
  build: Type.String(),
  /**
   * `yyyy-MM-ddTHH:mm:ss` on the wall clock of the machine that built it, with
   * no time zone: shown as written, never converted. Null when the image does
   * not say.
   */
  builtAt: Type.Union([Type.String(), Type.Null()]),
  size: Type.Integer(),
  /** The uploader's name for the file. */
  fileName: Type.String(),
  uploadedAt: Timestamp,
  role: DeviceFirmwareRoleSchema,
});
export type DeviceFirmwareFileDTO = Static<typeof DeviceFirmwareFileSchema>;

export const DeviceFirmwareSendStateSchema = Type.Union([
  Type.Literal('waiting'),
  Type.Literal('installed'),
  Type.Literal('went_back'),
  Type.Literal('failed'),
  Type.Literal('cancelled'),
]);
export type DeviceFirmwareSendState = Static<
  typeof DeviceFirmwareSendStateSchema
>;

/** Why an update is not installed yet, or how it went; the box's own words. */
export const DeviceFirmwareReasonSchema = Type.Union([
  Type.Literal('busy'),
  Type.Literal('battery'),
  Type.Literal('download'),
  Type.Literal('checksum'),
  Type.Literal('crash'),
  Type.Literal('wifi'),
  Type.Literal('broker'),
  Type.Literal('scale'),
]);
export type DeviceFirmwareReason = Static<typeof DeviceFirmwareReasonSchema>;

export const DeviceFirmwareSendSchema = Type.Object({
  id: Type.String(),
  build: Type.String(),
  state: DeviceFirmwareSendStateSchema,
  /** Also given with `installed`: it failed its test with nothing to go back to. */
  reason: Type.Union([DeviceFirmwareReasonSchema, Type.Null()]),
  sentAt: Timestamp,
  finishedAt: Type.Union([Timestamp, Type.Null()]),
  /** The send waits and the box has checked in without reading its notice. */
  unseen: Type.Boolean(),
});
export type DeviceFirmwareSendDTO = Static<typeof DeviceFirmwareSendSchema>;

export const GetDeviceFirmwareResponseSchema = Type.Object({
  /** The build the device last reported, or null while that is not known. */
  running: Type.Union([Type.String(), Type.Null()]),
  /** The running one first, then the previous one. */
  files: Type.Array(DeviceFirmwareFileSchema),
  /** Newest first. */
  sends: Type.Array(DeviceFirmwareSendSchema),
});
export type GetDeviceFirmwareResponseDTO = Static<
  typeof GetDeviceFirmwareResponseSchema
>;

export const PostDeviceFirmwareResponseSchema = GetDeviceFirmwareResponseSchema;

export const SendDeviceFirmwareParamsSchema = Type.Object({
  id: Type.Number(),
  fileId: Type.Integer(),
});
