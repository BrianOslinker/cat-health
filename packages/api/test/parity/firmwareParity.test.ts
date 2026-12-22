import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

import {
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  type LitterboxBoxRules,
  type LitterboxPetRules,
} from 'shared';

import {
  analyzeVisit,
  type VisitAnalysis,
} from '../../src/services/litterbox/analyzeVisit.ts';
import {
  DURATION_CAT_RULES,
  FIRMWARE_BOX_RULES,
} from '../helpers/litterboxRules.ts';
import { loadParityVisits, type ParityVisit } from './parityData.ts';

const FIRMWARE_HZ = 10;
const DURATION_CAT_SLOT = 0;

const dir = process.env.LITTERBOX_PARITY_DIR;
const visits = loadParityVisits();

/** A map by visit file kept beside the visits; a missing one is empty. */
function readByFile(name: string): Record<string, string> {
  const path = join(dir ?? '', name);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

/** Judges a visit with its slot indexes as the pet ids. */
function judge(
  visit: ParityVisit,
  sampleRateHz: number,
  box: LitterboxBoxRules,
  rulesOf: (slot: number) => LitterboxPetRules,
): VisitAnalysis {
  return analyzeVisit({
    weightsG: visit.grams,
    sampleRateHz,
    cats: visit.cats
      .map((kg, slot) => ({
        petId: slot,
        weightG: kg * 1000,
        rules: rulesOf(slot),
      }))
      .filter((cat) => cat.weightG > 0),
    box,
  });
}

const judgeAsFirmware = (visit: ParityVisit, sampleRateHz: number) =>
  judge(
    visit,
    sampleRateHz,
    { ...FIRMWARE_BOX_RULES, wobble_threshold_g: visit.threshold },
    (slot) =>
      slot === DURATION_CAT_SLOT
        ? DURATION_CAT_RULES
        : DEFAULT_LITTERBOX_PET_RULES,
  );

/** Everything about the verdict that is not what the firmware said. */
function differences(
  got: VisitAnalysis,
  want: ParityVisit['expected'],
  wantType: string,
): string[] {
  const found: string[] = [];
  if (got.eliminationType !== wantType) {
    found.push(`type ${got.eliminationType}, want ${wantType}`);
  }
  if ((got.petId ?? -1) !== want.cat) {
    found.push(`cat ${got.petId ?? -1}, want ${want.cat}`);
  }
  // Negated `<=`, so that a NaN fails.
  if (!(Math.abs((got.wasteG ?? 0) - want.waste) <= 1)) {
    found.push(`waste ${got.wasteG}, want ${want.waste}`);
  }
  if (want.cat >= 0 && !(Math.abs((got.catWeightG ?? 0) - want.cat_avg) <= 5)) {
    found.push(`cat weight ${got.catWeightG}, want ${want.cat_avg}`);
  }
  const samePeriods =
    got.segments.length === want.periods.length &&
    want.periods.every(([state, start, end], i) => {
      const segment = got.segments[i];
      return (
        segment.state === state &&
        Math.abs(segment.start - start) <= 1 &&
        Math.abs(segment.end - end) <= 1
      );
    });
  if (!samePeriods) {
    const gotPeriods = got.segments.map((s) => [s.state, s.start, s.end]);
    found.push(
      `periods ${JSON.stringify(gotPeriods)}, want ${JSON.stringify(want.periods)}`,
    );
  }
  return found;
}

const verdict = (type: string, cat: number | null) =>
  `${type} (cat ${cat ?? -1})`;

function printList(title: string, lines: string[]): void {
  console.log([`${title}: ${lines.length}`, ...lines].join('\n  '));
}

it(
  'judges every parity visit as the firmware did',
  {
    skip: visits === null && 'LITTERBOX_PARITY_DIR is not set',
  },
  () => {
    if (!visits) return;
    const exceptions = readByFile('exceptions.json');
    const confirmedTypes = readByFile('confirmed-types.json');

    const failures: string[] = [];
    const excepted: string[] = [];
    for (const visit of visits) {
      const { file, expected } = visit;
      const found = differences(
        judgeAsFirmware(visit, FIRMWARE_HZ),
        expected,
        confirmedTypes[file] ?? expected.type,
      );
      if (found.length === 0) continue;
      const line = `${file}: ${found.join('; ')}`;
      if (exceptions[file]) excepted.push(`${line} [${exceptions[file]}]`);
      else failures.push(line);
    }

    console.log(`${visits.length} visits, ${failures.length} failed`);
    printList('Excepted', excepted);
    assert.ok(visits.length > 0, 'no parity visits');
    assert.equal(failures.length, 0, `\n${failures.join('\n')}`);
  },
);

it(
  'reports verdicts that change at the measured sample rate',
  {
    skip: visits === null && 'LITTERBOX_PARITY_DIR is not set',
  },
  () => {
    if (!visits) return;
    const changed = visits.flatMap((visit) => {
      const before = judgeAsFirmware(visit, FIRMWARE_HZ);
      const after = judgeAsFirmware(visit, visit.sample_rate_hz);
      const from = verdict(before.eliminationType, before.petId);
      const to = verdict(after.eliminationType, after.petId);
      return from === to
        ? []
        : [`${visit.file} at ${visit.sample_rate_hz} Hz: ${from} -> ${to}`];
    });
    printList('Changed at the measured sample rate', changed);
  },
);

it(
  'reports verdicts that default rules change from the baseline',
  {
    skip: visits === null && 'LITTERBOX_PARITY_DIR is not set',
  },
  () => {
    if (!visits || !dir) return;
    const baseline: { file: string; type: string; cat: number }[] = JSON.parse(
      readFileSync(join(dir, 'default-baseline.json'), 'utf8'),
    );
    const before = new Map(baseline.map((entry) => [entry.file, entry]));
    const changed = visits.flatMap((visit) => {
      const was = before.get(visit.file);
      assert.ok(was, `${visit.file} is not in the baseline`);
      const now = judge(
        visit,
        FIRMWARE_HZ,
        DEFAULT_LITTERBOX_BOX_RULES,
        () => DEFAULT_LITTERBOX_PET_RULES,
      );
      const from = verdict(was.type, was.cat);
      const to = verdict(now.eliminationType, now.petId);
      return from === to ? [] : [`${visit.file}: ${from} -> ${to}`];
    });
    printList('Changed from the baseline under default rules', changed);
  },
);
