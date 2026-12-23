import { type Static, Type } from '@fastify/type-provider-typebox';

/** A fast loss a pet has not recovered from, still to be dismissed. */
export const WeightAlertSchema = Type.Object({
  /** The last day she was still at her weight from before the drop, `yyyy-MM-dd`. */
  since: Type.String(),
  loss_g: Type.Number(),
  loss_percent: Type.Number(),
});
export type WeightAlertDTO = Static<typeof WeightAlertSchema>;

/** A loss over weeks to months, still to be dismissed. */
export const SlowWeightLossSchema = Type.Object({
  loss_g: Type.Number(),
  loss_percent: Type.Number(),
  /** The days her last four weeks are compared with, `yyyy-MM-dd`. */
  before_from: Type.String(),
  before_to: Type.String(),
});
export type SlowWeightLossDTO = Static<typeof SlowWeightLossSchema>;

/** Where one pet's weight stands: what she weighs, against her goal, and any warning. */
export const WeightStatusSchema = Type.Object({
  pet_id: Type.Integer(),
  /** The middle reading of the last day she was weighed on; null when there is none to go by. */
  latest: Type.Union([
    Type.Object({
      date: Type.String(),
      weight_g: Type.Number(),
      timestamp: Type.String({ format: 'date-time' }),
    }),
    Type.Null(),
  ]),
  goal_g: Type.Union([Type.Number(), Type.Null()]),
  at_goal: Type.Boolean(),
  alert: Type.Union([WeightAlertSchema, Type.Null()]),
  /** Null while there is an `alert`, which comes first. */
  slow_loss: Type.Union([SlowWeightLossSchema, Type.Null()]),
});
export type WeightStatusDTO = Static<typeof WeightStatusSchema>;

export const GetWeightStatusesResponseSchema = Type.Array(WeightStatusSchema);
export type GetWeightStatusesResponseDTO = Static<
  typeof GetWeightStatusesResponseSchema
>;

/** The zone days are read in; UTC when left out. */
export const WeightStatusQuerySchema = Type.Object({
  timezone: Type.Optional(Type.String()),
});

export const WeightAlertParamsSchema = Type.Object({ id: Type.Number() });
