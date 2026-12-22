import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A recorded visit and the litter box firmware's verdict on it. The visits are
 * private household data, so they live outside the repository, in
 * `$LITTERBOX_PARITY_DIR/parity.jsonl`, one of these per line.
 */
export interface ParityVisit {
  file: string;
  cats: number[]; // kg, 5 slots, 0 = empty
  threshold: number; // g
  sample_rate_hz: number; // measured, from the record's drops
  grams: number[];
  box_event: string; // "none", "scoop", ...
  confirmed: string | null; // the user's note
  expected: {
    type: string;
    cat: number; // slot in `cats`, -1 = none
    waste: number;
    cat_avg: number; // 0 = no weight
    periods: [state: string, start: number, end: number, sd: number][];
  };
}

/** Every parity visit, or null when `LITTERBOX_PARITY_DIR` is unset. */
export function loadParityVisits(): ParityVisit[] | null {
  const dir = process.env.LITTERBOX_PARITY_DIR;
  if (!dir) return null;
  return readFileSync(join(dir, 'parity.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ParityVisit);
}
