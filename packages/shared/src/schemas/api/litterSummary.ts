import { type Static, Type } from '@fastify/type-provider-typebox';

const orNull = <S extends Parameters<typeof Type.Union>[0][number]>(
  schema: S,
) => Type.Union([schema, Type.Null()]);

/** How a pet's pees over her last eight weeks compare with all the time before. */
export const LitterVerdictSchema = Type.Union([
  /** Too few good days to know what is usual. */
  Type.Literal('learning'),
  /** Enough good days, but too many recent ones were missed. */
  Type.Literal('gap'),
  Type.Literal('usual'),
  Type.Literal('fewer'),
  Type.Literal('more'),
]);
export type LitterVerdictDTO = Static<typeof LitterVerdictSchema>;

export const LitterDaySchema = Type.Object({
  /** `yyyy-MM-dd` in the zone asked for. */
  date: Type.String(),
  tracked: Type.Boolean(),
  pees: Type.Integer(),
  poops: Type.Integer(),
});
export type LitterDayDTO = Static<typeof LitterDaySchema>;

export const LitterPeeSchema = Type.Object({
  timestamp: Type.String({ format: 'date-time' }),
  /** Estimated from the weight left behind; null when a poop shares it. */
  ml: orNull(Type.Number()),
  /** False when it left next to nothing, so it may not have been a pee. */
  counted: Type.Boolean(),
});
export type LitterPeeDTO = Static<typeof LitterPeeSchema>;

export const LitterBoxStateSchema = Type.Object({
  device_id: Type.Integer(),
  name: Type.String(),
  /** In contact, with a scale that reads. */
  working: Type.Boolean(),
  /** In contact, but its scale keeps failing, so visits go unseen. */
  scale_fault: Type.Boolean(),
  /** In contact, but its scale keeps moving with no cat on it, so weights may be wrong. */
  scale_unsteady: Type.Boolean(),
  last_seen: orNull(Type.String({ format: 'date-time' })),
  /** Sleeps between check-ins rather than staying connected. */
  sleeps: Type.Boolean(),
});
export type LitterBoxStateDTO = Static<typeof LitterBoxStateSchema>;

/** How much a pet pees a day, estimated from the weights left behind. */
export const LitterAmountSchema = Type.Object({
  /** Full days recorded so far, at most `days_needed`. */
  full_days: Type.Integer(),
  days_needed: Type.Integer(),
  /** The day a first average is due if none is missed; null once there is one. */
  ready_on: orNull(Type.String()),
  /** Over the newest `days_needed` full days, today left out. */
  ml_per_day: orNull(Type.Number()),
  /** Null when nothing weighed her on those days. */
  ml_per_kg: orNull(Type.Number()),
  /** Some pees had no amount or no cat, so she may have made more. */
  at_least: Type.Boolean(),
  /** Over the full days before those with no pee missing; null while they are few. */
  usual_ml_per_day: orNull(Type.Number()),
});
export type LitterAmountDTO = Static<typeof LitterAmountSchema>;

/** One pet's use of every litter box in the house, against her own usual. */
export const LitterSummaryResponseSchema = Type.Object({
  verdict: LitterVerdictSchema,
  /** Fully recorded days since the boxes last changed, today left out. */
  good_days: Type.Integer(),
  /** Good days needed before a first comparison. */
  compare_after_days: Type.Integer(),
  /** The day a first comparison is due if none is missed; null once there is one. */
  first_estimate_on: orNull(Type.String()),
  /** The newest good days compared, and her pees a day over them; null when there is nothing to compare. */
  recent_pees: orNull(
    Type.Object({ days: Type.Integer(), per_day: Type.Number() }),
  ),
  /** Her pees a day over the good days before those. */
  usual_pees_per_day: orNull(Type.Number()),
  /** A box is out of contact or part of today was missed. */
  today_incomplete: Type.Boolean(),
  /** Set when she has gone longer without a pee than is ordinary for her. */
  long_pee_gap: orNull(
    Type.Object({
      /** Hours at home since the last one; null when none was ever recorded. */
      hours: orNull(Type.Number()),
    }),
  ),
  /** Leaves out those that left next to nothing. */
  last_pee: orNull(Type.String({ format: 'date-time' })),
  last_poop: orNull(Type.String({ format: 'date-time' })),
  boxes: Type.Array(LitterBoxStateSchema),
  /** The day a box was last added or switched on or off; null when the first is all there was. */
  boxes_changed_on: orNull(Type.String()),
  /** The last fourteen days, oldest first, today last. */
  days: Type.Array(LitterDaySchema),
  pees: Type.Array(LitterPeeSchema),
  /** Null when there is no litter box, or none has seen her yet. */
  amount: orNull(LitterAmountSchema),
  /** Pees in `days` that left next to nothing and are not counted, oldest first. */
  small_pees: Type.Array(Type.String({ format: 'date-time' })),
  /**
   * Visits in `days` called a poop that left next to nothing, oldest first. A
   * cat straining to pee can look like this. Checked ones stay in: a person may
   * only have confirmed the cat.
   */
  small_poops: Type.Array(Type.String({ format: 'date-time' })),
  /**
   * Long squats in `days` that left little or nothing, each soon after another
   * such one, oldest first. Whatever the visits were called, checked or not.
   */
  repeated_strain: Type.Array(Type.String({ format: 'date-time' })),
  /** Pees and poops in `days` no cat was matched to, newest first. */
  unassigned: Type.Array(
    Type.Object({
      event_id: Type.Integer(),
      timestamp: Type.String({ format: 'date-time' }),
      device_name: orNull(Type.String()),
    }),
  ),
});
export type LitterSummaryResponseDTO = Static<
  typeof LitterSummaryResponseSchema
>;

export const LitterSummaryParamsSchema = Type.Object({ id: Type.Number() });
/** The zone days are read in; UTC when left out. */
export const LitterSummaryQuerySchema = Type.Object({
  timezone: Type.Optional(Type.String()),
});
