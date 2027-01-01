import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WeighInDTO } from 'shared';

import { middleOf } from '../components/weighInModel.ts';

const at = (hour: number) => Date.UTC(2026, 0, 5, hour);

describe('the middle weight of a day', () => {
  const weighIn = (
    weight_g: number,
    device_id: number | null,
    hour = 10,
  ): WeighInDTO => ({
    timestamp: new Date(at(hour)).toISOString(),
    date: '2026-01-05',
    weight_g,
    device_id,
    device_name: device_id === null ? null : `Box ${device_id}`,
  });

  it('is of the box that took it', () => {
    const day = [weighIn(4100, 1, 18), weighIn(4120, 2, 9), weighIn(4150, 1)];

    assert.deepEqual(middleOf(day), { at: at(9), grams: 4120, box: '2' });
  });

  it('keeps its box between two weights of the same one', () => {
    assert.deepEqual(middleOf([weighIn(4100, 2), weighIn(4120, 2)]), {
      at: at(10),
      grams: 4110,
      box: '2',
    });
  });

  it('is of no box between the weights of two', () => {
    assert.deepEqual(middleOf([weighIn(4100, 1, 8), weighIn(4120, 2, 12)]), {
      at: at(10),
      grams: 4110,
      box: null,
    });
  });
});
