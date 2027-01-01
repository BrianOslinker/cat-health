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
  /** How warm the box's chip was as it woke; null when it didn't say. */
  chipTempC: Type.Union([Type.Number(), Type.Null()]),
});
export type BatteryPointDTO = Static<typeof BatteryPointSchema>;

const Count = Type.Union([Type.Number(), Type.Null()]);

/** Over one day; null for what the box doesn't count. */
export const BatteryWakesSchema = Type.Object({
  /** Woken by a lasting change of weight: a visit, a scoop, a top-up. */
  visitWakes: Count,
  /** Woken by a change that was gone when it looked again. */
  falseWakes: Count,
  /** Seconds fully awake, the checks while asleep left out. */
  awakeS: Count,
});
export type BatteryWakesDTO = Static<typeof BatteryWakesSchema>;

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
  /** Its pace since the last charge or of late; null while there is no telling. */
  drain: Type.Union([
    Type.Object({
      percentPerDay: Type.Number(),
      /** From too few days or too small a drop to count days left with. */
      rough: Type.Boolean(),
    }),
    Type.Null(),
  ]),
  /** The level `daysLeft` counts down to. */
  reservePercent: Type.Number(),
  /** The last reading as it came, whatever span is drawn. */
  latest: Type.Union([BatteryPointSchema, Type.Null()]),
  /** When each charge in the span was at its fullest, oldest first. */
  charges: Type.Array(Timestamp),
  /** What used the battery; each is null until a day has been seen. */
  wakes: Type.Object({
    /** In the last 24 hours. */
    lastDay: Type.Union([BatteryWakesSchema, Type.Null()]),
    /** On an average day of the span. */
    perDay: Type.Union([BatteryWakesSchema, Type.Null()]),
  }),
});
export type GetBatteryHistoryResponseDTO = Static<
  typeof GetBatteryHistoryResponseSchema
>;
