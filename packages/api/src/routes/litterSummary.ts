import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  LitterSummaryParamsSchema,
  LitterSummaryQuerySchema,
  LitterSummaryResponseSchema,
  type LitterSummaryResponseDTO,
} from 'shared';

import {
  EARLY_AFTER_DAYS,
  FIRM_AFTER_DAYS,
  loadLitterSummary,
  type LitterSummary,
} from '../services/litterbox/litterSummary.ts';
import { Http404NotFoundSchema } from './httpErrorSchemas.ts';
import { PET_NOT_FOUND } from './pets.ts';

/** One pet's use of every litter box against her usual, under `/api/pets`. */
export const litterSummaryRoutes: FastifyPluginAsyncTypebox = async (
  fastify,
) => {
  const { db } = fastify;

  fastify.get(
    '/:id/litter-summary',
    {
      schema: {
        params: LitterSummaryParamsSchema,
        querystring: LitterSummaryQuerySchema,
        response: {
          '200': LitterSummaryResponseSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { timezone = 'UTC' } = request.query;
      const pet = await db
        .selectFrom('pet')
        .select('id')
        .where('id', '=', request.params.id)
        .executeTakeFirst();
      if (!pet) return reply.code(404).send(PET_NOT_FOUND);
      const summary = await loadLitterSummary(db, {
        petId: pet.id,
        now: new Date(),
        timezone,
        onInvalidRow: (eventId) =>
          request.log.error({ eventId }, 'Unreadable litterbox visit skipped'),
      });
      return litterSummaryToDto(summary);
    },
  );
};

function litterSummaryToDto(summary: LitterSummary): LitterSummaryResponseDTO {
  const { comparison, totals } = summary;
  return {
    verdict: comparison.verdict,
    good_days: comparison.goodDays,
    early_after_days: EARLY_AFTER_DAYS,
    firm_after_days: FIRM_AFTER_DAYS,
    first_estimate_on: summary.firstEstimateOn,
    recent_pees: comparison.recentPees,
    usual_pees: comparison.usualPees,
    today_incomplete: summary.todayIncomplete,
    long_pee_gap: summary.longPeeGap,
    last_pee: summary.lastPee?.toISOString() ?? null,
    last_poop: summary.lastPoop,
    boxes: summary.boxes.map((box) => ({
      device_id: box.deviceId,
      name: box.name,
      working: box.working,
      last_seen: box.lastSeen?.toISOString() ?? null,
      sleeps: box.sleeps,
    })),
    box_added_on: summary.boxAddedOn,
    days: summary.days.map(({ date, tracked, pees, poops }) => ({
      date,
      tracked,
      pees,
      poops,
    })),
    pees: summary.pees,
    small_pees: summary.smallPees,
    totals: {
      days: totals.days,
      pees: totals.pees,
      poops: totals.poops,
      no_poop_days: totals.noPoopDays,
      measured_pees: totals.measuredPees,
      ml: totals.ml,
      typical_ml: totals.typicalMl,
    },
    unassigned: summary.unassigned.map((visit) => ({
      event_id: visit.id,
      timestamp: visit.timestamp.toISOString(),
      device_name: visit.name,
    })),
  };
}
