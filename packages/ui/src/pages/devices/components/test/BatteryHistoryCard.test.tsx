import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createDefaultSettingsResponse,
  type GetBatteryHistoryResponseDTO,
} from 'shared';

import { BatteryHistoryCard } from '../BatteryHistoryCard.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const history = (
  overrides: Partial<GetBatteryHistoryResponseDTO> = {},
): GetBatteryHistoryResponseDTO => ({
  from: '2026-12-01T10:00:00.000Z',
  to: '2026-12-21T10:00:00.000Z',
  points: [
    {
      at: '2026-12-01T10:00:00.000Z',
      volts: 4.1,
      percent: 95.04,
      chipTempC: null,
    },
    {
      at: '2026-12-21T10:00:00.000Z',
      volts: 3.85,
      percent: 61,
      chipTempC: null,
    },
  ],
  gapMs: 10_800_000,
  silentSince: null,
  daysLeft: 35.9,
  reservePercent: 10,
  latest: {
    at: '2026-12-21T10:00:00.000Z',
    volts: 3.85,
    percent: 61,
    chipTempC: null,
  },
  charges: [],
  drain: { percentPerDay: 1.42, rough: false },
  wakes: {
    lastDay: { visitWakes: 9, falseWakes: 2, awakeS: 780 },
    perDay: { visitWakes: 5.25, falseWakes: null, awakeS: 290 },
  },
  ...overrides,
});

let client: QueryClient;
let spans: unknown[] = [];

const show = (answer: GetBatteryHistoryResponseDTO) => {
  apiClient.defaults.adapter = (config) => {
    const isBattery = config.url === '/devices/2/battery';
    if (isBattery) spans.push(config.params?.days);
    return Promise.resolve({
      data: isBattery ? answer : createDefaultSettingsResponse(),
      status: 200,
      statusText: '',
      headers: {},
      config,
    });
  };
  /* A kept query's clean-up timer would hold the test run open. */
  client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
  renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <BatteryHistoryCard deviceId={2} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
};

afterEach(() => {
  cleanup();
  client.clear();
  spans = [];
});

const timeLeft = async () =>
  (await screen.findByText('Estimated time remaining')).closest('summary')
    ?.textContent;

