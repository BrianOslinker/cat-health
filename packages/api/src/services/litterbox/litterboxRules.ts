import type { TSchema, Static } from '@fastify/type-provider-typebox';
import type { Kysely } from 'kysely';
import {
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  LitterboxBoxRulesSchema,
  LitterboxPetRulesSchema,
  parseWithSchema,
  type LitterboxPetRules,
  type LitterboxRulesDTO,
} from 'shared';

import type { Database } from '../../database/index.ts';
import type { CatCandidate } from './analyzeVisit.ts';
import { referenceWeights } from '../pets/referenceWeights.ts';

/**
 * A stored row's rules, or the defaults where there is none. A row this version
 * cannot read is left as it is and answered with the defaults too.
 */
function readRules<S extends TSchema>(
  schema: S,
  stored: unknown,
  fallback: Static<S>,
  owner: string,
): Static<S> {
  if (stored === undefined) return fallback;
  const rules = parseWithSchema(schema, stored);
  if (rules === undefined) {
    console.warn(
      `Unreadable litter box rules for ${owner}; using the defaults`,
    );
    return fallback;
  }
  return rules;
}

/**
 * The box's rules and every pet's, by pet id. A visit that belongs to no
 * device is judged by the default box rules.
 */
export async function getLitterboxRules(
  db: Kysely<Database>,
  deviceId: number | null,
): Promise<LitterboxRulesDTO> {
  const box =
    deviceId === null
      ? undefined
      : await db
          .selectFrom('litterbox_box_rules')
          .select('rules')
          .where('device_id', '=', deviceId)
          .executeTakeFirst();
  const pets = await db
    .selectFrom('pet')
    .leftJoin('litterbox_pet_rules', 'litterbox_pet_rules.pet_id', 'pet.id')
    .select(['pet.id', 'litterbox_pet_rules.rules'])
    .orderBy('pet.id')
    .execute();

  return {
    box: readRules(
      LitterboxBoxRulesSchema,
      box?.rules,
      DEFAULT_LITTERBOX_BOX_RULES,
      `device ${deviceId}`,
    ),
    pets: pets.map(({ id, rules }) => ({
      pet_id: id,
      ...readRules(
        LitterboxPetRulesSchema,
        rules ?? undefined,
        DEFAULT_LITTERBOX_PET_RULES,
        `pet ${id}`,
      ),
    })),
  };
}

/**
 * Replaces the box's rules and those of each pet given. Opens no transaction of
 * its own: a caller that needs the writes to stand or fall together passes one.
 */
export async function saveLitterboxRules(
  db: Kysely<Database>,
  deviceId: number,
  rules: LitterboxRulesDTO,
): Promise<void> {
  await db
    .insertInto('litterbox_box_rules')
    .values({ device_id: deviceId, rules: rules.box })
    .onConflict((oc) =>
      oc.column('device_id').doUpdateSet({ rules: rules.box }),
    )
    .execute();

  for (const { pet_id, ...petRules } of rules.pets) {
    await savePetRules(db, pet_id, petRules);
  }
}

export async function savePetRules(
  db: Kysely<Database>,
  petId: number,
  rules: LitterboxPetRules,
): Promise<void> {
  await db
    .insertInto('litterbox_pet_rules')
    .values({ pet_id: petId, rules })
    .onConflict((oc) => oc.column('pet_id').doUpdateSet({ rules }))
    .execute();
}

/**
 * The cats a visit at `at` may be matched to, each with its rules. `chosenPetId`
 * is a pet the visit is already known by: its rules are listed even when it
 * cannot be matched by weight, with a weight of 0.
 */
export async function getCatCandidates(
  db: Kysely<Database>,
  at: Date,
  rules: LitterboxRulesDTO,
  chosenPetId: number | null = null,
): Promise<CatCandidate[]> {
  const weights = await referenceWeights(db, at);
  return rules.pets.flatMap(({ pet_id, ...petRules }) => {
    const weightG =
      weights.get(pet_id) ?? (pet_id === chosenPetId ? 0 : undefined);
    return weightG === undefined
      ? []
      : [{ petId: pet_id, weightG, rules: petRules }];
  });
}
