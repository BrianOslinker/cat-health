import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  type GetEventListItemDTO,
  type LitterboxUseEventDataDTO,
} from 'shared';

import EventTimelineItem from '../EventTimelineItem.tsx';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const MOVEMENT: GetEventListItemDTO = {
  id: 1,
  parent_event_id: null,
  pet_id: null,
  caused_by: 'unknown',
  attributed_by: null,
  device_id: 2,
  timestamp: '2026-09-01T08:00:00.000Z',
  timestamp_precision: null,
  recorded_at: null,
  data: {
    type: 'litterbox_use',
    elimination_type: 'no_elimination',
    elimination_weight: 0,
    duration: 9,
    below_cat_weight: true,
  },
  human_reviewed: false,
  note: null,
  note_updated_at: null,
};

const VISIT: LitterboxUseEventDataDTO = {
  type: 'litterbox_use',
  elimination_type: 'urination',
  elimination_weight: 31,
  duration: 60,
};

const HELD_STILL: GetEventListItemDTO = {
  ...MOVEMENT,
  pet_id: 1,
  caused_by: 'pet',
  attributed_by: 'weight',
  data: {
    ...VISIT,
    elimination_type: 'no_elimination',
    elimination_weight: 0,
    segments: [{ state: 'eliminating', start: 200, end: 270 }],
  },
};

let client: QueryClient;

async function renderRow(event: GetEventListItemDTO) {
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
    },
  });
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  client.setQueryData(['pets'], []);
  return renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <ul>
          <EventTimelineItem event={event} showDevice={false} />
        </ul>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

describe('a litter box record on the timeline', () => {
  afterEach(() => {
    cleanup();
    client.clear();
  });

  it('is a scale movement when it held no cat', async () => {
    await renderRow(MOVEMENT);
    assert.ok(screen.getByText('Scale movement'));
  });

  it('gives what was left its own colour, and straining over it', async () => {
    const colourOf = async (data: Partial<LitterboxUseEventDataDTO>) => {
      await renderRow({
        ...MOVEMENT,
        pet_id: 1,
        caused_by: 'pet',
        data: { ...VISIT, ...data },
      });
      const classes = screen.getByText('31 g').className;
      cleanup();
      return /timeline-value-(\w+)/.exec(classes)?.[1] ?? 'default';
    };
    assert.equal(await colourOf({ elimination_type: 'urination' }), 'pee');
    assert.equal(await colourOf({ elimination_type: 'defecation' }), 'poop');
    assert.equal(await colourOf({ elimination_type: 'both' }), 'default');
    assert.equal(
      await colourOf({ elimination_type: 'urination', straining: true }),
      'danger',
    );
  });

  it('asks for a check when a cat held still and nothing was weighed', async () => {
    await renderRow(HELD_STILL);
    assert.ok(screen.getByText('Please check'));
    assert.ok(screen.getByText('Little or nothing left'));
  });

  it('asks for a check on a close call between pee and poop', async () => {
    await renderRow({
      ...HELD_STILL,
      data: {
        ...VISIT,
        segments: [{ state: 'eliminating', start: 0, end: 90 }],
        analysis: {
          rules_version: 1,
          box: DEFAULT_LITTERBOX_BOX_RULES,
          pet: {
            ...DEFAULT_LITTERBOX_PET_RULES,
            rule: 'duration',
            with_sway: true,
          },
        },
      },
    });
    assert.ok(screen.getByText('Please check'));
    assert.ok(screen.getByText('Pee'));
  });

  it('stops asking once the visit is checked', async () => {
    await renderRow({ ...HELD_STILL, human_reviewed: true });
    assert.equal(screen.queryByText('Please check'), null);
  });

  it('is a visit once a person names its cat', async () => {
    await renderRow({ ...MOVEMENT, pet_id: 1, caused_by: 'pet' });
    assert.equal(screen.queryByText('Scale movement'), null);
  });
});
