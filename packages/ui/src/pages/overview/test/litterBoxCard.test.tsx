import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { act, cleanup, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from 'i18next';
import { MemoryRouter } from 'react-router';
import { format, subDays, subHours } from 'date-fns';
import {
  createDefaultSettingsResponse,
  type FountainSummaryResponseDTO,
  type GetPetResponseDTO,
  type LitterSummaryResponseDTO,
} from 'shared';

import LitterBoxCard from '../components/LitterBoxCard.tsx';
import LitterSummarySections from '../components/LitterSummarySections.tsx';
import apiClient from '@/api/apiClient';
import { PetContext } from '@/contexts/PetContext';
import RegionalPreferencesProvider from '@/contexts/RegionalPreferencesProvider';
import en from '@/locales/en.json';
import { ensureTestI18n, renderWithProviders } from '@/test/render.tsx';

const MILO: GetPetResponseDTO = {
  id: 1,
  name: 'Milo',
  breed: 'Ragdoll',
  birth_date: null,
  microchip: null,
  sex: 'unknown',
  altered: 'unknown',
  presence: null,
  closed_at: null,
};

const NOW = new Date();
const BOX = {
  device_id: 1,
  name: 'Hall box',
  working: true,
  scale_fault: false,
  scale_unsteady: false,
  last_seen: NOW.toISOString(),
  sleeps: false,
};

function summaryOf(
  overrides: Partial<LitterSummaryResponseDTO> = {},
): LitterSummaryResponseDTO {
  return {
    verdict: 'usual',
    good_days: 140,
    compare_after_days: 56,
    first_estimate_on: null,
    recent_pees: { days: 56, per_day: 1.23 },
    usual_pees_per_day: 1.14,
    today_incomplete: false,
    long_pee_gap: null,
    last_pee: null,
    last_poop: null,
    boxes: [BOX, { ...BOX, device_id: 2, name: 'Attic box', sleeps: true }],
    boxes_changed_on: null,
    days: Array.from({ length: 14 }, (_, index) => ({
      date: format(subDays(NOW, 13 - index), 'yyyy-MM-dd'),
      tracked: true,
      pees: index === 13 ? 0 : 2,
      poops: 1,
    })),
    pees: [],
    amount: null,
    small_pees: [],
    small_poops: [],
    repeated_strain: [],
    unassigned: [],
    ...overrides,
  };
}

const LEARNING = {
  verdict: 'learning',
  good_days: 5,
  recent_pees: null,
  usual_pees_per_day: null,
} as const;

let summary = summaryOf();
let isFailing = false;
let fountain: FountainSummaryResponseDTO;

/* Installed for the life of the process, so no request reaches the network. */
apiClient.defaults.adapter = async (config) => {
  if (isFailing) throw new Error('offline');
  const answers: Record<string, unknown> = {
    '/pets/1/litter-summary': summary,
    '/fountain': fountain,
  };
  return {
    data: answers[config.url ?? ''] ?? [],
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  };
};

const queryClients: QueryClient[] = [];

beforeEach(() => {
  summary = summaryOf();
  isFailing = false;
  fountain = { has_readings: true, yesterday_ml: 81, usual_ml: 78 };
});

afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) client.clear();
});

async function renderLitter(node: React.ReactNode, path = '/') {
  await ensureTestI18n();
  i18n.addResourceBundle('en', 'translation', en, true, true);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClients.push(client);
  client.setQueryData(['settings'], createDefaultSettingsResponse());
  await renderWithProviders(
    <QueryClientProvider client={client}>
      <RegionalPreferencesProvider>
        <PetContext.Provider
          value={{
            selectedPet: MILO,
            setSelectedPet: () => {},
            pets: [MILO],
            allPets: [MILO],
            isLoading: false,
            error: null,
          }}
        >
          <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
        </PetContext.Provider>
      </RegionalPreferencesProvider>
    </QueryClientProvider>,
  );
}

const renderCard = () => renderLitter(<LitterBoxCard petId={1} />);
const renderPage = (path?: string) =>
  renderLitter(<LitterSummarySections pet={MILO} />, path);

