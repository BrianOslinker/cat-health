import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import {
  createDefaultSettingsResponse,
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  type LitterboxPetRules,
  type PetLitterboxRulesDTO,
} from 'shared';

import AddEditPetPage from '../AddEditPetPage.tsx';
import PetLitterboxRulesPage from '../PetLitterboxRulesPage.tsx';
import apiClient from '@/api/apiClient';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import { renderWithProviders } from '@/test/render.tsx';

const BOX = {
  ...DEFAULT_LITTERBOX_BOX_RULES,
  min_still_s: 7,
  min_still_with_waste_s: 5,
};
const DURATION: LitterboxPetRules = {
  ...DEFAULT_LITTERBOX_PET_RULES,
  rule: 'duration',
};
const PET = {
  id: 1,
  name: 'Light cat',
  breed: '',
  birth_date: null,
  microchip: null,
  sex: 'female',
  altered: 'altered',
  presence: { state: 'home' },
  closed_at: null,
};

const requests: { method: string; url: string; data: unknown }[] = [];
let answer: PetLitterboxRulesDTO;

apiClient.defaults.adapter = async (config) => {
  const method = config.method?.toUpperCase() ?? '';
  const url = config.url ?? '';
  const data: unknown =
    typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
  if (method !== 'GET') requests.push({ method, url, data });
  const body = () => {
    if (url.endsWith('/preview')) {
      return {
        visits: 74,
        changes: [],
        weight_changes: 0,
        reviewed: { total: 0, matching: 0 },
      };
    }
    return method === 'PUT' ? { ...answer, rules: data } : answer;
  };
  return {
    data: body(),
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  };
};

const queryClients: QueryClient[] = [];

afterEach(() => {
  cleanup();
  requests.splice(0);
  for (const client of queryClients.splice(0)) client.clear();
});

async function renderAt(path: string, saved: Partial<PetLitterboxRulesDTO>) {
  answer = {
    rules: DEFAULT_LITTERBOX_PET_RULES,
    boxes: [BOX, BOX],
    ...saved,
  };
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  client.setQueryData(['pets'], [PET]);
  client.setQueryData(['pet', 1], PET);
  client.setQueryData(['petLitterboxRules', 1], answer);

  const router = createMemoryRouter(
    [
      {
        path: '/settings/pets/:id/litterbox-rules',
        element: <PetLitterboxRulesPage />,
      },
      { path: '/settings/pets/:id', element: <AddEditPetPage /> },
    ],
    { initialEntries: [path] },
  );
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <RouterProvider router={router} />
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
  return { router, client };
}

const renderPage = (saved: Partial<PetLitterboxRulesDTO> = {}) =>
  renderAt('/settings/pets/1/litterbox-rules', saved);

const rule = (name: RegExp) =>
  screen.getByRole<HTMLInputElement>('radio', { name });
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>('button', { name });

async function retype(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLElement,
  value: string,
) {
  await user.clear(input);
  if (value) await user.type(input, value);
}

