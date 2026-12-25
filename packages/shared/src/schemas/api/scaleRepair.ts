import { type Static, Type } from '@fastify/type-provider-typebox';

/** When the wiring of a litter box was last said to be repaired, while that is recent. */
export const ScaleRepairSchema = Type.Object({
  repaired_at: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
});

export type ScaleRepairDTO = Static<typeof ScaleRepairSchema>;
