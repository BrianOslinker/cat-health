import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { WeighInDTO } from 'shared';

import { middleOf } from '../components/weighInModel.ts';

describe('the middle weight of a day', () => {
  const weighIn = (weight_g: number, device_id: number | null): WeighInDTO => ({
    timestamp: '2026-01-05T10:00:00.000Z',
    date: '2026-01-05',
    weight_g,
    device_id,
    device_name: device_id === null ? null : `Box ${device_id}`,
  });

  it('is of the box that took it', () => {
    const day = [weighIn(4100, 1), weighIn(4120, 2), weighIn(4150, 1)];

    assert.deepEqual(middleOf(day), { grams: 4120, box: '2' });
  });

  it('keeps its box between two weights of the same one', () => {
    assert.deepEqual(middleOf([weighIn(4100, 2), weighIn(4120, 2)]), {
      grams: 4110,
      box: '2',
    });
  });

  it('is of no box between the weights of two', () => {
    assert.deepEqual(middleOf([weighIn(4100, 1), weighIn(4120, 2)]), {
      grams: 4110,
      box: null,
    });
  });
});