describe('PetLitterboxRulesPage', () => {
  it('asks for the longest pee only where the rule uses it', async () => {
    const user = userEvent.setup();
    await renderPage();
    assert.equal(rule(/^Wobble/).checked, true);
    assert.equal(screen.queryByLabelText('Pee/poop cutoff'), null);

    await user.click(rule(/^Length(?! \+)/));

    assert.equal(field('Pee/poop cutoff').value, '10');
  });

  it('leaves the longest pee out where sway decides, and keeps its value', async () => {
    const user = userEvent.setup();
    await renderPage({ rules: { ...DURATION, longest_pee_s: 12 } });

    await user.click(rule(/^Length \+ movement ratio/));
    assert.equal(screen.queryByLabelText('Pee/poop cutoff'), null);
    await user.click(button('Save Changes'));

    await waitFor(() => assert.equal(requests.length, 1));
    assert.deepEqual(requests[0].data, {
      ...DURATION,
      longest_pee_s: 12,
      with_sway: true,
    });
  });

  it('asks for a longest pee short enough to matter beside sway', async () => {
    const user = userEvent.setup();
    await renderPage({
      rules: { ...DURATION, longest_pee_s: 6, with_sway: true },
    });

    await retype(user, field('Pee/poop cutoff'), '12');

    assert.equal(field('Pee/poop cutoff').value, '12');
  });

  it('shows the longest pee beside sway when another time clashes with it', async () => {
    const user = userEvent.setup();
    await renderPage({
      rules: {
        ...DURATION,
        with_sway: true,
        min_still_s: 20,
        min_still_with_waste_s: 5,
      },
    });
    assert.equal(screen.queryByLabelText('Pee/poop cutoff'), null);

    await retype(user, field('If 10 g or more is left'), '15');

    assert.ok(field('Pee/poop cutoff'));
    assert.equal(
      screen.getByRole('alert').textContent,
      "Can't be shorter than the shortest time that counts as a squat",
    );
  });

  it('says the movement ratio was tuned for one cat, chosen or not', async () => {
    const user = userEvent.setup();
    await renderPage();
    assert.ok(screen.getByText(/tuned for one particularly difficult cat/));

    await user.click(rule(/^Length \+ movement ratio/));

    assert.ok(screen.getByText(/tuned for one particularly difficult cat/));
  });

  it('says nothing of the litter boxes and their limits', async () => {
    await renderPage();

    assert.equal(screen.queryByText(/boxes|box's|wobble,/), null);
    assert.ok(screen.getByText('Leave empty to use the standard time.'));
  });

  it('describes each time to a screen reader too', async () => {
    await renderPage({ rules: DURATION });

    const described = (label: string) =>
      document.getElementById(
        field(label).getAttribute('aria-describedby') ?? '',
      )?.textContent;
    assert.equal(described('Pee/poop cutoff'), 'A longer squat is a poop.');
    assert.equal(
      described('Still for at least'),
      "Anything shorter isn't recorded as a pee or poop.",
    );
    assert.equal(
      described('If 10 g or more is left'),
      'Then a shorter time is enough.',
    );
  });

  it("says what to enter where a box's time no longer fits", async () => {
    const user = userEvent.setup();
    await renderPage();

    await retype(user, field('Still for at least'), '4');

    assert.ok(
      screen.getByText(
        'If 10 g or more is left: The standard time is longer. Enter 4 s or less',
      ),
    );
  });

  it('previews and saves for this pet, sway kept as a kind of duration', async () => {
    const user = userEvent.setup();
    const { router } = await renderPage();

    await user.click(rule(/^Length \+ movement ratio/));
    await user.click(button('Try on past visits'));
    assert.ok(await screen.findByText('No past visits would change'));
    await user.click(button('Save Changes'));

    await waitFor(() =>
      assert.equal(router.state.location.pathname, '/settings/pets/1'),
    );
    const data = { ...DURATION, with_sway: true };
    assert.deepEqual(requests, [
      { method: 'POST', url: '/pets/1/litterbox-rules/preview', data },
      { method: 'PUT', url: '/pets/1/litterbox-rules', data },
    ]);
  });

  it('saves the time before as a kind of duration, and says what it does', async () => {
    const user = userEvent.setup();
    await renderPage({ rules: { ...DURATION, with_sway: true } });

    await user.click(rule(/^Length \+ time before/));
    assert.ok(
      screen.getByText(/^A squat under 7.5 s is a pee, over 12.5 s a poop/),
    );
    assert.ok(screen.getByText('The middle of the close-call range.'));
    assert.ok(screen.getByText('Close calls are marked "Please check".'));
    await user.click(button('Save Changes'));

    await waitFor(() => assert.equal(requests.length, 1));
    assert.deepEqual(requests[0].data, {
      ...DURATION,
      with_time_before: true,
      close_call_s: 2.5,
      long_before_s: 27,
    });
  });

  it('keeps the range of the typed longest pee while another field is wrong', async () => {
    const user = userEvent.setup();
    await renderPage({ rules: { ...DURATION, with_time_before: true } });

    await retype(user, field('Pee/poop cutoff'), '12');
    await retype(user, field('Still for at least'), '999');

    assert.ok(screen.getByText(/^A squat under 9.5 s is a pee, over 14.5 s/));
  });

  it("saves the cat's own close call and time before, and spells them out", async () => {
    const user = userEvent.setup();
    await renderPage({ rules: { ...DURATION, with_time_before: true } });
    assert.equal(button('Save Changes').disabled, true);

    await retype(user, field('Close-call margin'), '3');
    await retype(user, field('Time before the squat'), '40');
    assert.ok(
      screen.getByText(/^A squat under 7 s is a pee, over 13 s a poop/),
    );
    await user.click(button('Save Changes'));

    await waitFor(() => assert.equal(requests.length, 1));
    assert.deepEqual(requests[0].data, {
      ...DURATION,
      with_time_before: true,
      close_call_s: 3,
      long_before_s: 40,
    });
  });

  it('refuses a close call as long as the longest pee', async () => {
    const user = userEvent.setup();
    await renderPage({ rules: { ...DURATION, with_time_before: true } });

    await retype(user, field('Close-call margin'), '10');

    assert.equal(
      screen.getByRole('alert').textContent,
      'Has to be less than "Pee/poop cutoff"',
    );
    assert.equal(screen.queryByText(/^A squat under/), null);
    assert.equal(button('Save Changes').disabled, true);

    /* A range error elsewhere holds back this one, but not the nonsense. */
    await retype(user, field('Still for at least'), '999');
    assert.equal(screen.queryByText(/^A squat under/), null);
  });

  it('hides both for another method, and keeps what was saved', async () => {
    const user = userEvent.setup();
    const own = { close_call_s: 3, long_before_s: 40 };
    await renderPage({
      rules: { ...DURATION, with_time_before: true, ...own },
    });

    await retype(user, field('Close-call margin'), '');
    await user.click(rule(/^Length(?! \+)/));
    assert.equal(screen.queryByLabelText('Close-call margin'), null);
    assert.equal(screen.queryByLabelText('Time before the squat'), null);
    await user.click(button('Save Changes'));

    await waitFor(() => assert.equal(requests.length, 1));
    assert.deepEqual(requests[0].data, { ...DURATION, ...own });
  });

  it('shows a saved time-before rule', async () => {
    await renderPage({ rules: { ...DURATION, with_time_before: true } });
    assert.equal(rule(/^Length \+ time before/).checked, true);
    assert.equal(field('Pee/poop cutoff').value, '10');
  });

  it('shows a saved sway rule, and drops the sway for plain duration', async () => {
    const user = userEvent.setup();
    await renderPage({ rules: { ...DURATION, with_sway: true } });
    assert.equal(rule(/^Length \+ movement ratio/).checked, true);

    await user.click(rule(/^Length(?! \+)/));
    await user.click(button('Save Changes'));

    await waitFor(() => assert.equal(requests.length, 1));
    assert.deepEqual(requests[0].data, DURATION);
  });

  it("re-scores this pet's visits when asked to", async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(
      screen.getByRole('switch', {
        name: "Also re-score Light cat's past visits",
      }),
    );
    await user.click(button('Save Changes'));

    await waitFor(() => assert.equal(requests.length, 2));
    assert.equal(requests[1].url, '/pets/1/litterbox-visits/reidentify');
  });

  it('shows what an empty time stands for, if the boxes agree', async () => {
    await renderPage({ boxes: [BOX, { ...BOX, min_still_s: 8 }] });

    assert.equal(field('If 10 g or more is left').placeholder, '5');
    assert.equal(field('Still for at least').placeholder, 'Standard');
  });

  it('refuses a time that does not fit every box', async () => {
    const user = userEvent.setup();
    await renderPage({
      boxes: [BOX, { ...BOX, min_still_s: 6, min_still_with_waste_s: 5 }],
    });

    await retype(user, field('If 10 g or more is left'), '6.5');

    assert.equal(
      screen.getByRole('alert').textContent,
      'Can\'t be longer than "Still for at least"',
    );
    assert.equal(button('Try on past visits').disabled, true);
    assert.equal(button('Save Changes').disabled, true);
  });

  it('forgets unreadable text in a field the newer rule hides', async () => {
    const { client } = await renderPage({ rules: DURATION });
    const input = field('Pee/poop cutoff');
    Object.defineProperty(input, 'validity', {
      get: () => ({ badInput: true }),
    });
    fireEvent.input(input, { target: { value: '' } });
    assert.equal(button('Try on past visits').disabled, true);

    client.setQueryData(['petLitterboxRules', 1], {
      ...answer,
      rules: DEFAULT_LITTERBOX_PET_RULES,
    });

    await waitFor(() =>
      assert.equal(screen.queryByLabelText('Pee/poop cutoff'), null),
    );
    assert.equal(button('Try on past visits').disabled, false);
    assert.equal(button('Save Changes').disabled, true);
  });
});

describe('the rule on the pet page', () => {
  const link = () =>
    screen.queryByRole('link', { name: /Visit classification/ });

  it('is named, and leads to its page', async () => {
    await renderAt('/settings/pets/1', { rules: DURATION });

    assert.equal(
      link()?.getAttribute('href'),
      '/settings/pets/1/litterbox-rules',
    );
    assert.match(link()?.textContent ?? '', /Length$/);
  });

  it('is left out where no box judges visits', async () => {
    await renderAt('/settings/pets/1', { boxes: [] });

    assert.ok(screen.getByRole('button', { name: 'Save Changes' }));
    assert.equal(link(), null);
  });
});
