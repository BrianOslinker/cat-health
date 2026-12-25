import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isUnweighedHold,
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

describe('isUnweighedHold', () => {
  it('is a cat that held still and left nothing the scale could weigh', () => {
    assert.equal(isUnweighedHold(visit()), true);
  });

  it('is not a visit without a still spell', () => {
    const segments = [{ state: 'occupied' as const, start: 0, end: 200 }];
    assert.equal(isUnweighedHold(visit({ segments })), false);
    assert.equal(isUnweighedHold(visit({ segments: undefined })), false);
  });

  it('is not a visit judged a pee or a poop', () => {
    assert.equal(
      isUnweighedHold(visit({ elimination_type: 'urination' })),
      false,
    );
    assert.equal(
      isUnweighedHold(visit({ elimination_type: 'defecation' })),
      false,
    );
  });

  it('is over once a person has checked the visit', () => {
    assert.equal(isUnweighedHold(visit({}, { human_reviewed: true })), false);
  });

  it('is not a visit no cat is named for', () => {
    assert.equal(isUnweighedHold(visit({}, { caused_by: 'unknown' })), false);
  });
});
