import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createDefaultSettingsResponse, type LitterAmountDTO } from 'shared';

import DailyAmountFold from '../components/DailyAmountFold.tsx';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

afterEach(cleanup);

const READY: LitterAmountDTO = {
  full_days: 7,
  days_needed: 7,
  ready_on: null,
  ml_per_day: 44.6,
  ml_per_kg: 8.1,
  at_least: false,
  usual_ml_per_day: null,
};

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } },
});
queryClient.setQueryData(['settings'], createDefaultSettingsResponse());

const show = (overrides: Partial<LitterAmountDTO> = {}) =>
  renderWithProviders(
    <QueryClientProvider client={queryClient}>
      <RegionalPreferencesProvider>
        <DailyAmountFold
          amount={{ ...READY, ...overrides }}
          petName="Luna"
          formatDay={(date) => `day ${date}`}
        />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );

describe('DailyAmountFold', () => {
  it('starts folded and says a figure is experimental', async () => {
    await show();
    assert.equal(document.querySelector('details')?.open, false);
    assert.ok(screen.getByText('Experimental'));
  });

  it('says how many full days it has and when it is ready', async () => {
    await show({ full_days: 2, ml_per_day: null, ready_on: '2026-07-05' });
    const line = document.querySelector('summary')?.textContent;
    assert.match(line ?? '', /2 of 7 days/);
    assert.equal(screen.queryByText('Experimental'), null);
    assert.ok(screen.getByText(/^Once 7 full days .* how much Luna pees/));
    assert.ok(
      screen.getByText('Ready around day 2026-07-05 if no days are missed.'),
    );
    assert.equal(screen.queryByText(/mL/), null);
  });

  it('gives both measures, rounded, beside the study averages', async () => {
    await show();
    assert.ok(screen.getByText('About 8 mL/kg a day'));
    assert.ok(
      screen.getByText('About 45 mL a day. Over the last 7 full days.'),
    );
    assert.ok(screen.getByText('Usual for Luna'));
    assert.ok(screen.getByText('Not known yet'));
    assert.ok(screen.getByText('10 to 16 mL/kg a day'));
  });

  it('says at least when pees are missing from it', async () => {
    await show({ at_least: true, ml_per_kg: 8.9, usual_ml_per_day: 50 });
    assert.ok(screen.getByText('At least 8 mL/kg a day'));
    assert.ok(screen.getByText(/^At least 44 mL a day/));
    assert.ok(screen.getByText('About 50 mL a day'));
    assert.ok(screen.getByText(/the real total may be higher/));
  });

  it('falls back to mL a day when she was not weighed', async () => {
    await show({ ml_per_kg: null });
    assert.ok(screen.getByText('About 45 mL a day'));
    assert.ok(screen.getByText('Over the last 7 full days.'));
  });
});
