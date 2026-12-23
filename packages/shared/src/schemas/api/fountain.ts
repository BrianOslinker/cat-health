import { type Static, Type } from '@fastify/type-provider-typebox';

/** What the shared fountain gave out, all cats together. */
export const FountainSummaryResponseSchema = Type.Object({
  /** Whether a daily figure has ever arrived. */
  has_readings: Type.Boolean(),
  yesterday_ml: Type.Union([Type.Integer(), Type.Null()]),
  /** The middle day of the last few weeks; null until there are enough. */
  usual_ml: Type.Union([Type.Integer(), Type.Null()]),
});
export type FountainSummaryResponseDTO = Static<
  typeof FountainSummaryResponseSchema
>;

export const FountainSummaryQuerySchema = Type.Object({
  timezone: Type.Optional(Type.String()),
});

export const FountainDayParamsSchema = Type.Object({
  date: Type.String({ format: 'date' }),
});
export const FountainDayBodySchema = Type.Object({
  ml: Type.Number({ minimum: 0, maximum: 10_000 }),
});
