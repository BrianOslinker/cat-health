import type {
  FastifyPluginAsyncTypebox,
  Static,
} from '@fastify/type-provider-typebox';
import {
  GetPetParamsSchema,
  LitterboxPetRulesSchema,
  LitterboxRulesPreviewDTOSchema,
  petRulesProblem,
  PetLitterboxRulesDTOSchema,
  ReidentifyLitterboxVisitsResponseSchema,
  type LitterboxPetRules,
  type PetLitterboxRulesDTO,
} from 'shared';

import { exactBodyValidator } from '../schemaCompilers.ts';
import {
  getLitterboxRules,
  savePetRules,
} from '../services/litterbox/litterboxRules.ts';
import { previewPetRules } from '../services/litterbox/previewLitterboxRules.ts';
import { reidentifyLitterboxVisits } from '../services/litterbox/reidentifyLitterboxVisits.ts';
import {
  Http400BadRequestSchema,
  Http404NotFoundSchema,
} from './httpErrorSchemas.ts';
import { PET_NOT_FOUND } from './pets.ts';

/** How a pet's litter box visits are judged, in every box at once. */
export const petLitterboxRulesRoutes: FastifyPluginAsyncTypebox = async (
  fastify,
) => {
  const { db, integrationManager } = fastify;

  /** The boxes whose visits this app judges itself. */
  async function judgedBoxIds(): Promise<number[]> {
    const providers = integrationManager
      .getProviders()
      .filter(({ capabilities }) => capabilities.supports_visit_rules)
      .map(({ name }) => name);
    const boxes = await db
      .selectFrom('device')
      .innerJoin(
        'provider_account',
        'provider_account.id',
        'device.provider_account_id',
      )
      .select('device.id')
      .where('device.type', '=', 'litterbox')
      .where('provider_account.provider', 'in', providers)
      .orderBy('device.id')
      .execute();
    return boxes.map(({ id }) => id);
  }

  /** Undefined for a pet that does not exist. */
  async function load(
    petId: number,
    boxIds: readonly number[],
  ): Promise<PetLitterboxRulesDTO | undefined> {
    const { pets } = await getLitterboxRules(db, null);
    for (const { pet_id, ...rules } of pets) {
      if (pet_id !== petId) continue;
      const boxes = await Promise.all(
        boxIds.map(async (id) => (await getLitterboxRules(db, id)).box),
      );
      return { rules, boxes };
    }
    return undefined;
  }

  /** Why rules that passed the schema still cannot be taken, or null. */
  function refusal(
    rules: LitterboxPetRules,
    { boxes }: PetLitterboxRulesDTO,
  ): Static<typeof Http400BadRequestSchema> | null {
    const field = boxes
      .map((box) => petRulesProblem(rules, box))
      .find((problem) => problem !== null);
    if (!field) return null;
    return {
      statusCode: 400,
      error: 'Bad Request',
      message:
        field === 'longest_pee_s'
          ? 'longest_pee_s is below min_still_with_waste_s'
          : 'min_still_with_waste_s is above min_still_s',
    };
  }

  fastify.get(
    '/:id/litterbox-rules',
    {
      schema: {
        params: GetPetParamsSchema,
        response: {
          '200': PetLitterboxRulesDTOSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const found = await load(request.params.id, await judgedBoxIds());
      return found ?? reply.code(404).send(PET_NOT_FOUND);
    },
  );

  fastify.put(
    '/:id/litterbox-rules',
    {
      validatorCompiler: exactBodyValidator,
      schema: {
        params: GetPetParamsSchema,
        body: LitterboxPetRulesSchema,
        response: {
          '200': PetLitterboxRulesDTOSchema,
          '400': Http400BadRequestSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const saved = await load(id, await judgedBoxIds());
      if (!saved) return reply.code(404).send(PET_NOT_FOUND);
      const refused = refusal(request.body, saved);
      if (refused) return reply.code(400).send(refused);

      await savePetRules(db, id, request.body);
      return { ...saved, rules: request.body };
    },
  );

  fastify.post(
    '/:id/litterbox-rules/preview',
    {
      validatorCompiler: exactBodyValidator,
      schema: {
        params: GetPetParamsSchema,
        body: LitterboxPetRulesSchema,
        response: {
          '200': LitterboxRulesPreviewDTOSchema,
          '400': Http400BadRequestSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const boxIds = await judgedBoxIds();
      const saved = await load(id, boxIds);
      if (!saved) return reply.code(404).send(PET_NOT_FOUND);
      const refused = refusal(request.body, saved);
      if (refused) return reply.code(400).send(refused);

      return previewPetRules(db, id, request.body, boxIds);
    },
  );

  fastify.post(
    '/:id/litterbox-visits/reidentify',
    {
      schema: {
        params: GetPetParamsSchema,
        response: {
          '200': ReidentifyLitterboxVisitsResponseSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const boxIds = await judgedBoxIds();
      if (!(await load(id, []))) return reply.code(404).send(PET_NOT_FOUND);
      // All or nothing: half a re-score would leave history judged two ways.
      return db
        .transaction()
        .execute((trx) =>
          reidentifyLitterboxVisits(trx, boxIds, new Date(0), id),
        );
    },
  );
};

export default petLitterboxRulesRoutes;
