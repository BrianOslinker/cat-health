import {
  Type,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox';
import {
  GetWeighInsResponseSchema,
  GetWeightStatusesResponseSchema,
  WeighInsQuerySchema,
  WeightAlertParamsSchema,
  WeightStatusQuerySchema,
  type WeightStatusDTO,
} from 'shared';

import {
  dismissWeightNotice,
  loadWeightStatuses,
  type WeightStatus,
} from '../services/pets/weightStatus.ts';
import { loadPetWeighIns } from '../services/pets/weighIns.ts';
import { Http404NotFoundSchema } from './httpErrorSchemas.ts';
import { PET_NOT_FOUND } from './pets.ts';

/** Every pet's weight against her goal, and what it has lost, under `/api/pets`. */
export const weightStatusRoutes: FastifyPluginAsyncTypebox = async (
  fastify,
) => {
  const { db } = fastify;

  for (const [path, notice] of [
    ['/:id/weight-alert/dismiss', 'weight_alert'],
    ['/:id/slow-weight-loss/dismiss', 'slow_weight_loss'],
  ] as const) {
    fastify.post(
      path,
      {
        schema: {
          params: WeightAlertParamsSchema,
          response: { '204': Type.Null(), '404': Http404NotFoundSchema },
        },
      },
      async (request, reply) => {
        const pet = await db
          .selectFrom('pet')
          .select('id')
          .where('id', '=', request.params.id)
          .executeTakeFirst();
        if (!pet) return reply.code(404).send(PET_NOT_FOUND);
        await dismissWeightNotice(db, pet.id, notice, new Date());
        return reply.code(204).send(null);
      },
    );
  }

  fastify.get(
    '/:id/weigh-ins',
    {
      schema: {
        params: WeightAlertParamsSchema,
        querystring: WeighInsQuerySchema,
        response: {
          '200': GetWeighInsResponseSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { days, timezone = 'UTC' } = request.query;
      const pet = await db
        .selectFrom('pet')
        .select('id')
        .where('id', '=', request.params.id)
        .executeTakeFirst();
      if (!pet) return reply.code(404).send(PET_NOT_FOUND);
      return loadPetWeighIns(db, pet.id, { days, timezone });
    },
  );

  fastify.get(
    '/weight-status',
    {
      schema: {
        querystring: WeightStatusQuerySchema,
        response: { '200': GetWeightStatusesResponseSchema },
      },
    },
    async (request) => {
      const { timezone = 'UTC' } = request.query;
      const pets = await db.selectFrom('pet').select('id').execute();
      const statuses = await loadWeightStatuses(
        db,
        pets.map((pet) => pet.id),
        { now: new Date(), timezone },
      );
      return statuses.map(weightStatusToDto);
    },
  );
};

function weightStatusToDto(status: WeightStatus): WeightStatusDTO {
  const { latest, alert, slowLoss } = status;
  return {
    pet_id: status.petId,
    latest: latest && {
      date: latest.date,
      weight_g: latest.grams,
      timestamp: latest.at.toISOString(),
    },
    goal_g: status.goalG,
    at_goal: status.atGoal,
    alert: alert && {
      since: alert.since,
      loss_g: alert.lossG,
      loss_percent: alert.lossPercent,
    },
    slow_loss: slowLoss && {
      loss_g: slowLoss.lossG,
      loss_percent: slowLoss.lossPercent,
      before_from: slowLoss.before.from,
      before_to: slowLoss.before.to,
    },
  };
}
