import type { BoxCheckIn } from 'shared';

import type {
  MockEntity,
  MockEntityType,
  MockState,
} from '../../../test/helpers/mockEspHomeDevice.ts';
import {
  batteryAt,
  chipTemperatureAt,
  WAKE_TOTALS,
  wakeTotalsAt,
} from './household.ts';
import type { Scene } from './scenes.ts';

type Reading = [
  type: MockEntityType,
  name: string,
  state: MockState | undefined,
  fields?: MockEntity['fields'],
];

const sensor = (unit: string, decimals = 0): MockEntity['fields'] => ({
  unitOfMeasurement: unit,
  accuracyDecimals: decimals,
});

const setting = (
  unit: string,
  [minValue, maxValue, step]: [number, number, number],
): MockEntity['fields'] => ({
  unitOfMeasurement: unit,
  minValue,
  maxValue,
  step,
  /* `config`, as the firmware files them. */
  entityCategory: 1,
});

/** What the mains box says of itself, under the names its firmware uses. */
function mainsReadings(now: Date, { catsAreIll }: Scene): Reading[] {
  /* As its visits since the morning's scoop add up to. */
  const waste = catsAreIll ? 95 : 35;
  const epoch = (days: number) => now.getTime() / 1000 + days * 86_400;
  return [
    ['sensor', 'Waste Weight', waste, sensor('g')],
    ['sensor', 'Unfiltered Weight', 4, sensor('g')],
    ['sensor', 'Litter Remaining', 3.1, sensor('kg', 2)],
    ['sensor', 'Litter Level', 78, sensor('%')],
    ['number', 'Full Litter Weight', 4, setting('kg', [0, 20, 0.1])],
    ['number', 'Empty Box Weight', 3290, setting('g', [0, 10_000, 1])],
    ['number', 'Lid Weight', 480, setting('g', [0, 2000, 1])],
    [
      'number',
      'Calibration Known Weight',
      5000,
      setting('g', [1000, 40_000, 1]),
    ],
    ['sensor', 'Visits since clean', catsAreIll ? 4 : 1],
    ['sensor', 'Deep Clean Timer', 9, sensor('d', 1)],
    ['number', 'Litter Change Interval', 28, setting('d', [7, 30, 1])],
    [
      'sensor',
      'Calibration Last Performed',
      Math.round(epoch(-41)),
      { deviceClass: 'timestamp' },
    ],
    ['sensor', 'Measured Box Weight', 3.29, sensor('kg', 2)],
    ['sensor', 'Zero Drift', 6, sensor('g')],
    ['sensor', 'Scale Noise', 0.8, sensor('g', 1)],
    ['sensor', 'Biscuit Weight', catsAreIll ? 6.0 : 6.3, sensor('kg', 2)],
    ['sensor', 'Biscuit Daily Visits', catsAreIll ? 5 : 2],
    ['sensor', 'Biscuit Daily Pee', catsAreIll ? 5 : 1],
    ['sensor', 'Biscuit Daily Poops', catsAreIll ? 0 : 1],
    ['sensor', 'Pepper Weight', catsAreIll ? 4.3 : 4.55, sensor('kg', 2)],
    ['sensor', 'Pepper Daily Visits', 2],
    ['sensor', 'Pepper Daily Pee', 1],
    ['sensor', 'Pepper Daily Poops', 1],
    ['sensor', 'Event Duration', 104, sensor('s')],
    ['sensor', 'Elimination Std Dev', 2.6, sensor('g', 1)],
    ['sensor', 'Tared Weight', waste, sensor('g')],
    [
      'sensor',
      'WiFi Signal',
      -58,
      { ...sensor('dBm'), deviceClass: 'signal_strength' },
    ],
    ['text_sensor', 'Elimination Type', 'urination'],
    ['text_sensor', 'State Machine', 'empty'],
    ['text_sensor', 'Box State', 'normal'],
    ['binary_sensor', 'Scale Problem', false, { deviceClass: 'problem' }],
    ['binary_sensor', 'Occupancy', false, { deviceClass: 'occupancy' }],
    ['binary_sensor', 'Activity', false],
    ['button', 'Reset Clean', undefined],
    ['button', 'Reset Deep Clean Timer', undefined],
    ['button', 'Calibrate Scale', undefined],
    ['button', 'Set Empty Box Weight', undefined],
    ['button', 'Set Full Litter Weight', undefined],
    ['button', 'Measure Scale Noise', undefined],
  ];
}

/** What the fountain says of itself. */
function fountainReadings(): Reading[] {
  return [
    ['sensor', 'Water Level', 64, sensor('%')],
    ['sensor', 'Unfiltered Weight', 1830, sensor('g')],
    ['binary_sensor', 'Activity', false],
    ['sensor', 'Last Drink Amount', 18, sensor('g')],
    ['sensor', 'Last Drink Duration', 96, sensor('s')],
    ['sensor', 'Water Days Remaining', 2, sensor('d', 1)],
    ['sensor', 'Water Change Interval', 5, sensor('d')],
    ['sensor', 'Filter Days Remaining', 17, sensor('d', 1)],
    ['sensor', 'Filter Change Interval', 30, sensor('d')],
    ['binary_sensor', 'Pump Fault', false, { deviceClass: 'problem' }],
  ];
}

function asDevice(readings: Reading[]) {
  const entities = readings.map(([type, name, , fields], index) => ({
    type,
    name,
    key: index + 1,
    ...(fields ? { fields } : {}),
  }));
  const states = new Map(
    readings.flatMap(([, , state], index) =>
      state === undefined ? [] : [[index + 1, state] as const],
    ),
  );
  return { entities, states };
}

export const mainsBox = (now: Date, scene: Scene) =>
  asDevice(mainsReadings(now, scene));
export const fountain = () => asDevice(fountainReadings());

export const BATTERY_NODE = 'litterbox2';

/** The battery box's last check-in, some minutes before `now`. */
export function batteryCheckIn(now: Date, { catsAreIll }: Scene): BoxCheckIn {
  const { percent, volts } = batteryAt(0);
  const nowS = Math.floor(now.getTime() / 1000);
  return {
    kind: 'litterbox',
    at: nowS - 11 * 60,
    heartbeat_s: 3600,
    pending: 0,
    project: 'litterbox-2',
    chip: 9,
    slot: 2_031_616,
    fw: '7be20312',
    ota_send: null,
    ota_result: null,
    ota_reason: null,
    battery_v: Math.round(volts * 1000) / 1000,
    battery_pct: percent,
    battery_rate: 0,
    ...wakeTotalsAt(WAKE_TOTALS.hours),
    timeouts: 0,
    missing_cells_mask: 0,
    mode: 'heartbeat',
    rssi: -64,
    waste_g: catsAreIll ? 10 : 73,
    litter_kg: 3.4,
    litter_full_kg: 4,
    visits_since_clean: catsAreIll ? 1 : 2,
    deep_clean_due: nowS + 16 * 86_400,
    deep_clean_days: 28,
    cat1: 'Biscuit',
    cat1_kg: catsAreIll ? 6.02 : 6.3,
    cat2: 'Pepper',
    cat2_kg: catsAreIll ? 4.31 : 4.55,
    scale_kg: 5.19,
    box_g: 1700,
    lid_g: 460,
    measured_box_g: 1703,
    wobble_g: 1.1,
    litter_added_g: 620,
    base_unstable: false,
    auto_box_weight: true,
    auto_full_litter: false,
    chip_temp_c: chipTemperatureAt(now),
    set_id: null,
    set_result: null,
    clean_id: null,
    clean_result: null,
  };
}
