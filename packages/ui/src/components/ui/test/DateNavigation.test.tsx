import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createDefaultSettingsResponse } from 'shared';

import { DateNavigation } from '../DateNavigation.tsx';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const THIS_YEAR = new Date().getFullYear();

const queryClients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) client.clear();
});

async function shownRange(date: string, endDate?: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <DateNavigation
          date={date}
          endDate={endDate}
          isToday={false}
          onPrev={() => {}}
          onNext={() => {}}
          onReset={() => {}}
        />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
  return document.querySelector('.date-navigation-display')?.textContent ?? '';
}

describe('DateNavigation', () => {
  it('names the month of a single day, with the year only for another', async () => {
    const shown = await shownRange(`${THIS_YEAR}-03-05`);
    assert.match(shown, /Mar/);
    assert.ok(!shown.includes(String(THIS_YEAR)));
    cleanup();
    assert.match(
      await shownRange(`${THIS_YEAR - 1}-03-05`),
      new RegExp(`Mar.*${THIS_YEAR - 1}`),
    );
  });

  it('names the months and leaves out this year', async () => {
    const shown = await shownRange(`${THIS_YEAR}-03-05`, `${THIS_YEAR}-04-03`);
    assert.match(shown, /Mar.* – .*Apr/);
    assert.ok(!shown.includes(String(THIS_YEAR)));
  });

  it('gives both years when it starts in an earlier one', async () => {
    const shown = await shownRange(
      `${THIS_YEAR - 1}-12-20`,
      `${THIS_YEAR}-01-18`,
    );
    assert.match(
      shown,
      new RegExp(`Dec.*${THIS_YEAR - 1} – .*Jan.*${THIS_YEAR}`),
    );
  });
});
