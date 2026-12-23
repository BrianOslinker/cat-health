import {
  Type,
  type FastifyPluginAsyncTypebox,
} from '@fastify/type-provider-typebox';
import {
  FountainDayBodySchema,
  FountainDayParamsSchema,
  FountainSummaryQuerySchema,
  FountainSummaryResponseSchema,
} from 'shared';

import {
  loadFountainSummary,
  saveFountainDay,
} from '../services/water/fountainDays.ts';

/** The shared fountain's daily totals, sent by the smart home, under `/api/fountain`. */
export const fountainRoutes: FastifyPluginAsyncTypebox = async (fastify) => {
  const { db } = fastify;

  fastify.get(
    '/',
    {
      schema: {
        querystring: FountainSummaryQuerySchema,
        response: { '200': FountainSummaryResponseSchema },
      },
    },
    async (request) => {
      const { timezone = 'UTC' } = request.query;
      const summary = await loadFountainSummary(db, {
        now: new Date(),
        timezone,
      });
      return {
        has_readings: summary.hasReadings,
        yesterday_ml: summary.yesterdayMl,
        usual_ml: summary.usualMl,
      };
    },
  );

  fastify.put(
    '/days/:date',
    {
      schema: {
        params: FountainDayParamsSchema,
        body: FountainDayBodySchema,
        response: { '204': Type.Null() },
      },
    },
    async (request, reply) => {
      await saveFountainDay(db, request.params.date, request.body.ml);
      return reply.code(204).send(null);
    },
  );
};
