import { type Static, Type } from '@fastify/type-provider-typebox';

const orNull = <S extends Parameters<typeof Type.Union>[0][number]>(
  schema: S,
) => Type.Union([schema, Type.Null()]);

/** How a pet's pees over her last full days compare with her own usual. */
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
  working: Type.Boolean(),
  last_seen: orNull(Type.String({ format: 'date-time' })),
  /** Sleeps between check-ins rather than staying connected. */
  sleeps: Type.Boolean(),
});
export type LitterBoxStateDTO = Static<typeof LitterBoxStateSchema>;

/** One pet's use of every litter box in the house, against her own usual. */
export const LitterSummaryResponseSchema = Type.Object({
  verdict: LitterVerdictSchema,
  /** Fully recorded days since the newest box was added, today left out. */
  good_days: Type.Integer(),
  /** Good days needed before a first comparison, and before it is firm. */
  early_after_days: Type.Integer(),
  firm_after_days: Type.Integer(),
  /** The day a first comparison is due if none is missed; null once there is one. */
  first_estimate_on: orNull(Type.String()),
  /** Pees in the last seven good days; null when there is nothing to compare. */
  recent_pees: orNull(Type.Integer()),
  usual_pees: orNull(Type.Object({ min: Type.Integer(), max: Type.Integer() })),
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
  /** The day the newest box joined another; null with a single box. */
  box_added_on: orNull(Type.String()),
  /** The last fourteen days, oldest first, today last. */
  days: Type.Array(LitterDaySchema),
  pees: Type.Array(LitterPeeSchema),
  /** Pees in `days` that left next to nothing and are not counted, oldest first. */
  small_pees: Type.Array(Type.String({ format: 'date-time' })),
  /** The good days among `days`, added up. */
  totals: Type.Object({
    days: Type.Integer(),
    pees: Type.Integer(),
    poops: Type.Integer(),
    no_poop_days: Type.Integer(),
    /** Pees with an amount; the ones `ml` adds up. */
    measured_pees: Type.Integer(),
    ml: orNull(Type.Integer()),
    typical_ml: orNull(Type.Integer()),
  }),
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
