import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  movingCat,
  STILL_START,
  visitTrace,
} from '../../../../../../test/helpers/litterboxTraces.ts';
import { StateAnalyzer, type StateResult } from '../StateAnalyzer.ts';

const HZ = 10;
const CAT_G = 4200;
const analyze = (
  grams: number[],
  opts?: ConstructorParameters<typeof StateAnalyzer>[2],
) => new StateAnalyzer([CAT_G], HZ, opts).processEvent(grams);
const stillPeriods = (result: StateResult) =>
  result.periods.filter((p) => p.state === 'eliminating');

/** `count` neighbouring readings at −2 kg, from `atS` into the still stretch. */
function withGarbledReadings(
  grams: number[],
  atS: number,
  count: number,
): number[] {
  const start = STILL_START + atS * HZ;
  return grams.map((g, i) => (i >= start && i < start + count ? -2000 : g));
}

describe('StateAnalyzer corrections', () => {
  const longVisit = visitTrace({
    catG: CAT_G,
    stillS: 12,
    wobbleG: 2,
    wasteG: 30,
  });

  it('ignores one garbled reading inside a still stretch', () => {
    const still = stillPeriods(analyze(withGarbledReadings(longVisit, 6, 1)));

    assert.equal(still.length, 1);
    assert.ok(still[0].end - still[0].start > 100);
  });

  it('does not let one garbled reading cut a still stretch short', () => {
    const grams = visitTrace({
      catG: CAT_G,
      stillS: 9,
      wobbleG: 2,
      wasteG: 30,
    });

    assert.deepEqual(
      stillPeriods(analyze(withGarbledReadings(grams, 1, 1))).map((p) => [
        p.start,
        p.end,
      ]),
      stillPeriods(analyze(grams)).map((p) => [p.start, p.end]),
    );
    assert.equal(stillPeriods(analyze(grams)).length, 1);
  });

  it('keeps a real two-sample jolt', () => {
    const { periods } = analyze(withGarbledReadings(longVisit, 6, 2));

    // What the analyzer finds in this trace without the glitch check.
    const unfiltered: [string, number, number][] = [
      ['entering', 52, 56],
      ['occupied', 56, 210],
      ['gap', 201, 212],
      ['entering', 212, 218],
      ['occupied', 218, 360],
      ['gap', 360, 371],
      ['entering', 371, 373],
      ['gap', 373, 419],
    ];
    assert.deepEqual(
      periods.map((p) => p.state),
      unfiltered.map(([state]) => state),
    );
    unfiltered.forEach(([, start, end], i) => {
      assert.ok(Math.abs(periods[i].start - start) <= 1, `start of ${i}`);
      assert.ok(Math.abs(periods[i].end - end) <= 1, `end of ${i}`);
    });
  });

  it("takes waste as the last second's median", () => {
    // Two neighbours, so the glitch check lets them into the window.
    const { wasteG } = analyze(longVisit.with(-3, -2010).with(-2, -2010));

    assert.ok(wasteG !== null);
    assert.equal(Math.round(wasteG), 30);
  });

  it('reports no waste when the cat never left', () => {
    const { wasteG } = analyze(longVisit.slice(0, STILL_START + 6 * HZ));

    assert.equal(wasteG, null);
  });

  it('weighs the cat from what was on the box first', () => {
    const result = analyze(
      visitTrace({
        catG: CAT_G,
        stillS: 12,
        wobbleG: 2,
        wasteG: 30,
        baseG: 490,
      }),
    );

    assert.ok(Math.abs(result.preEntryG - 490) <= 2);
    assert.ok(Math.abs(result.catWeight - CAT_G) <= 10);
    assert.ok(result.wasteG !== null);
    assert.ok(Math.abs(result.wasteG - 30) <= 2);
  });

  it('weighs a cat that comes soon after a refill without the new litter', () => {
    const visit = visitTrace({
      catG: CAT_G,
      stillS: 12,
      wobbleG: 2,
      wasteG: 30,
      baseG: 1000,
    });
    const after = (stillS: number) =>
      analyze([...new Array<number>(stillS * HZ).fill(1000), ...visit]);

    const result = after(14);
    assert.ok(Math.abs(result.preEntryG - 1000) <= 2);
    assert.ok(Math.abs(result.catWeight - CAT_G) <= 10);
    assert.ok(result.wasteG !== null);
    assert.ok(Math.abs(result.wasteG - 30) <= 2);
    // A cat has held still for 11 s: too soon to call it litter.
    assert.equal(after(0).preEntryG, 0);
  });

  it('reads a trace sampled at 7 Hz in seconds, not samples', () => {
    const hz = 7;
    const grams = visitTrace({
      catG: CAT_G,
      stillS: 12,
      wobbleG: 2,
      wasteG: 30,
      baseG: 490,
      hz,
    });
    // About 4 s of box before the cat: enough at 7 Hz, too few samples at 10.
    const result = new StateAnalyzer([CAT_G], hz).processEvent(grams.slice(5));

    const still = stillPeriods(result);
    assert.equal(still.length, 1);
    const seconds = (still[0].end - still[0].start) / hz;
    assert.ok(Math.abs(seconds - 12) <= 1.5, `held still for ${seconds} s`);
    assert.ok(Math.abs(result.preEntryG - 490) <= 2);
    assert.ok(result.wasteG !== null);
    assert.ok(Math.abs(result.wasteG - 30) <= 2);
  });

  it('merges a gap only within the merge gap', () => {
    const grams = longVisit
      .slice(0, STILL_START + 5 * HZ)
      .concat(movingCat(2, CAT_G), longVisit.slice(STILL_START + 7 * HZ));

    assert.equal(stillPeriods(analyze(grams)).length, 0);
    assert.equal(
      stillPeriods(analyze(grams, { mergeGapSeconds: 3 })).length,
      1,
    );
  });

  const stillTimesFor = () => ({ minStillS: 7, minStillWithWasteS: 5 });

  it('uses the still time for the cat it found', () => {
    const grams = visitTrace({
      catG: CAT_G,
      stillS: 6.5,
      wobbleG: 2,
      wasteG: 30,
    });

    assert.equal(stillPeriods(analyze(grams)).length, 0);
    assert.equal(stillPeriods(analyze(grams, { stillTimesFor })).length, 1);
  });

  it('asks for the still time by index into the ascending known weights', () => {
    const asked: number[] = [];
    const opts = {
      stillTimesFor: (catIndex: number) => {
        asked.push(catIndex);
        return stillTimesFor();
      },
    };
    const visitOf = (catG: number) =>
      visitTrace({ catG, stillS: 12, wobbleG: 2, wasteG: 30 });

    new StateAnalyzer([6000, CAT_G], HZ, opts).processEvent(visitOf(6000));
    new StateAnalyzer([6000, CAT_G], HZ, opts).processEvent(visitOf(CAT_G));
    new StateAnalyzer([6000, CAT_G], HZ, opts).processEvent(visitOf(9000));

    assert.deepEqual(asked, [1, 0, -1]);
  });

  it('wants the longer still time when nothing was left', () => {
    const grams = visitTrace({
      catG: CAT_G,
      stillS: 6.5,
      wobbleG: 2,
      wasteG: 0,
    });

    assert.equal(stillPeriods(analyze(grams, { stillTimesFor })).length, 0);
  });

  it('reports what is on the box against the tare when no cat was seen', () => {
    const grams = Array.from({ length: 100 }, (_, i) => 200 + Math.sin(i))
      .concat(movingCat(3, 2000))
      .concat(Array.from({ length: 50 }, (_, i) => 230 + Math.sin(i)));

    const result = analyze(grams);

    assert.equal(result.detectedCatIndex, -1);
    assert.ok(result.wasteG !== null);
    assert.ok(Math.abs(result.wasteG - 230) <= 2);
  });
});
