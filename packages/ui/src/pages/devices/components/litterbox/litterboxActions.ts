import type { ActionControl } from 'shared';

/** Finds an action by the name its firmware gives it, whatever node it is on. */
const named =
  (name: string) =>
  ({ key }: ActionControl): boolean =>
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
