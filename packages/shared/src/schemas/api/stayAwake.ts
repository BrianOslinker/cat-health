import { type Static, Type } from '@fastify/type-provider-typebox';

const Timestamp = Type.String({ format: 'date-time' });

/** A box that sleeps, asked to stay up for a while. */
export const StayAwakeSchema = Type.Object({
  /**
   * `waiting` until the box next wakes, then `awake` until `until`, or until it
   * goes to sleep before that.
   */
  state: Type.Union([
    Type.Literal('off'),
    Type.Literal('waiting'),
    Type.Literal('awake'),
  ]),
  until: Type.Union([Timestamp, Type.Null()]),
  /** When a sleeping box is due, or null while it is up or late. */
  nextCheckIn: Type.Union([Timestamp, Type.Null()]),
  /** Only while the box is up, whatever keeps it up. */
  webPage: Type.Union([Type.String(), Type.Null()]),
});
export type StayAwakeDTO = Static<typeof StayAwakeSchema>;

export const PutStayAwakeBodySchema = Type.Object({ on: Type.Boolean() });
export type PutStayAwakeBodyDTO = Static<typeof PutStayAwakeBodySchema>;
