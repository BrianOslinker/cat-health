import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  DietaryNeedsParamsSchema,
  DietaryNeedsQuerySchema,
  GetDietaryNeedsResponseSchema,
  PutDietaryNeedsRequestSchema,
} from 'shared';

import {
  loadDietaryNeeds,
  saveDietaryNeeds,
} from '../services/nutrition/dietaryNeeds.ts';
import {
  loadMainFoodId,
  saveMainFoodId,
} from '../services/nutrition/mainFood.ts';
import { exactBodyValidator } from '../schemaCompilers.ts';
import { Http404NotFoundSchema } from './httpErrorSchemas.ts';
import { dietaryNeedsToDto } from './mappers/dietaryNeeds.ts';
import { PET_NOT_FOUND } from './pets.ts';

/** A pet's food and water bands, target weight and main food, under `/api/pets/:id/dietary-needs`. */
export const dietaryNeedsRoutes: FastifyPluginAsyncTypebox = async (
  fastify,
) => {
  const { db } = fastify;

  fastify.get(
    '/:id/dietary-needs',
    {
      schema: {
        params: DietaryNeedsParamsSchema,
        querystring: DietaryNeedsQuerySchema,
        response: {
          '200': GetDietaryNeedsResponseSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { timezone = 'UTC' } = request.query;
      const needs = await loadDietaryNeeds(db, request.params.id, {
        now: new Date(),
        timezone,
      });
      if (!needs) return reply.code(404).send(PET_NOT_FOUND);
      const mainFoodId = await loadMainFoodId(db, request.params.id);
      return dietaryNeedsToDto(needs, mainFoodId);
    },
  );

  fastify.put(
    '/:id/dietary-needs',
    {
      validatorCompiler: exactBodyValidator,
      schema: {
        params: DietaryNeedsParamsSchema,
        querystring: DietaryNeedsQuerySchema,
        body: PutDietaryNeedsRequestSchema,
        response: {
          '200': GetDietaryNeedsResponseSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { timezone = 'UTC' } = request.query;
      const { food, water, target_weight_kg, main_food_id } = request.body;
      const needs = await saveDietaryNeeds(
        db,
        request.params.id,
        {
          food,
          water,
          targetWeightG:
            target_weight_kg == null
              ? target_weight_kg
              : Math.round(target_weight_kg * 1000),
        },
        { now: new Date(), timezone },
      );
      if (!needs) return reply.code(404).send(PET_NOT_FOUND);
      if (main_food_id !== undefined) {
        await saveMainFoodId(db, request.params.id, main_food_id);
      }
      const mainFoodId = await loadMainFoodId(db, request.params.id);
      return dietaryNeedsToDto(needs, mainFoodId);
    },
  );
};

export default dietaryNeedsRoutes;
