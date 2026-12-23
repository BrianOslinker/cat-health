import { DEVICE_SIGNAL_KEYS, type DeviceSignal, type EntityDTO } from 'shared';
import type { TranslationKey } from '@/lib/translationKey';
import { ELIMINATION_LABEL_KEYS } from './eventLabels.ts';

export type LitterboxGroupId =
  | 'scale'
  | 'cats'
  | 'last_visit'
  | 'box'
  | 'sensors';

export interface LitterboxEntityGroup {
  id: LitterboxGroupId;
  entities: EntityDTO[];
}

/** The box's readings by the names its firmware gives them, in reading order. */
const GROUP_NAMES: Record<
  Exclude<LitterboxGroupId, 'cats'>,
  readonly string[]
> = {
  scale: [
    'Scale Problem',
    'Box State',
    'Zero Drift',
    'Calibration Last Performed',
    'Measured Box Weight',
    'Scale Noise',
    'Scale Noise Test',
  ],
  last_visit: [
    'Elimination Type',
    'Event Duration',
    'Elimination Std Dev',
    'Still Stretch',
  ],
  box: [
    'State Machine',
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
  sensors: [
    'Calibration Step',
    'Minimum Still Limit',
    'Tared Weight',
    'Raw Weight',
    'Unfiltered Weight',
    'Analog sensor value',
  ],
};

/** Each cat has these readings, named after her, and what each is called here. */
const CAT_READINGS: ReadonlyMap<string, TranslationKey> = new Map([
  ['Weight', 'devices.litterbox_page.cat_weight'],
  ['Daily Visits', 'devices.litterbox_page.cat_visits'],
  ['Daily Pee', 'devices.litterbox_page.cat_pees'],
  ['Daily Poops', 'devices.litterbox_page.cat_poops'],
]);

/** Plain names for readings whose own name is the firmware's. */
const LABELS: ReadonlyMap<string, TranslationKey> = new Map([
  ['State Machine', 'devices.litterbox_page.label_now'],
  ['Box State', 'devices.litterbox_page.label_box'],
  ['Waste Weight', 'devices.litterbox_page.label_waste'],
  ['Litter Remaining', 'devices.litterbox_page.label_litter'],
  ['Litter Level', 'devices.litterbox_page.label_litter_level'],
  ['Litter Added', 'devices.litterbox_page.label_litter_added'],
  ['Deep Clean Timer', 'devices.litterbox_page.label_deep_clean_in'],
  ['Deep Clean Due', 'devices.litterbox_page.label_deep_clean'],
  ['Occupancy', 'devices.litterbox_page.label_occupancy'],
  ['Cat Event', 'devices.litterbox_page.label_cat_event'],
  ['Elimination Type', 'devices.litterbox_page.label_result'],
  ['Event Duration', 'devices.litterbox_page.label_duration'],
  ['Elimination Std Dev', 'devices.litterbox_page.label_wobble'],
  ['Scale Problem', 'devices.litterbox_page.label_scale_problem'],
  ['Zero Drift', 'devices.litterbox_page.label_zero_drift'],
  ['Calibration Last Performed', 'devices.litterbox_page.label_calibrated'],
  ['Measured Box Weight', 'devices.litterbox_page.label_box_weight'],
  ['Analog sensor value', 'devices.litterbox_page.label_raw_sensor'],
]);

/** Readings that repeat what a signal already says. */
const SIGNAL_OF: ReadonlyMap<string, string> = new Map([
  ['Waste Weight', DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP],
  ['Visits since clean', DEVICE_SIGNAL_KEYS.VISITS_SINCE_CLEAN],
  ['Litter Remaining', DEVICE_SIGNAL_KEYS.LITTER_REMAINING],
  ['Litter Level', DEVICE_SIGNAL_KEYS.LITTER_REMAINING],
  ['Deep Clean Timer', DEVICE_SIGNAL_KEYS.DEEP_CLEAN],
  ['Deep Clean Due', DEVICE_SIGNAL_KEYS.DEEP_CLEAN],
  ['WiFi Signal', DEVICE_SIGNAL_KEYS.SIGNAL_STRENGTH],
]);

/** The readings no signal of the box already says. */
export function beyondSignals(
  entities: readonly EntityDTO[],
  signals: readonly DeviceSignal[],
): EntityDTO[] {
  const said = new Set<string>(signals.map(({ key }) => key));
  return entities.filter(({ name }) => !said.has(SIGNAL_OF.get(name) ?? ''));
}

/** The cats a box knows, by the visit count it keeps for each. */
export const catsIn = (entities: readonly EntityDTO[]): string[] =>
  entities.flatMap(({ name }) =>
    name.endsWith(' Daily Visits') ? name.replace(/ Daily Visits$/, '') : [],
  );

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
  if (typeof value === 'boolean') {
    return value ? 'devices.signals.flag.on' : 'devices.signals.flag.off';
  }
  if (typeof value !== 'string') return null;
  return WORDS.get(entity.name)?.get(value) ?? null;
}

/** A plain name for a reading, or null when its own will do. */
export function litterboxLabel(
  entity: EntityDTO,
  entities: readonly EntityDTO[],
): { key: TranslationKey; cat?: string } | null {
  const own = LABELS.get(entity.name);
  if (own) return { key: own };
  const cat = catsIn(entities).find((name) =>
    entity.name.startsWith(`${name} `),
  );
  const key = cat && CAT_READINGS.get(entity.name.slice(cat.length + 1));
  return key ? { key, cat } : null;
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
  const groups: LitterboxEntityGroup[] = [
    { id: 'scale', entities: named(GROUP_NAMES.scale) },
    {
      id: 'cats',
      entities: named(
        catsIn(entities).flatMap((cat) =>
          [...CAT_READINGS.keys()].map((reading) => `${cat} ${reading}`),
        ),
      ),
    },
    { id: 'last_visit', entities: named(GROUP_NAMES.last_visit) },
    { id: 'box', entities: named(GROUP_NAMES.box) },
    { id: 'sensors', entities: named(GROUP_NAMES.sensors) },
  ];
  const grouped = new Set(groups.flatMap((group) => group.entities));
  return {
    groups: groups.filter((group) => group.entities.length > 0),
    rest: entities.filter((entity) => !grouped.has(entity)),
  };
}
