import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen } from '@testing-library/react';

import { DiscoverDevicesStep } from '../DiscoverDevicesStep.tsx';
import '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

afterEach(cleanup);

const renderEmpty = (onSkip: () => void) =>
  renderWithProviders(
    <DiscoverDevicesStep
      accountId={1}
      isDiscovering={false}
      discoveredDevices={[]}
      existingDevices={[]}
      allowsDirectRegistration={false}
      selectionMode="multi"
      emptyMessage="Nothing has been heard yet."
      onSelect={() => {}}
      onDirectRegister={() => {}}
      onRescan={() => {}}
      onCancel={() => {}}
      onSkip={onSkip}
    />,
  );

describe('DiscoverDevicesStep with a message of its own for nothing found', () => {
  it('says it and offers to skip, with nothing to import', async () => {
    let skipped = 0;
    await renderEmpty(() => (skipped += 1));

    assert.ok(screen.getByText('Nothing has been heard yet.'));
    assert.equal(
      screen.queryByRole('button', { name: 'Import & continue' }),
      null,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    assert.equal(skipped, 1);
  });
});
