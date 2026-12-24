import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EntityDTO } from 'shared';

import {
  beyondCards,
  groupLitterboxEntities,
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
  it('leaves a reading it does not know to the rest', () => {
    const { groups, rest } = groupLitterboxEntities(
      ['WiFi Signal', 'Waste Weight'].map((name) => entity(name)),
    );

    assert.deepEqual(namesOf(groups[0].entities), ['Waste Weight']);
    assert.deepEqual(namesOf(rest), ['WiFi Signal']);
  });
});

describe('beyondCards', () => {
  it("leaves out each cat's readings, and no other weight with them", () => {
    const shown = beyondCards(
      ['Milo Weight', 'Milo Daily Visits', 'Raw Weight'].map((name) =>
        entity(name),
      ),
    );

    assert.deepEqual(namesOf(shown), ['Raw Weight']);
  });

  it("leaves out the box's own verdict on the last visit", () => {
    const shown = beyondCards(
      ['Elimination Type', 'Uptime'].map((name) => entity(name)),
    );

    assert.deepEqual(namesOf(shown), ['Uptime']);
  });
});

describe('litterboxWord', () => {
  it('has words for a raw value, and none for a sentence', () => {
    assert.equal(
      litterboxWord(entity('State Machine'), 'empty'),
      'devices.litterbox_page.no_cat',
    );
    assert.equal(litterboxWord(entity('Calibration Step'), 'Calibrated'), null);
  });
});
