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

const LENGTH_RULE = { ...SWAY_RULE, with_sway: false };

/** One squat of `stillS` at 10 Hz, `beforeS` after the cat got in. */
const squat = (
  stillS: number,
  elimination_type: LitterboxUseEventDataDTO['elimination_type'],
  {
    pet = LENGTH_RULE,
    beforeS = elimination_type === 'defecation' ? 40 : 12,
  }: {
    pet?: NonNullable<LitterboxUseEventDataDTO['analysis']>['pet'];
    beforeS?: number;
  } = {},
) => {
  const start = 30 + beforeS * 10;
  return visit({
    elimination_type,
    segments: [
      { state: 'entering', start: 0, end: 30 },
      { state: 'occupied', start: 30, end: start },
      { state: 'eliminating', start, end: start + stillS * 10 },
      {
        state: 'eliminating',
        start: start + stillS * 10 + 50,
        end: start + stillS * 10 + 90,
      },
    ],
    analysis: { rules_version: 1, box: DEFAULT_LITTERBOX_BOX_RULES, pet },
  });
};

describe('visitCheckReason', () => {
  it('is a cat that held still and left nothing the scale could weigh', () => {
    assert.equal(visitCheckReason(visit()), 'nothing_left');
  });

  it('is one that held still too briefly to count, and left nothing', () => {
    const segments = [{ state: 'occupied' as const, start: 0, end: 200 }];
    const brief = { segments, brief_still: true as const };
    assert.equal(visitCheckReason(visit(brief)), 'nothing_left');
    assert.equal(
      visitCheckReason(visit({ ...brief, elimination_type: 'urination' })),
      null,
    );
    assert.equal(
      visitCheckReason(visit(brief, { human_reviewed: true })),
      null,
    );
    assert.equal(
      visitCheckReason(visit(brief, { caused_by: 'unknown' })),
      null,
    );
  });

  it('is not a visit without a still spell', () => {
    const segments = [{ state: 'occupied' as const, start: 0, end: 200 }];
    assert.equal(visitCheckReason(visit({ segments })), null);
    assert.equal(visitCheckReason(visit({ segments: undefined })), null);
  });

  it('is a squat neither short nor long, with or without sway', () => {
    for (const pet of [LENGTH_RULE, SWAY_RULE]) {
      for (const seconds of [7.5, 10, 12.5]) {
        const type = seconds > 10 ? 'defecation' : 'urination';
        assert.equal(
          visitCheckReason(squat(seconds, type, { pet })),
          'close_call',
        );
      }
      assert.equal(visitCheckReason(squat(7.4, 'urination', { pet })), null);
      assert.equal(visitCheckReason(squat(12.6, 'defecation', { pet })), null);
    }
  });

  it('marks the same close calls when the time before decided them', () => {
    const pet = { ...LENGTH_RULE, with_time_before: true };
    const late = squat(9, 'defecation', { pet, beforeS: 40 });
    const early = squat(12, 'urination', { pet, beforeS: 12 });
    assert.equal(visitCheckReason(late), 'close_call');
    assert.equal(visitCheckReason(early), 'close_call');
    assert.equal(visitCheckReason(squat(6, 'urination', { pet })), null);
  });

  it('is near the limit the cat was judged by, whatever that is', () => {
    const pet = { ...LENGTH_RULE, longest_pee_s: 20 };
    assert.equal(visitCheckReason(squat(10, 'urination', { pet })), null);
    assert.equal(
      visitCheckReason(squat(17.5, 'urination', { pet })),
      'close_call',
    );
    assert.equal(
      visitCheckReason(squat(22.5, 'defecation', { pet })),
      'close_call',
    );
  });

  it("goes by the cat's own range and time before", () => {
    const pet = {
      ...LENGTH_RULE,
      with_time_before: true,
      close_call_s: 1,
      long_before_s: 50,
    };
    assert.equal(visitCheckReason(squat(8.9, 'urination', { pet })), null);
    const late = (beforeS: number) =>
      visitCheckReason(squat(9.5, 'urination', { pet, beforeS }));
    assert.equal(late(50), 'close_call');
    assert.equal(late(51), 'close_call_long_before');
  });

  it('is a squat of any length where length alone says otherwise', () => {
    const sway = { pet: SWAY_RULE };
    assert.equal(visitCheckReason(squat(7, 'defecation', sway)), 'close_call');
    assert.equal(visitCheckReason(squat(15, 'urination', sway)), 'close_call');
  });

  it('says when the time before a close call points the other way', () => {
    const reason = (
      type: 'urination' | 'defecation',
      seconds: number,
      beforeS: number,
    ) => visitCheckReason(squat(seconds, type, { beforeS }));
    assert.equal(reason('urination', 9, 27), 'close_call');
    assert.equal(reason('urination', 9, 28), 'close_call_long_before');
    assert.equal(reason('defecation', 12, 28), 'close_call');
    assert.equal(reason('defecation', 12, 27), 'close_call_short_before');
  });

  it('goes by the longest of several squats', () => {
    const late = squat(9, 'urination');
    const segments = [
      { state: 'occupied' as const, start: 0, end: 100 },
      { state: 'eliminating' as const, start: 100, end: 140 },
      { state: 'occupied' as const, start: 140, end: 300 },
      { state: 'eliminating' as const, start: 300, end: 390 },
    ];
    assert.equal(
      visitCheckReason({
        ...late,
        data: { ...late.data, segments } as typeof late.data,
      }),
      'close_call_long_before',
    );
  });

  it('leaves the time before out where the length is plain', () => {
    assert.equal(
      visitCheckReason(squat(6, 'urination', { beforeS: 60 })),
      null,
    );
    assert.equal(
      visitCheckReason(squat(20, 'defecation', { beforeS: 5 })),
      null,
    );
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
    const wobble = { ...LENGTH_RULE, rule: 'wobble' as const };
    for (const pet of [wobble, null]) {
      assert.equal(visitCheckReason(squat(10, 'urination', { pet })), null);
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
