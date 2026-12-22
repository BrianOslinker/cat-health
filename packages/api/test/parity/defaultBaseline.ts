/**
 * Records what the app's analyzer says about every parity visit before the
 * litter box rules change it, so later verdicts under default rules can be
 * compared with it. Writes `$LITTERBOX_PARITY_DIR/default-baseline.json` once.
 *
 *   LITTERBOX_PARITY_DIR=<dir> node --experimental-strip-types packages/api/test/parity/defaultBaseline.ts
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  StateAnalyzer,
  determineEliminationType,
} from '../../src/services/devices/providers/esphome/StateAnalyzer.ts';
import { loadParityVisits } from './parityData.ts';

const SAMPLE_RATE_HZ = 10;

const dir = process.env.LITTERBOX_PARITY_DIR;
const visits = loadParityVisits();
if (!dir || !visits) {
  throw new Error('Set LITTERBOX_PARITY_DIR to the parity data directory');
}
const target = join(dir, 'default-baseline.json');
if (existsSync(target)) {
  throw new Error(
    `${target} exists. It records the unmodified app, so it is not overwritten.`,
  );
}

const baseline = visits.map((visit) => {
  const slotsG = visit.cats.map((kg) => kg * 1000);
  // The analyzer's cat index is into the known weights in ascending order.
  const knownG = slotsG.filter((g) => g > 0).sort((a, b) => a - b);
  const result = new StateAnalyzer(knownG, SAMPLE_RATE_HZ).processEvent(
    visit.grams,
  );
  return {
    file: visit.file,
    type: determineEliminationType(result.periods),
    cat:
      result.detectedCatIndex < 0
        ? -1
        : slotsG.indexOf(knownG[result.detectedCatIndex]),
    periods: result.periods,
  };
});

writeFileSync(target, JSON.stringify(baseline), { flag: 'wx' });
console.log(`${baseline.length} visits written to ${target}`);
