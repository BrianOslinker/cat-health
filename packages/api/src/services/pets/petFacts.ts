import type { PetFactGroup } from 'shared';
import type { PetStatus } from './petStatus.ts';

export type PetFactKey =
  | 'presence'
  | 'weight'
  | 'weight_loss'
  | 'litterbox_visits_today'
  | 'urinations_today'
  | 'urine_today'
  | 'defecations_today'
  | 'last_litterbox_visit'
  | 'last_urination'
  | 'last_defecation'
  | 'water_today'
  | 'last_drink'
  | 'food_today'
  | 'last_meal';

/**
 * What a fact holds. Each quantity has one unit: `weight` is kilograms,
 * `volume` millilitres, `energy` kilocalories; `state` is a word and `problem`
 * whether there is one.
 */
export type PetFactQuantity =
  | 'state'
  | 'problem'
  | 'timestamp'
  | 'weight'
  | 'volume'
  | 'energy'
  | 'count';

/**
 * How successive values relate: a `level` is a reading as it stands, a
 * `daily_total` starts again at the household's midnight (`PetStatus.dayStart`).
 * Left out for values that are not readings, such as a timestamp.
 */
export type PetFactAccumulation = 'level' | 'daily_total';

/** One thing known about a pet, in the app's terms, for whoever mirrors it elsewhere. */
export interface PetFact {
  key: PetFactKey;
  group: PetFactGroup;
  quantity: PetFactQuantity;
  accumulation?: PetFactAccumulation;
  /** Null when it is not known yet. */
  value: number | string | boolean | Date | null;
  /** Metadata beside the value, never a value of its own. */
  attributes?: Record<string, unknown>;
}

const kilograms = (grams: number) => grams / 1000;

function presenceFacts(status: PetStatus): PetFact[] {
  const { presence } = status;
  return [
    {
      key: 'presence',
      group: 'presence',
      quantity: 'state',
      value: presence?.state ?? null,
      attributes: {
        context: presence?.context ?? null,
        since: presence?.since ?? null,
      },
    },
  ];
}

function weightFacts(status: PetStatus): PetFact[] {
  return [
    {
      key: 'weight',
      group: 'weight',
      quantity: 'weight',
      accumulation: 'level',
      value: status.weight ? kilograms(status.weight.grams) : null,
      attributes: {
        measured_at: status.weight?.measuredAt ?? null,
        target:
          status.targetWeightG === null
            ? null
            : kilograms(status.targetWeightG),
      },
    },
    {
      key: 'weight_loss',
      group: 'weight',
      quantity: 'problem',
      value: status.weightAlert !== null,
      attributes: {
        since: status.weightAlert?.since ?? null,
        loss_kg:
          status.weightAlert === null
            ? null
            : kilograms(status.weightAlert.lossG),
        loss_percent: status.weightAlert?.lossPercent ?? null,
      },
    },
  ];
}

function litterboxFacts(status: PetStatus): PetFact[] {
  const { litterbox } = status;
  const count = (key: PetFactKey, value: number): PetFact => ({
    key,
    group: 'litterbox',
    quantity: 'count',
    accumulation: 'daily_total',
    value,
  });
  const last = (key: PetFactKey, at: Date | null): PetFact => ({
    key,
    group: 'litterbox',
    quantity: 'timestamp',
    value: at,
  });
  return [
    count('litterbox_visits_today', litterbox.visitsToday),
    {
      ...count('urinations_today', litterbox.urinationsToday),
      attributes: { very_small: litterbox.smallUrinationsToday },
    },
    {
      key: 'urine_today',
      group: 'litterbox',
      quantity: 'volume',
      accumulation: 'daily_total',
      value: litterbox.urineMlToday,
    },
    count('defecations_today', litterbox.defecationsToday),
    last('last_litterbox_visit', litterbox.lastVisitAt),
    last('last_urination', litterbox.lastUrinationAt),
    last('last_defecation', litterbox.lastDefecationAt),
  ];
}

/**
 * A day's intake and when it last happened. The band it is judged against
 * rides along as attributes: it is a setting, flat for weeks, not a reading.
 */
function intakeFacts(
  group: 'water' | 'food',
  quantity: 'volume' | 'energy',
  keys: { today: PetFactKey; last: PetFactKey },
  intake: {
    today: number;
    lastAt: Date | null;
    band: { lower: number; upper: number } | null;
  },
): PetFact[] {
  return [
    {
      key: keys.today,
      group,
      quantity,
      accumulation: 'daily_total',
      value: intake.today,
      attributes: {
        target_minimum: intake.band?.lower ?? null,
        target_maximum: intake.band?.upper ?? null,
      },
    },
    { key: keys.last, group, quantity: 'timestamp', value: intake.lastAt },
  ];
}

/**
 * Everything published about a pet. A group contributes only when
 * `status.sources` says something feeds it and it is not held back, so no
 * fact sits at unknown for want of hardware.
 */
export function petFacts(
  status: PetStatus,
  heldBack: ReadonlySet<PetFactGroup>,
): PetFact[] {
  const wanted = (group: PetFactGroup) =>
    status.sources[group] !== null && !heldBack.has(group);

  const facts: PetFact[] = [];
  if (wanted('presence')) facts.push(...presenceFacts(status));
  if (wanted('weight')) facts.push(...weightFacts(status));
  if (wanted('litterbox')) facts.push(...litterboxFacts(status));
  if (wanted('water')) {
    facts.push(
      ...intakeFacts(
        'water',
        'volume',
        { today: 'water_today', last: 'last_drink' },
        {
          today: status.water.mlToday,
          lastAt: status.water.lastDrinkAt,
          band: status.water.band,
        },
      ),
    );
  }
  if (wanted('food')) {
    facts.push(
      ...intakeFacts(
        'food',
        'energy',
        { today: 'food_today', last: 'last_meal' },
        {
          today: status.food.kcalToday,
          lastAt: status.food.lastMealAt,
          band: status.food.band,
        },
      ),
    );
  }
  return facts;
}
