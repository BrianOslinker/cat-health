import type { ActionControl, SettingControl } from 'shared';

/** Finds a control by the name its firmware gives it, whatever node it is on. */
const named =
  (name: string) =>
  ({ key }: { key: string }): boolean =>
    key.endsWith(`:${name}`);

export const RESET_SCOOP = named('button.reset_clean');
export const RESET_DEEP_CLEAN = named('button.reset_deep_clean_timer');
export const CALIBRATE = named('button.calibrate_scale');
export const SET_EMPTY_BOX = named('button.set_empty_box_weight');
export const SET_FULL_LITTER = named('button.set_full_litter_weight');
export const MEASURE_NOISE = named('button.measure_scale_noise');
export const SET_CAT_WEIGHT = named('action.set_cat_weight');

export const isCleanCorrection = (action: ActionControl): boolean =>
  RESET_SCOOP(action) || RESET_DEEP_CLEAN(action);

/** The calibrate button's two steps again, as calls for other programs. */
const CALIBRATION_CALLS = [
  named('action.calibration_tare'),
  named('action.calibration_weight'),
];

const PLACED = [
  isCleanCorrection,
  CALIBRATE,
  SET_EMPTY_BOX,
  SET_FULL_LITTER,
  MEASURE_NOISE,
  SET_CAT_WEIGHT,
  ...CALIBRATION_CALLS,
];

/** Whether no part of the box's pages draws this action yet. */
export const isUnplaced = (action: ActionControl): boolean =>
  !PLACED.some((isPlaced) => isPlaced(action));

export const DEEP_CLEAN_DAYS = named('number.litter_change_interval');
export const FULL_LITTER = named('number.full_litter_weight');
export const EMPTY_BOX = named('number.empty_box_weight');
/** The reading of what the empty box weighed at its last deep clean. */
export const MEASURED_BOX = 'Measured Box Weight';
export const LID = named('number.lid_weight');
export const KNOWN_WEIGHT = named('number.calibration_known_weight');

const PLACED_SETTINGS = [
  DEEP_CLEAN_DAYS,
  FULL_LITTER,
  EMPTY_BOX,
  LID,
  KNOWN_WEIGHT,
];

/** They tune the box's own verdicts, which the app does not use. */
const LEFT_TO_THE_BOX = [
  named('number.classification_threshold'),
  named('number.still_limit'),
];

/** Whether a setting is one the app offers but has no place of its own for. */
export const isUnplacedSetting = (setting: SettingControl): boolean =>
  ![...PLACED_SETTINGS, ...LEFT_TO_THE_BOX].some((is) => is(setting));