describe('BatteryHistoryCard', () => {
  it('leads with the level now, and says how long is left', async () => {
    show(history());

    assert.equal(await timeLeft(), 'Estimated time remaining36 days');
    assert.ok(screen.getByText('Until it needs charging, at 10%.'));
    assert.ok(screen.getByText('61.0%', { selector: 'strong' }));
    assert.match(
      screen.getByRole('img', { name: /^Level/ }).ariaLabel ?? '',
      /95.0% to 61.0%$/,
    );
  });

  it('gives the drain, and says when it is rough', async () => {
    show(history());
    await screen.findByText('Uses about 1.4% a day');
    cleanup();

    show(
      history({ daysLeft: null, drain: { percentPerDay: 1.42, rough: true } }),
    );
    await screen.findByText('Uses about 1.4% a day so far');
    cleanup();

    show(history({ daysLeft: null, drain: null }));
    await screen.findByText('61.0%', { selector: 'strong' });
    assert.equal(screen.queryByText(/a day/), null);
  });

  it('sets the last day of wake-ups beside an average one', async () => {
    show(history());

    const table = await screen.findByRole('table', { hidden: true });
    assert.deepEqual(
      [...table.querySelectorAll('tbody tr')].map((row) =>
        [...row.children].map((cell) => cell.textContent),
      ),
      [
        ['Weight change', '9', '5.3'],
        ['False alarm', '2', '–'],
        ['Time awake', '13 min', '4.8 min'],
      ],
    );
  });

  it('still shows the level when an older server answers', async () => {
    const { wakes: _wakes, drain: _drain, ...older } = history();
    show(older as GetBatteryHistoryResponseDTO);

    await screen.findByText('61.0%', { selector: 'strong' });
  });

  it('leaves the wake-ups out until a day of them is known', async () => {
    show(history({ wakes: { lastDay: null, perDay: null } }));

    await screen.findByText('61.0%', { selector: 'strong' });
    assert.equal(screen.queryByText('What uses the battery'), null);
  });

  it('draws no voltage for a box that gives its level', async () => {
    show(history());

    await screen.findByText('61.0%', { selector: 'strong' });
    assert.equal(document.querySelector('[aria-label*=" V to "]'), null);
  });

  it('draws the voltage of a box that gives no level', async () => {
    const { points, latest } = history();
    show(
      history({
        points: points.map((point) => ({ ...point, percent: null })),
        latest: latest && { ...latest, percent: null },
      }),
    );

    await screen.findByText('3.85 V', { selector: 'strong' });
    assert.ok(document.querySelector('[aria-label$="4.10 V to 3.85 V"]'));
  });

  it('reads out the point the arrow keys land on', async () => {
    show(history());

    const reader = await screen.findByRole('slider');
    fireEvent.keyDown(reader, { key: 'Home' });
    assert.ok(screen.getByText(/Dec 1.* · 95\.0% · 4\.10 V$/));
  });

  it('says when it was last charged', async () => {
    show(history({ charges: ['2026-12-05T10:00:00.000Z'] }));

    await screen.findByText(/^Last charged Dec 5, /);
  });

  it('draws no estimate before there is a pace', async () => {
    show(history({ daysLeft: null }));

    await screen.findByText('61.0%', { selector: 'strong' });
    assert.equal(screen.queryByText(/^Estimate,/), null);
  });

  it('says when it is too soon for a number of days', async () => {
    show(history({ daysLeft: null }));

    assert.equal(await timeLeft(), 'Estimated time remainingToo soon to say');
    assert.ok(screen.getByText(/^Shows after about 5% of use/));
  });

  it('gives no time for a battery that is due, silent or without a gauge', async () => {
    const latest = {
      at: '2026-12-21T10:00:00.000Z',
      volts: 3.4,
      percent: 9.6,
      chipTempC: null,
    };
    const cases = [
      { latest },
      { daysLeft: 0.2 },
      { silentSince: '2026-12-10T10:00:00.000Z' },
      { daysLeft: null, latest: { ...latest, percent: null } },
    ];
    for (const overrides of cases) {
      show(history(overrides));
      await screen.findByText('What uses the battery');
      assert.equal(screen.queryByText('Estimated time remaining'), null);
      cleanup();
    }
  });

  it('says to charge a nearly empty battery whose pace is unknown', async () => {
    show(
      history({
        daysLeft: null,
        latest: {
          at: '2026-12-21T10:00:00.000Z',
          volts: 3.4,
          percent: 9.6,
          chipTempC: null,
        },
      }),
    );

    await screen.findByText('Charge it now');
    assert.equal(screen.queryByText('Too soon to say'), null);
  });

  it('says to charge a box that ran flat and went silent', async () => {
    show(
      history({
        daysLeft: null,
        silentSince: '2026-12-10T10:00:00.000Z',
        latest: {
          at: '2026-12-10T10:00:00.000Z',
          volts: 3.3,
          percent: 3,
          chipTempC: null,
        },
      }),
    );
    await screen.findByText(/^Charge it now\. No reading since .*Dec/);
  });

  it('goes by the level it shows', async () => {
    show(
      history({
        daysLeft: null,
        latest: {
          at: '2026-12-21T10:00:00.000Z',
          volts: 3.5,
          percent: 10.04,
          chipTempC: null,
        },
      }),
    );
    await screen.findByText('Charge it now');
  });

  it('says when a silent box was last read, and when to charge now', async () => {
    show(history({ daysLeft: null, silentSince: '2026-12-10T10:00:00.000Z' }));
    await screen.findByText(/^No reading since .*Dec/);
    cleanup();

    show(history({ daysLeft: 0.2 }));
    await screen.findByText('Charge it now');
  });

  it('gives times while the whole history fits in two days', async () => {
    show(history({ from: '2026-12-21T06:00:00.000Z' }));

    await screen.findByText('36 days');
    assert.match(
      screen.getByRole('img', { name: /^Level/ }).ariaLabel ?? '',
      /from Dec 21, \d.* to Dec 21, \d/,
    );
  });

  it('says so when nothing has been recorded', async () => {
    show(history({ points: [], daysLeft: null }));

    await screen.findByText('No battery readings yet');
    assert.equal(screen.queryAllByRole('img').length, 0);
  });

  it('still warns of a box silent for longer than the range', async () => {
    show(
      history({
        points: [],
        silentSince: '2026-12-01T10:00:00.000Z',
        daysLeft: null,
        latest: {
          at: '2026-12-01T10:00:00.000Z',
          volts: 3.5,
          percent: 8,
          chipTempC: null,
        },
      }),
    );

    await screen.findByText('8.0%', { selector: 'strong' });
    assert.ok(document.querySelector('.battery-history-card-warning'));
  });

  it('offers no ranges while they would all show the same', async () => {
    show(history({ from: '2026-12-20T10:00:00.000Z' }));

    await screen.findByText('61.0%', { selector: 'strong' });
    assert.equal(screen.queryByRole('radio', { name: '7 days' }), null);
  });

  it('asks for the span that is picked', async () => {
    show(history());
    await screen.findByText('36 days');

    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));

    await waitFor(() => assert.deepEqual(spans, [30, 7]));
  });
});
