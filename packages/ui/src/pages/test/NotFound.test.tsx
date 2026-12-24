import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, screen } from '@testing-library/react';
import i18n from 'i18next';

import NotFound from '../NotFound.tsx';
import en from '@/locales/en.json';
import { ensureTestI18n, renderWithProviders } from '@/test/render.tsx';

afterEach(cleanup);

describe('the page for an unknown address', () => {
  it('says so and leads back to the Overview', async () => {
    await ensureTestI18n();
    i18n.addResourceBundle('en', 'translation', en, true, true);
    await renderWithProviders(<NotFound />, { router: {} });

    assert.ok(screen.getByRole('heading', { name: 'Page not found' }));
    const link = screen.getByRole('link', { name: 'Go to Overview' });
    assert.equal(link.getAttribute('href'), '/');
  });
});
