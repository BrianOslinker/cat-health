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
}
