export interface BatteryReadingTable {
  device_id: number;
  /** When the box checked in, in epoch ms. */
  at: number;
  volts: number;
  /** The fuel gauge's estimate; null when it gave none. */
  percent: number | null;
  /** Seconds the box then left between check-ins. */
  heartbeat_s: number;
  /*
   * Running totals the box keeps. They start again when it loses power or they
   * are cleared by hand, so only the rise between two rows means anything.
   */
  checks: number | null;
  visit_wakes: number | null;
  false_wakes: number | null;
  awake_s: number | null;
  /*
   * Where the scale stood, in grams: at the checks while asleep, when the box
   * last went to sleep, and what it has learned the cold to make of it.
   */
  base_g: number | null;
  warm_g: number | null;
  cold_offset_g: number | null;
  /** The fuel gauge's own % an hour, above zero while charging. */
  rate: number | null;
  /** The chip's own reading in °C, taken as the box wakes. */
  chip_temp_c: number | null;
}
