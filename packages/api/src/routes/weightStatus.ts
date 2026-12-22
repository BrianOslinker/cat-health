import {
  Type,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox';
import {
  GetWeightStatusesResponseSchema,
  WeightAlertParamsSchema,
  WeightStatusQuerySchema,
  type WeightStatusDTO,
} from 'shared';

import {
  dismissWeightAlert,
  loadWeightStatuses,
  type WeightStatus,
} from '../services/pets/weightStatus.ts';
import { Http404NotFoundSchema } from './httpErrorSchemas.ts';
import { PET_NOT_FOUND } from './pets.ts';

/** Every pet's weight against her goal, and the fast-loss warning, under `/api/pets`. */
export const weightStatusRoutes: FastifyPluginAsyncTypebox = async (
  fastify,
) => {
  const { db } = fastify;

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

  fastify.post(
    '/:id/weight-alert/dismiss',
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
      await dismissWeightAlert(db, pet.id, new Date());
      return reply.code(204).send(null);
    },
  );
};

function weightStatusToDto(status: WeightStatus): WeightStatusDTO {
  const { latest, alert } = status;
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
  };
}