/** The fold with this title. */
function foldOf(title: string) {
  const fold = screen.getByRole('heading', { name: title }).closest('details');
  assert.ok(fold);
  return fold;
}
const vetFold = () => foldOf('Straining to pee? Call a vet');
const lineOf = (fold: HTMLElement) =>
  fold.querySelector('summary')?.textContent ?? '';

describe('LitterBoxCard', () => {
  it('keeps its warnings when a later refresh fails', async () => {
    summary = summaryOf({
      boxes: [{ ...BOX, working: false }],
    });
    await renderCard();
    await screen.findByText(/Hall box/);

    isFailing = true;
    await act(async () => {
      await queryClients[0].refetchQueries();
      /* The query library tells the card in a later turn. */
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    assert.ok(screen.getByText(/Hall box/));
  });

  it('names itself and links to its page', async () => {
    await renderCard();
    assert.ok(await screen.findByRole('heading', { name: 'Litter box' }));
    assert.equal(
      screen
        .getByRole('link', { name: 'Open litter box details' })
        .getAttribute('href'),
      '/overview/litterbox',
    );
  });

  it('gives the last eight weeks beside the time before', async () => {
    await renderCard();
    assert.ok(await screen.findByText('No clear change in pees'));
    assert.ok(
      screen.getByText(
        'About 1.2 a day over 8 weeks, 1.1 before. Small changes may not show.',
      ),
    );
  });

  it('leaves the learning to the page', async () => {
    summary = summaryOf({ ...LEARNING, last_pee: NOW.toISOString() });
    await renderCard();
    assert.ok(await screen.findByText('0 min ago'));
    assert.equal(screen.queryByText(/Too soon|Learning/), null);
    assert.equal(screen.queryByText(/working/), null);
  });

  it('still warns of small pees while it is learning', async () => {
    summary = summaryOf({ ...LEARNING, small_pees: [NOW.toISOString()] });
    await renderCard();
    assert.ok(
      await screen.findByText(
        '1 visit in the last 2 days left little or no pee.',
      ),
    );
    assert.ok(
      screen.getByText(
        'Watch Milo in the box. If you see straining, call a vet immediately.',
      ),
    );
  });

  it('still warns of an incomplete day while it is learning', async () => {
    summary = summaryOf({
      ...LEARNING,
      today_incomplete: true,
      boxes: [{ ...BOX, working: false }],
    });
    await renderCard();
    assert.ok(await screen.findByText('Today is incomplete'));
    assert.ok(screen.getByText(/Hall box offline since/));
  });

  it('still warns of a long time without a pee while it is learning', async () => {
    summary = summaryOf({
      ...LEARNING,
      long_pee_gap: { hours: 75 },
      small_pees: [NOW.toISOString()],
    });
    await renderCard();
    assert.ok(await screen.findByText('No pee recorded for 3 days'));
    assert.ok(screen.getByText(/find any, call a vet immediately/));
    assert.ok(screen.getByText(/left little or no pee/));
  });

  it('names the shorter stretch while there are fewer days', async () => {
    summary = summaryOf({
      good_days: 60,
      recent_pees: { days: 30, per_day: 1 },
    });
    await renderCard();
    assert.ok(await screen.findByText(/over 4 weeks/));
  });

  it('gives both rates and the vet when there are more pees', async () => {
    summary = summaryOf({ verdict: 'more', usual_pees_per_day: 0.8 });
    await renderCard();
    assert.ok(await screen.findByText('More pees than usual'));
    assert.ok(
      screen.getByText(
        'About 1.2 a day over 8 weeks, up from 0.8. Worth mentioning to your vet.',
      ),
    );
  });

  it('says to look outside the boxes when there are fewer pees', async () => {
    summary = summaryOf({ verdict: 'fewer', usual_pees_per_day: 2 });
    await renderCard();
    assert.ok(await screen.findByText('Fewer pees than usual'));
    assert.ok(screen.getByText(/down from 2\.0\./));
    assert.ok(screen.getByText(/Check for pee outside the boxes/));
  });

  it('says the boxes changed on the day they did', async () => {
    summary = summaryOf({
      boxes_changed_on: format(NOW, 'yyyy-MM-dd'),
      today_incomplete: true,
    });
    await renderCard();
    assert.ok(
      await screen.findByText(
        'The boxes changed today, so visits may be missing. Check the boxes yourself.',
      ),
    );
  });

  it('puts an offline box ahead of a usual count', async () => {
    summary = summaryOf({
      today_incomplete: true,
      boxes: [{ ...BOX, working: false }],
    });
    await renderCard();
    assert.ok(await screen.findByText('Today is incomplete'));
    assert.ok(screen.getByText(/Hall box offline since/));
  });

  it('says the scale is failing of a box that is not offline', async () => {
    summary = summaryOf({
      today_incomplete: true,
      boxes: [{ ...BOX, working: false, scale_fault: true }],
    });
    await renderCard();
    assert.ok(await screen.findByText('Today is incomplete'));
    assert.ok(screen.getByText(/Hall box has a scale fault/));
    assert.equal(screen.queryByText(/offline/), null);
    assert.equal(screen.queryByText(/working/), null);
  });

  it('names an unsteady scale instead of saying the boxes work', async () => {
    summary = summaryOf({
      boxes: [
        BOX,
        { ...BOX, device_id: 2, name: 'Attic box', scale_unsteady: true },
      ],
    });
    await renderCard();
    assert.ok(
      await screen.findByText(
        'Attic box has an unsteady scale, so weights may be wrong.',
      ),
    );
    assert.equal(screen.queryByText(/boxes working/), null);
    assert.ok(screen.getByText('No clear change in pees'));
  });

  it('puts a long time without a pee ahead of a usual count', async () => {
    summary = summaryOf({ long_pee_gap: { hours: 75 } });
    await renderCard();
    assert.ok(await screen.findByText('No pee recorded for 3 days'));
    assert.ok(screen.getByText(/find any, call a vet immediately/));
    assert.equal(screen.queryByText(/No clear change/), null);
  });

  it('puts a long time without a pee ahead of an offline box', async () => {
    summary = summaryOf({
      long_pee_gap: { hours: 100 },
      today_incomplete: true,
      boxes: [{ ...BOX, working: false }],
    });
    await renderCard();
    assert.ok(await screen.findByText('No pee recorded for 4 days'));
    assert.ok(screen.getByText(/Some visits may be missing/));
    assert.ok(screen.getByText(/Hall box offline since/));
  });

  it('says so when a cat has no pee on record', async () => {
    summary = summaryOf({ long_pee_gap: { hours: null } });
    await renderCard();
    assert.ok(await screen.findByText('No pee recorded yet'));
  });

  it('mentions recent visits that left next to nothing', async () => {
    summary = summaryOf({
      small_pees: [subDays(NOW, 5), subDays(NOW, 1), NOW].map((at) =>
        at.toISOString(),
      ),
    });
    await renderCard();
    assert.ok(
      await screen.findByText(
        /2 visits in the last 2 days left little or no pee/,
      ),
    );
  });

  it('warns of a recent poop that left next to nothing', async () => {
    summary = summaryOf({
      small_poops: [subDays(NOW, 5), NOW].map((at) => at.toISOString()),
    });
    await renderCard();
    assert.ok(
      await screen.findByText(
        /1 visit in the last 2 days looked like a poop but left almost nothing/,
      ),
    );
    assert.ok(screen.getByText(/If you see straining, call a vet immediately/));
    assert.equal(screen.queryByText(/left little or no pee/), null);
  });

  it('warns once of repeated long squats that left little', async () => {
    summary = summaryOf({
      small_poops: [NOW.toISOString()],
      repeated_strain: [NOW.toISOString()],
    });
    await renderCard();
    assert.ok(
      await screen.findByText(/Two or more long squats left little or nothing/),
    );
    assert.ok(screen.getByText(/If you see straining, call a vet immediately/));
    assert.equal(screen.queryByText(/looked like a poop/), null);
  });

  it('drops the repeated squats after two days', async () => {
    summary = summaryOf({ repeated_strain: [subDays(NOW, 2).toISOString()] });
    await renderCard();
    await screen.findByText('No clear change in pees');
    assert.equal(screen.queryByText(/long squat/), null);
  });

  it('keeps a small pee beside the repeated squats', async () => {
    summary = summaryOf({
      small_pees: [NOW.toISOString()],
      repeated_strain: [NOW.toISOString()],
    });
    await renderCard();
    assert.ok(await screen.findByText(/long squats left little or nothing/));
    assert.ok(screen.getByText(/1 visit in the last 2 days left little/));
  });

  it('does not let an offline box hide a count that is off', async () => {
    summary = summaryOf({
      verdict: 'fewer',
      today_incomplete: true,
      boxes: [{ ...BOX, working: false }],
    });
    await renderCard();
    assert.ok(await screen.findByText('Fewer pees than usual'));
    assert.ok(screen.getByText(/Hall box offline since/));
  });

  it("leaves today's count to the journal", async () => {
    const { days } = summaryOf();
    summary = summaryOf({
      last_pee: NOW.toISOString(),
      days: days.map((day, index) =>
        index === 13 ? { ...day, pees: 10 } : day,
      ),
    });
    await renderCard();
    assert.ok(await screen.findByText('0 min ago'));
    assert.equal(screen.queryByText(/recorded today|Today so far/), null);
  });

  it('says so when there is no pee yet today', async () => {
    summary = summaryOf({ last_pee: subHours(NOW, 33).toISOString() });
    await renderCard();
    assert.ok(await screen.findByText('none recorded today'));
  });

  it('says once that a cat has no pee on record', async () => {
    await renderCard();
    await screen.findByText('No clear change in pees');
    assert.equal(screen.queryByText('none recorded today'), null);
  });

  it('draws a week and today without a key on a quiet week', async () => {
    summary = summaryOf({
      boxes_changed_on: format(subDays(NOW, 3), 'yyyy-MM-dd'),
    });
    await renderCard();
    const grid = await screen.findByRole('img', { name: /^Today so far/ });
    assert.equal(grid.querySelectorAll('.litter-day-grid-column').length, 8);
    assert.equal(grid.querySelector('.boxes-changed'), null);
    assert.equal(document.querySelector('.litter-day-grid-legend'), null);
  });

  it('explains the marks that say a day cannot be read as it stands', async () => {
    const { days } = summaryOf();
    summary = summaryOf({
      days: days.map((day, index) =>
        index === 10 ? { ...day, tracked: false } : day,
      ),
      small_pees: [subDays(NOW, 5).toISOString()],
    });
    await renderCard();
    assert.ok(await screen.findByText('not fully recorded'));
    assert.ok(screen.getByText('very small pee, not counted'));
  });

  it('tells 33 hours from a day', async () => {
    summary = summaryOf({ last_pee: subHours(NOW, 33).toISOString() });
    await renderCard();
    assert.ok(await screen.findByText('33 h ago'));
  });

  it('says when a recent visit has no cat', async () => {
    summary = summaryOf({
      unassigned: [
        { event_id: 7, timestamp: NOW.toISOString(), device_name: null },
      ],
    });
    await renderCard();
    assert.ok(await screen.findByText(/1 recent visit has no cat/));
    assert.equal(screen.queryByText(/boxes working/), null);
  });

  it('leaves the vet advice to the page on an ordinary day', async () => {
    await renderCard();
    await screen.findByText('No clear change in pees');
    assert.equal(screen.queryByText(/call a vet/i), null);
  });
});

describe('LitterSummarySections', () => {
  it('keeps the full days and the longer advice', async () => {
    summary = summaryOf({ verdict: 'more', usual_pees_per_day: 0.8 });
    await renderPage();
    assert.ok(
      await screen.findByText(
        'About 1.2 pees a day over the last 56 full days, up from 0.8. Worth mentioning to your vet, sooner if Milo is also drinking more or losing weight.',
      ),
    );
  });

  it('folds when to call a vet', async () => {
    await renderPage();
    await screen.findByText('No clear change in pees');
    assert.equal(vetFold().open, false);
    assert.ok(within(vetFold()).getByText('Call a vet immediately.'));
  });

  it('keeps the vet advice when the visits cannot be loaded', async () => {
    isFailing = true;
    await renderPage();
    assert.ok(await screen.findByText('Could not load litter box visits'));
    assert.ok(within(vetFold()).getByText('Call a vet immediately.'));
  });

  it('opens the vet notice when it has been long without a pee', async () => {
    summary = summaryOf({ long_pee_gap: { hours: 75 } });
    await renderPage();
    await screen.findByText('No pee recorded for 3 days');
    assert.equal(vetFold().open, true);
  });

  it('warns of small pees as the card does, and leaves the vet row folded', async () => {
    summary = summaryOf({ ...LEARNING, small_pees: [NOW.toISOString()] });
    await renderPage();
    assert.ok(await screen.findByText(/left little or no pee\.$/));
    assert.ok(screen.getByText(/^Watch Milo in the box/));
    assert.equal(vetFold().open, false);
  });

  it('leaves the vet notice folded for small pees of last week', async () => {
    summary = summaryOf({ small_pees: [subDays(NOW, 5).toISOString()] });
    await renderPage();
    await screen.findByText('No clear change in pees');
    assert.equal(screen.queryByText(/^Watch Milo/), null);
    assert.equal(vetFold().open, false);
  });

  it('says in one row that every box works, each a tap away', async () => {
    await renderPage();
    await screen.findByText('No clear change in pees');
    const fold = foldOf('Litter boxes');
    assert.equal(fold.open, false);
    assert.equal(lineOf(fold), 'Litter boxesWorking');
    assert.ok(within(fold).getByText('Hall box'));
    assert.ok(within(fold).getByText('Attic box'));
  });

  it('counts what is wrong with the boxes, and opens to it', async () => {
    const offline = { ...BOX, working: false };
    const unsteady = { ...BOX, scale_unsteady: true };
    const faulty = { ...BOX, working: false, scale_fault: true };
    const cases = [
      [[BOX, offline], '1 offline'],
      [[BOX, unsteady, faulty], '2 faults'],
      [[offline, faulty], '1 offline, 1 fault'],
    ] as const;
    for (const [boxes, status] of cases) {
      summary = summaryOf({
        boxes: boxes.map((box, index) => ({ ...box, device_id: index })),
      });
      await renderPage();
      await screen.findByText(status);
      const fold = foldOf('Litter boxes');
      assert.equal(lineOf(fold), `Litter boxes${status}`);
      assert.equal(fold.open, true);
      cleanup();
    }
  });

  it('marks the box whose scale is unsteady', async () => {
    summary = summaryOf({ boxes: [{ ...BOX, scale_unsteady: true }] });
    await renderPage();
    assert.ok(await screen.findByText('Scale unsteady'));
    assert.equal(lineOf(foldOf('Litter box')), 'Litter box1 fault');
    assert.equal(screen.queryByText('Working'), null);
  });

  it('keeps a visit without a cat out of the folds', async () => {
    summary = summaryOf({
      unassigned: [
        { event_id: 7, timestamp: NOW.toISOString(), device_name: null },
      ],
    });
    await renderPage();
    const choose = await screen.findByRole('button', { name: 'Choose cat' });
    assert.equal(choose.closest('details'), null);
  });

  it('folds the learning under its title, and keeps today in sight', async () => {
    summary = summaryOf({ ...LEARNING, first_estimate_on: '2027-02-18' });
    await renderPage();
    await screen.findByText("Learning Milo's usual pees");
    const fold = foldOf("Learning Milo's usual pees");
    assert.equal(fold.open, false);
    assert.match(lineOf(fold), /5 of 56 days/);
    assert.ok(within(fold).getByText(/^Once 56 full days are recorded/));
    assert.ok(within(fold).getByText(/^Ready around/));
    const today = screen.getByText('Today so far: no pee recorded');
    assert.equal(fold.contains(today), false);
  });

  it('keeps an incomplete day out of the fold while it is learning', async () => {
    summary = summaryOf({ ...LEARNING, today_incomplete: true });
    await renderPage();
    const title = await screen.findByText('Today is incomplete');
    assert.equal(title.closest('details'), null);
    assert.equal(screen.getAllByText('5 of 56 days').length, 1);
  });

  it('shows a visit that left next to nothing instead of no visit', async () => {
    const { days } = summaryOf();
    summary = summaryOf({
      days: days.map((day, index) =>
        index === 10 ? { ...day, pees: 0 } : day,
      ),
      small_pees: [subDays(NOW, 3).toISOString()],
    });
    await renderPage();
    assert.ok(await screen.findByText('very small pee, not counted'));
    assert.equal(screen.queryByText('none recorded'), null);
    assert.ok(screen.getByRole('img', { name: /very small pees 1/ }));
  });

  const measuredPee = {
    timestamp: subDays(NOW, 2).toISOString(),
    counted: true,
    ml: 30,
  };

  it('says why a pee is missing from the amounts', async () => {
    summary = summaryOf({ pees: [measuredPee, { ...measuredPee, ml: null }] });
    await renderPage();
    assert.ok(await screen.findByText(/^Not shown: pees/));
  });

  it('says nothing of missing amounts when there are none', async () => {
    summary = summaryOf({ pees: [measuredPee] });
    await renderPage();
    await screen.findByText('Urine volume');
    assert.equal(screen.queryByText(/^Not shown: pees/), null);
  });

  it('says what the line at a change of boxes means', async () => {
    summary = summaryOf({
      boxes_changed_on: format(subDays(NOW, 5), 'yyyy-MM-dd'),
    });
    await renderPage();
    assert.ok(
      await screen.findByText(
        /^Dashed line: the boxes changed .*, so visits may be missing/,
      ),
    );
    assert.equal(document.querySelectorAll('.boxes-changed').length, 1);
  });

  it('draws no line for a change of boxes today', async () => {
    summary = summaryOf({ boxes_changed_on: format(NOW, 'yyyy-MM-dd') });
    await renderPage();
    await screen.findByRole('img', { name: /^Today so far/ });
    assert.equal(document.querySelector('.boxes-changed'), null);
    assert.equal(screen.queryByText(/^Dashed line/), null);
  });

  it('gives one piece of advice when it has been long', async () => {
    summary = summaryOf({
      verdict: 'fewer',
      recent_pees: { days: 56, per_day: 0.4 },
      long_pee_gap: { hours: 200 },
    });
    await renderPage();
    assert.ok(await screen.findByText(/find any, call a vet immediately/));
    assert.ok(screen.getByText(/^About 0\.4 pees a day/));
    assert.equal(screen.queryByText(/Worth mentioning/), null);
  });

  it('offers to name the cat of a visit that has none', async () => {
    summary = summaryOf({
      unassigned: [
        {
          event_id: 7,
          timestamp: NOW.toISOString(),
          device_name: 'Attic box',
        },
      ],
    });
    await renderPage();
    assert.ok(await screen.findByText('1 visit has no cat'));
    assert.ok(screen.getByRole('button', { name: 'Choose cat' }));
  });

  it('says so when yesterday has no fountain total', async () => {
    fountain = { has_readings: true, yesterday_ml: null, usual_ml: 78 };
    await renderPage();
    assert.ok(await screen.findByText('No fountain total for yesterday.'));
  });

  it('leaves the fountain out of a house that has none', async () => {
    fountain = { has_readings: false, yesterday_ml: null, usual_ml: null };
    await renderPage();
    await screen.findByText('No clear change in pees');
    assert.equal(screen.queryByText('Fountain, all cats'), null);
  });
});
