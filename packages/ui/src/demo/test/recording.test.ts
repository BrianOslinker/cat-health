import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { GetEventListItemDTO } from 'shared';

import {
  answerGet,
  firstEvent,
  listEvents,
  type DemoFiles,
} from '../recording.ts';

const NOW = '2026-12-23T19:40:00.000Z';

const event = (
  id: number,
  overrides: Partial<GetEventListItemDTO> = {},
): GetEventListItemDTO => ({
  id,
  parent_event_id: null,
  pet_id: 1,
  caused_by: 'pet',
  attributed_by: 'weight',
  device_id: 1,
  timestamp: `2026-12-${String(id).padStart(2, '0')}T12:00:00.000Z`,
  timestamp_precision: null,
  recorded_at: NOW,
  data: { type: 'litterbox_use', elimination_type: 'urination', duration: 40 },
  human_reviewed: false,
  attention: [],
  note: null,
  note_updated_at: null,
  ...overrides,
});

const files = (answers: Record<string, unknown>): DemoFiles => ({
  recording: async () => ({
    now: NOW,
    timezone: 'Europe/London',
    detailsPerFile: 50,
    trendWindow: { days: 30, count: 3 },
    answers,
  }),
  events: async () => [],
  details: async (file) => (file === 1 ? { 51: { id: 51 } } : {}),
});

const ids = (params: Record<string, unknown>, events: GetEventListItemDTO[]) =>
  listEvents(events, params).data.map(({ id }) => id);

describe('answerGet', () => {
  it('finds an answer whatever time zone and order the page asks in', async () => {
    const answer = await answerGet(
      files({ '/a/1?days=7&kind=x': 'saved' }),
      '/a/1',
      { timezone: 'Asia/Tokyo', kind: 'x', days: 7, none: undefined },
    );
    assert.deepEqual(answer, { status: 200, data: 'saved' });
  });

  it('answers 404 for what was not recorded', async () => {
    const { status } = await answerGet(files({}), '/a/1', {});
    assert.equal(status, 404);
  });

  it('reads an event from the file that holds it', async () => {
    const found = await answerGet(files({}), '/events/51', {});
    assert.deepEqual(found, { status: 200, data: { id: 51 } });
    assert.equal((await answerGet(files({}), '/events/99', {})).status, 404);
  });

  for (const [what, endTime, window] of [
    ['this month', '2026-12-23T23:59:59.999Z', 0],
    ['this month, asked far to the east', '2026-12-24T12:59:59.999Z', 0],
    ['the month before', '2026-11-23T23:59:59.999Z', 1],
    ['longer ago than was recorded', '2025-01-01T00:00:00.000Z', 2],
  ] as const) {
    it(`finds the litter box window for ${what}`, async () => {
      const path = '/events/litterbox-trends/1';
      const { data } = await answerGet(
        files({ [`${path}?window=${window}`]: window }),
        path,
        { startTime: 'any', endTime },
      );
      assert.equal(data, window);
    });
  }
});

describe('listEvents', () => {
  it('leaves out children, and keeps to the pet, box, type and times asked for', () => {
    const events = [
      event(9, { parent_event_id: 8 }),
      event(8),
      event(7, { pet_id: 2 }),
      event(6, { device_id: 2 }),
      event(5, { data: { type: 'weight_measurement', weight: 4000 } }),
      event(4),
      event(3),
    ];
    assert.deepEqual(
      ids(
        {
          pet_id: 1,
          device_id: 1,
          eventType: 'litterbox_use',
          startTime: '2026-12-04T00:00:00.000Z',
          endTime: '2026-12-08T23:00:00.000Z',
        },
        events,
      ),
      [8, 4],
    );
  });

  it('tells a scale movement from a visit', () => {
    const moved = event(2, {
      pet_id: null,
      caused_by: 'unknown',
      data: {
        type: 'litterbox_use',
        elimination_type: 'no_elimination',
        below_cat_weight: true,
        duration: 4,
      },
    });
    const events = [event(3), moved];
    assert.deepEqual(ids({ scale_movement: false }, events), [3]);
    assert.deepEqual(ids({ scale_movement: true }, events), [2]);
  });

  it("counts an unnamed visit as any cat's only when asked what needs a person", () => {
    const events = [
      event(5, {
        pet_id: null,
        caused_by: 'unknown',
        attention: ['pet_unknown'],
      }),
      event(4, { attention: ['pet_unconfirmed'] }),
      event(3, { pet_id: 2, attention: ['pet_unconfirmed'] }),
      event(2),
    ];
    assert.deepEqual(ids({ pet_id: 1, needs_attention: true }, events), [5, 4]);
    assert.deepEqual(ids({ pet_id: 1 }, events), [4, 2]);
  });

  it('gives a page at a time and says whether there is more', () => {
    const events = [event(5), event(4), event(3)];
    const first = listEvents(events, { limit: 2, offset: 0 });
    assert.deepEqual([first.total, first.hasMore], [3, true]);
    assert.equal(listEvents(events, { limit: 2, offset: 2 }).hasMore, false);
  });
});

describe('firstEvent', () => {
  const events = [event(5), event(4, { pet_id: 2 }), event(3)];

  it('finds the oldest or the newest match', () => {
    assert.equal(
      firstEvent(events, { pet_id: 1, order: 'asc' }).timestamp,
      event(3).timestamp,
    );
    assert.equal(
      firstEvent(events, { pet_id: 1, order: 'desc' }).timestamp,
      event(5).timestamp,
    );
  });

  it('gives null when nothing matches', () => {
    assert.equal(
      firstEvent(events, { pet_id: 3, order: 'asc' }).timestamp,
      null,
    );
  });
});
