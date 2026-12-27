import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_LITTERBOX_BOX_RULES,
  visitCheckReason,
  type GetEventListItemDTO,
  type LitterboxUseEventDataDTO,
} from '../src/index.ts';

type Visit = Pick<GetEventListItemDTO, 'caused_by' | 'human_reviewed' | 'data'>;

const HELD_STILL: LitterboxUseEventDataDTO = {
  type: 'litterbox_use',
  elimination_type: 'no_elimination',
  elimination_weight: 0,
  duration: 60,
  segments: [
    { state: 'occupied', start: 0, end: 200 },
    { state: 'eliminating', start: 200, end: 270 },
  ],
};

const visit = (
  data: Partial<LitterboxUseEventDataDTO> = {},
  event: Partial<Visit> = {},
): Visit => ({
  caused_by: 'pet',
  human_reviewed: false,
  data: { ...HELD_STILL, ...data },
  ...event,
});

const SWAY_RULE = {
  rule: 'duration' as const,
  with_sway: true,
  longest_pee_s: 10,
  min_still_s: 5,
  min_still_with_waste_s: 3,
};

/** Judged by length and sway, after one squat of `stillS` at 10 Hz. */
const squat = (
  stillS: number,
  elimination_type: LitterboxUseEventDataDTO['elimination_type'],
  pet: NonNullable<LitterboxUseEventDataDTO['analysis']>['pet'] = SWAY_RULE,
) =>
  visit({
    elimination_type,
    segments: [
      { state: 'eliminating', start: 0, end: 40 },
      { state: 'eliminating', start: 100, end: 100 + stillS * 10 },
    ],
    analysis: { rules_version: 1, box: DEFAULT_LITTERBOX_BOX_RULES, pet },
  });

describe('visitCheckReason', () => {
  it('is a cat that held still and left nothing the scale could weigh', () => {
    assert.equal(visitCheckReason(visit()), 'nothing_left');
  });

  it('is not a visit without a still spell', () => {
    const segments = [{ state: 'occupied' as const, start: 0, end: 200 }];
    assert.equal(visitCheckReason(visit({ segments })), null);
    assert.equal(visitCheckReason(visit({ segments: undefined })), null);
  });

  it('is a squat neither short nor long, judged by length and sway', () => {
    for (const seconds of [8, 10, 13]) {
      const type = seconds > 10 ? 'defecation' : 'urination';
      assert.equal(visitCheckReason(squat(seconds, type)), 'close_call');
    }
    assert.equal(visitCheckReason(squat(7.9, 'urination')), null);
    assert.equal(visitCheckReason(squat(13.1, 'defecation')), null);
  });

  it('is a squat of any length where length alone says otherwise', () => {
    assert.equal(visitCheckReason(squat(7, 'defecation')), 'close_call');
    assert.equal(visitCheckReason(squat(15, 'urination')), 'close_call');
  });

  it('measures a squat by the rate of its own trace', () => {
    const slow = squat(10, 'urination');
    assert.equal(
      visitCheckReason({
        ...slow,
        data: { ...slow.data, sample_rate_hz: 20 } as typeof slow.data,
      }),
      null,
    );
  });

  it('is no close call under another rule, or under none', () => {
    const byLength = { ...SWAY_RULE, with_sway: false };
    const wobble = { ...SWAY_RULE, rule: 'wobble' as const };
    for (const pet of [byLength, wobble, null]) {
      assert.equal(visitCheckReason(squat(10, 'urination', pet)), null);
    }
    assert.equal(
      visitCheckReason(visit({ elimination_type: 'urination' })),
      null,
    );
  });

  it('is over once a person has checked the visit', () => {
    const checked = { human_reviewed: true };
    assert.equal(visitCheckReason(visit({}, checked)), null);
    assert.equal(
      visitCheckReason({ ...squat(10, 'urination'), ...checked }),
      null,
    );
  });

  it('is not a visit no cat is named for', () => {
    assert.equal(visitCheckReason(visit({}, { caused_by: 'unknown' })), null);
  });
});
