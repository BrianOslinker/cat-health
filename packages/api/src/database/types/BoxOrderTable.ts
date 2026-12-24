import type { ColumnType } from 'kysely';
import type { BoxOrderState, BoxSettingValues } from 'shared';

/** What a clean order says besides its id; the box checks it before it acts. */
export type BoxCleanPayload =
  | { do: 'scoop'; visits: number; waste_g: number }
  | { do: 'deep_clean'; at: number };

export type BoxOrderKind = 'settings' | 'clean';

type Payload = BoxSettingValues | BoxCleanPayload;

/** The last order of each kind for a sleeping box. */
export interface BoxOrderTable {
  device_id: number;
  kind: BoxOrderKind;
  /** 8 hex characters, new with every change, which the box names in return. */
  order_id: string;
  /** Read as `unknown`: a row is only an order once its schema says so. */
  payload: ColumnType<unknown, Payload, Payload>;
  /** `not_taken` is worked out from the check-ins, never stored. */
  state: Exclude<BoxOrderState, 'not_taken'>;
  asked_at: number;
  answered_at: number | null;
}
