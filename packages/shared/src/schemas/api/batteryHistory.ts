import { type Static, Type } from '@fastify/type-provider-typebox';

/** The spans a battery chart can cover, in days. */
export const BATTERY_HISTORY_DAYS = [7, 30, 90] as const;
export type BatteryHistoryDays = (typeof BATTERY_HISTORY_DAYS)[number];

export const GetBatteryHistoryQuerySchema = Type.Object({
  days: Type.Optional(Type.Integer({ minimum: 1, maximum: 366, default: 30 })),
});

const Timestamp = Type.String({ format: 'date-time' });

export const BatteryPointSchema = Type.Object({
  at: Timestamp,
  volts: Type.Number(),
  percent: Type.Union([Type.Number(), Type.Null()]),
});
export type BatteryPointDTO = Static<typeof BatteryPointSchema>;

export const GetBatteryHistoryResponseSchema = Type.Object({
  /** The start of the span, or the first reading if that is later. */
  from: Timestamp,
  to: Timestamp,
  /** Oldest first; in a long span each is the average of its neighbours. */
  points: Type.Array(BatteryPointSchema),
  /** Points further apart than this have readings missing between them. */
  gapMs: Type.Number(),
  /** The last reading, once later ones are overdue; null while they arrive. */
  silentSince: Type.Union([Timestamp, Type.Null()]),
  /** Until it needs charging; null while there is no telling. */
  daysLeft: Type.Union([Type.Number(), Type.Null()]),
  /** The level `daysLeft` counts down to. */
  reservePercent: Type.Number(),
  /** The last reading as it came, whatever span is drawn. */
  latest: Type.Union([BatteryPointSchema, Type.Null()]),
  /** When each charge in the span was at its fullest, oldest first. */
  charges: Type.Array(Timestamp),
});
export type GetBatteryHistoryResponseDTO = Static<
  typeof GetBatteryHistoryResponseSchema
>;
