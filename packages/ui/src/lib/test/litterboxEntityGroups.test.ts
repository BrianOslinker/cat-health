import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EntityDTO } from 'shared';

import {
  groupLitterboxEntities,
  litterboxLabel,
  litterboxWord,
} from '../litterboxEntityGroups.ts';

const entity = (name: string, type = 'sensor'): EntityDTO => ({
  id: name,
  name,
  type,
  value: 0,
});

const namesOf = (entities: EntityDTO[]) => entities.map(({ name }) => name);

describe('groupLitterboxEntities', () => {
  it("puts each cat's readings together, and no other weight with them", () => {
    const { groups } = groupLitterboxEntities(
      [
        'Milo Weight',
        'Luna Weight',
        'Raw Weight',
        'Luna Daily Visits',
        'Milo Daily Visits',
      ].map((name) => entity(name)),
    );

    assert.deepEqual(
      groups.map(({ id, entities }) => [id, namesOf(entities)]),
      [
        [
          'cats',
          [
            'Luna Weight',
            'Luna Daily Visits',
            'Milo Weight',
            'Milo Daily Visits',
          ],
        ],
        ['sensors', ['Raw Weight']],
      ],
    );
  });

  it('leaves a reading it does not know to the rest', () => {
    const { groups, rest } = groupLitterboxEntities(
      ['WiFi Signal', 'Waste Weight'].map((name) => entity(name)),
    );

    assert.deepEqual(namesOf(groups[0].entities), ['Waste Weight']);
    assert.deepEqual(namesOf(rest), ['WiFi Signal']);
  });
});

describe('litterboxLabel', () => {
  it("names a cat's reading after her, and leaves a name it does not know", () => {
    const entities = ['Luna Daily Visits', 'Luna Weight', 'WiFi Signal'].map(
      (name) => entity(name),
    );

    assert.deepEqual(
      entities.map((shown) => litterboxLabel(shown, entities)),
      [
        { key: 'devices.litterbox_page.cat_visits', cat: 'Luna' },
        { key: 'devices.litterbox_page.cat_weight', cat: 'Luna' },
        null,
      ],
    );
  });
});

describe('litterboxWord', () => {
  it('has words for a raw value, and none for a sentence', () => {
    assert.equal(
      litterboxWord(entity('Elimination Type'), 'no_elimination'),
      'overview.no_elimination',
    );
    assert.equal(litterboxWord(entity('Calibration Step'), 'Calibrated'), null);
  });
});
