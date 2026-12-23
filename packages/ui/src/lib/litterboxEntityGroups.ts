import type { EntityDTO } from 'shared';
import type { TranslationKey } from '@/lib/translationKey';
import { ELIMINATION_LABEL_KEYS } from './eventLabels.ts';

export type LitterboxGroupId = 'box' | 'cats' | 'last_visit' | 'scale';

export interface LitterboxEntityGroup {
  id: LitterboxGroupId;
  entities: EntityDTO[];
}

/** The box's readings by the names its firmware gives them, in reading order. */
const GROUP_NAMES: Record<
  Exclude<LitterboxGroupId, 'cats'>,
  readonly string[]
> = {
  box: [
    'State Machine',
    'Box State',
    'Waste Weight',
    'Visits since clean',
    'Litter Remaining',
    'Litter Level',
    'Litter Added',
    'Deep Clean Timer',
    'Deep Clean Due',
    'Occupancy',
    'Vibration',
    'Activity',
    'Cat Event',
  ],
  last_visit: [
    'Elimination Type',
    'Event Duration',
    'Elimination Std Dev',
    'Still Stretch',
  ],
  scale: [
    'Zero Drift',
    'Scale Noise',
    'Minimum Still Limit',
    'Scale Noise Test',
    'Calibration Last Performed',
    'Calibration Step',
    'Measured Box Weight',
    'Tared Weight',
    'Raw Weight',
    'Unfiltered Weight',
    'Analog sensor value',
  ],
};

/** Each cat has these readings, named after her. */
const CAT_READINGS = [
  'Weight',
  'Daily Visits',
  'Daily Pee',
  'Daily Poops',
] as const;

const ELIMINATION_WORDS: ReadonlyMap<string, TranslationKey> = new Map(
  Object.entries(ELIMINATION_LABEL_KEYS),
);

/** What a reading's raw words mean, by the reading's name. */
const WORDS: ReadonlyMap<string, ReadonlyMap<string, TranslationKey>> = new Map(
  [
    ['Elimination Type', ELIMINATION_WORDS],
    [
      'State Machine',
      new Map<string, TranslationKey>([
        ['empty', 'devices.litterbox_page.no_cat'],
        ['entering', 'devices.litterbox_page.cat_entering'],
        ['occupied', 'devices.litterbox_page.cat_inside'],
        ['eliminating', 'devices.litterbox_page.cat_going'],
        ['gap', 'devices.litterbox_page.cat_inside'],
      ]),
    ],
    [
      'Box State',
      new Map<string, TranslationKey>([
        ['normal', 'devices.litterbox_page.box_in_place'],
        ['lifted', 'devices.litterbox_page.box_lifted'],
        ['off', 'devices.litterbox_page.box_off'],
        ['empty', 'devices.litterbox_page.box_no_litter'],
      ]),
    ],
  ],
);

/** Plain words for a reading's raw value, or null when it has none. */
export function litterboxWord(
  entity: EntityDTO,
  value: unknown,
): TranslationKey | null {
  if (typeof value !== 'string') return null;
  return WORDS.get(entity.name)?.get(value) ?? null;
}

/**
 * A litter box's readings by what they are about. Whatever has no group is in
 * `rest`, so a reading new to the firmware still shows.
 */
export function groupLitterboxEntities(entities: readonly EntityDTO[]): {
  groups: LitterboxEntityGroup[];
  rest: EntityDTO[];
} {
  const named = (names: readonly string[]) =>
    names.flatMap((name) => entities.filter((entity) => entity.name === name));
  const cats = entities.flatMap(({ name }) =>
    name.endsWith(' Daily Visits') ? name.replace(/ Daily Visits$/, '') : [],
  );
  const groups: LitterboxEntityGroup[] = [
    { id: 'box', entities: named(GROUP_NAMES.box) },
    {
      id: 'cats',
      entities: named(
        cats.flatMap((cat) =>
          CAT_READINGS.map((reading) => `${cat} ${reading}`),
        ),
      ),
    },
    { id: 'last_visit', entities: named(GROUP_NAMES.last_visit) },
    { id: 'scale', entities: named(GROUP_NAMES.scale) },
  ];
  const grouped = new Set(groups.flatMap((group) => group.entities));
  return {
    groups: groups.filter((group) => group.entities.length > 0),
    rest: entities.filter((entity) => !grouped.has(entity)),
  };
}
