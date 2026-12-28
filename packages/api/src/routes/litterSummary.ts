import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  DEVICE_SIGNAL_KEYS,
  LitterSummaryParamsSchema,
  LitterSummaryQuerySchema,
  LitterSummaryResponseSchema,
  type LitterSummaryResponseDTO,
} from 'shared';

import {
  loadLitterSummary,
  type LitterSummary,
} from '../services/litterbox/litterSummary.ts';
import { AMOUNT_DAYS } from '../services/litterbox/dailyAmount.ts';
import { COMPARE_AFTER_DAYS } from '../services/litterbox/peeComparison.ts';
import { Http404NotFoundSchema } from './httpErrorSchemas.ts';
import { PET_NOT_FOUND } from './pets.ts';

/** One pet's use of every litter box against her usual, under `/api/pets`. */
export const litterSummaryRoutes: FastifyPluginAsyncTypebox = async (
  fastify,
) => {
  const { db } = fastify;

  const readScaleFault = async (deviceId: number): Promise<boolean> => {
    if (!fastify.hasDecorator('integrationManager')) return false;
    const live =
      await fastify.integrationManager.resolveLiveController(deviceId);
    if (!live.ok) return false;
    const signals = live.controller.getSignals?.() ?? [];
    return signals.some(
      ({ key, value }) =>
        key === DEVICE_SIGNAL_KEYS.SCALE_FAULT &&
        value.kind === 'flag' &&
        value.on,
    );
  };

  /** A box whose signals cannot be read must not cost the whole summary. */
  const hasScaleFault = async (deviceId: number): Promise<boolean> => {
    try {
      return await readScaleFault(deviceId);
    } catch (error) {
      fastify.log.error({ err: error, deviceId }, 'Scale signal unreadable');
      return false;
    }
  };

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
        hasScaleFault,
        onInvalidRow: (eventId) =>
          request.log.error({ eventId }, 'Unreadable litterbox visit skipped'),
      });
      return litterSummaryToDto(summary);
    },
  );
};

function litterSummaryToDto(summary: LitterSummary): LitterSummaryResponseDTO {
  const { comparison, amount } = summary;
  return {
    verdict: comparison.verdict,
    good_days: comparison.goodDays,
    compare_after_days: COMPARE_AFTER_DAYS,
    first_estimate_on: summary.firstEstimateOn,
    recent_pees: comparison.recent && {
      days: comparison.recent.days,
      per_day: comparison.recent.perDay,
    },
    usual_pees_per_day: comparison.usualPerDay,
    today_incomplete: summary.todayIncomplete,
    long_pee_gap: summary.longPeeGap,
    last_pee: summary.lastPee?.toISOString() ?? null,
    last_poop: summary.lastPoop,
    boxes: summary.boxes.map((box) => ({
      device_id: box.deviceId,
      name: box.name,
      working: box.working,
      scale_fault: box.scaleFault,
      scale_unsteady: box.scaleUnsteady,
      last_seen: box.lastSeen?.toISOString() ?? null,
      sleeps: box.sleeps,
    })),
    boxes_changed_on: summary.boxesChangedOn,
    days: summary.days.map(({ date, tracked, pees, poops }) => ({
      date,
      tracked,
      pees,
      poops,
    })),
    pees: summary.pees,
    amount: amount && {
      full_days: amount.fullDays,
      days_needed: AMOUNT_DAYS,
      ready_on: amount.readyOn,
      ml_per_day: amount.recent?.mlPerDay ?? null,
      ml_per_kg: amount.mlPerKg,
      at_least: amount.recent?.isAtLeast ?? false,
      usual_ml_per_day: amount.usualMlPerDay,
    },
    small_pees: summary.smallPees,
    small_poops: summary.smallPoops,
    repeated_strain: summary.repeatedStrain,
    unassigned: summary.unassigned.map((visit) => ({
      event_id: visit.id,
      timestamp: visit.timestamp.toISOString(),
      device_name: visit.name,
    })),
  };
}
