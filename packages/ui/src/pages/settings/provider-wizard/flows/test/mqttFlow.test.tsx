import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { PostDeviceRequestDTO, ProviderAccountDTO } from 'shared';

import { getFlow } from '../registry.ts';
import '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

afterEach(cleanup);

const account: ProviderAccountDTO = {
  id: 1,
  provider: 'mqtt',
  name: 'Home broker',
  enabled: true,
  internal: false,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  config: {},
  stored_secrets: [],
  health: null,
};

const found = {
  externalId: 'litterbox2',
  name: 'litterbox2',
  type: 'litterbox' as const,
  config: { node: 'litterbox2' },
};

describe('adding a battery litter box', () => {
  it('asks only for a name', async () => {
    const added: PostDeviceRequestDTO[] = [];
    const { RegisterDeviceForm, supportedTypes } = getFlow('mqtt');
    await renderWithProviders(
      <RegisterDeviceForm
        account={account}
        prefill={found}
        source={{ kind: 'discovery', device: found }}
        existingDevices={[]}
        isSubmitting={false}
        serverError={null}
        onSubmitDevice={async (payload) => void added.push(payload)}
        onCancel={() => {}}
      />,
      { router: { initialEntries: ['/settings/devices/new'] } },
    );

    assert.deepEqual(supportedTypes, ['litterbox']);
    assert.equal(screen.queryByLabelText(/API key/i), null);
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Upstairs box' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Register Device' }));

    await waitFor(() => assert.equal(added.length, 1));
    assert.deepEqual(added[0], {
      provider_account_id: 1,
      external_id: 'litterbox2',
      name: 'Upstairs box',
      type: 'litterbox',
      config: { node: 'litterbox2' },
    });
  });
});
