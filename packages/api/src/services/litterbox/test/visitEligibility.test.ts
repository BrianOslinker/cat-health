import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type {
  DecodedLitterboxRawData,
  LitterboxVisitBox,
  LitterboxVisitTrailer,
} from 'shared';

import {
  frameFor,
  trailerFor,
  visitWeights,
} from '../../../../test/helpers/litterboxVisitFrames.ts';
import { shouldJudge, storedWasteG } from '../visitEligibility.ts';

const weights = visitWeights();
const { box } = trailerFor(weights);

const decoded = (
  overrides: Partial<LitterboxVisitTrailer> = {},
): DecodedLitterboxRawData => {
  const { frame } = frameFor(weights, overrides);
  return {
    version: 3,
    startTime: null,
    context: {},
    weights: frame.weights,
    deviceVisit: frame,
  };
};

describe('shouldJudge', () => {
  it('judges a plain device record', () => {
    assert.equal(shouldJudge(decoded()), true);
  });

  it('judges a trace with no device record', () => {
    assert.equal(
      shouldJudge({ version: 2, startTime: null, context: {}, weights }),
      true,
    );
  });

  const refused: [string, Partial<LitterboxVisitTrailer>][] = [
    ['too short', { long_enough: false }],
    ['continuing another', { continued: true }],
    ['without a verdict', { visit: null }],
    ['missing samples', { stored: weights.length - 1 }],
    ['ending low', { box: { ...box, low_end: true } }],
    ...['scoop', 'top_up', 'deep_clean', 'lifted'].map(
      (kind): [string, Partial<LitterboxVisitTrailer>] => [
        `a ${kind}`,
        { box: { ...box, kind } },
      ],
    ),
  ];
  for (const [what, overrides] of refused) {
    it(`refuses a record ${what}`, () => {
      assert.equal(shouldJudge(decoded(overrides)), false);
    });
  }
});

describe('storedWasteG', () => {
  const waste = (input: {
    wasteG: number | null;
    preEntryG?: number;
    lastWeightG?: number;
    box?: Partial<LitterboxVisitBox>;
  }) =>
    storedWasteG({
      analysis: { wasteG: input.wasteG, preEntryG: input.preEntryG ?? 0 },
      lastWeightG: input.lastWeightG ?? 0,
      box: input.box && { ...box, ...input.box },
    });

  it('is what the analysis found the cat left', () => {
    assert.equal(waste({ wasteG: 30, lastWeightG: 77 }), 30);
  });

  it('falls back to the last reading above what sat there first', () => {
    assert.equal(waste({ wasteG: null, lastWeightG: 28.6 }), 29);
    assert.equal(waste({ wasteG: null, preEntryG: 100, lastWeightG: 130 }), 30);
  });

  it('corrects the last reading too', () => {
    assert.equal(
      waste({ wasteG: null, lastWeightG: 520, box: { lid_delta: 490 } }),
      30,
    );
  });

  it('does not count the lid going back on', () => {
    assert.equal(waste({ wasteG: 520, box: { lid_delta: 490 } }), 30);
  });

  it('leaves out a lid that moved before the cat got in', () => {
    assert.equal(
      waste({ wasteG: 30, preEntryG: 488, box: { lid_delta: 490 } }),
      30,
    );
  });

  it('does not count the box coming back up from a low end', () => {
    assert.equal(waste({ wasteG: 1330, box: { recovered_g: 1300 } }), 30);
  });

  it('is never below zero', () => {
    assert.equal(waste({ wasteG: -12 }), 0);
  });
});
