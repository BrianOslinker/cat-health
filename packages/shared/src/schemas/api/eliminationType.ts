import { Type, type Static } from '@fastify/type-provider-typebox';

// On its own so that `litterboxRules.ts` and `eventData.ts`, which each use
// the other's schemas, do not import each other.
export const LitterboxUseEliminationTypeSchema = Type.Union([
  Type.Literal('urination'),
  Type.Literal('defecation'),
  Type.Literal('both'),
  Type.Literal('no_elimination'),
  Type.Literal('unknown'),
]);
export type LitterboxUseEliminationType = Static<
  typeof LitterboxUseEliminationTypeSchema
>;
