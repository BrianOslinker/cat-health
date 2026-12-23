import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SignalValue as SignalValueData } from 'shared';

import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';
import { SignalValue } from '../SignalValue.tsx';

/* A kept query's clean-up timer would hold the test run open. */
const client = new QueryClient({
  defaultOptions: { queries: { gcTime: Infinity, retry: false } },
});

afterEach(() => {
  cleanup();
  client.clear();
});

const textOf = async (value: SignalValueData, stale = false) => {
  const { container } = await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <SignalValue value={value} stale={stale} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
  return container.textContent;
};

const FAULT: SignalValueData = {
  kind: 'flag',
  on: true,
  key: 'devices.signals.values.check_sensors',
  params: { sensors: '2, 4' },
};

describe('SignalValue', () => {
  it('shows a weight with its share of the full one', async () => {
    assert.equal(
      await textOf({
        kind: 'number',
        value: 2.92,
        unit: 'kg',
        decimals: 1,
        percent: 66.36,
      }),
      '2.9 kg · 66%',
    );
  });

  it('says why there is no reading, where the device says', async () => {
    assert.equal(
      await textOf({
        kind: 'none',
        key: 'devices.signals.values.none_recorded',
      }),
      'None recorded yet',
    );
    assert.equal(await textOf({ kind: 'none' }), '—');
  });

  it('says what is wrong instead of yes, where the device says', async () => {
    assert.equal(await textOf(FAULT), 'Check sensor 2, 4');
    assert.equal(await textOf({ kind: 'flag', on: true }), 'Yes');
  });

  it('shows nothing last known of a device out of reach', async () => {
    assert.equal(await textOf(FAULT, true), '—');
  });
});
