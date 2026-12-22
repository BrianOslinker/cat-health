import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { BoxCheckIn } from 'shared';

import {
  contactFrom,
  contactFromVisit,
  nextCheckInMs,
  offlineAtMs,
  type BoxContact,
} from '../boxContact.ts';

const NOON = Date.UTC(2026, 0, 10, 12);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const checkIn = (overrides: Partial<BoxCheckIn> = {}): BoxCheckIn => ({
  kind: 'litterbox',
  at: NOON / 1000,
  heartbeat_s: 3600,
  pending: 0,
  project: 'test-box',
  chip: 9,
  slot: 2_031_616,
  fw: '0a1b2c3d',
  ota_send: null,
  ota_result: null,
  ota_reason: null,
  ...overrides,
});

const earlier: BoxContact = {
  atMs: NOON - HOUR,
  heartbeatS: 3600,
  awake: false,
};

describe('box contact', () => {
  it('expects an hourly box an hour on, and gives it up after 2 h 15', () => {
    const contact = contactFrom(checkIn(), NOON, false, null);

    assert.ok(contact);
    assert.equal(nextCheckInMs(contact), NOON + HOUR);
    assert.equal(offlineAtMs(contact), NOON + 2 * HOUR + 15 * MINUTE);
  });

  it('gives a box that checks in twice a day 24 h 15', () => {
    const contact = contactFrom(
      checkIn({ heartbeat_s: 43_200 }),
      NOON,
      false,
      earlier,
    );

    assert.ok(contact);
    assert.equal(offlineAtMs(contact), NOON + 24 * HOUR + 15 * MINUTE);
  });

  it('dates a check-in by its own time, however late it is delivered', () => {
    const contact = contactFrom(checkIn(), NOON + 5 * HOUR, false, null);

    assert.equal(contact?.atMs, NOON);
  });

  it('keeps the contact it has when an older check-in is replayed', () => {
    const latest = { atMs: NOON + 1000, heartbeatS: 43_200, awake: false };

    assert.deepEqual(contactFrom(checkIn(), NOON, true, latest), latest);
  });

  it('moves no contact back for a live check-in, but takes its interval', () => {
    const latest = { atMs: NOON + 1000, heartbeatS: 43_200, awake: false };

    assert.deepEqual(contactFrom(checkIn(), NOON, false, latest), {
      atMs: NOON + 1000,
      heartbeatS: 3600,
      awake: true,
    });
  });

  it('dates a live check-in without a time by its arrival', () => {
    const contact = contactFrom(checkIn({ at: null }), NOON, false, earlier);

    assert.equal(contact?.atMs, NOON);
  });

  it('learns nothing from a replayed check-in without a time', () => {
    const undated = checkIn({ at: null });

    assert.deepEqual(contactFrom(undated, NOON, true, earlier), earlier);
    assert.equal(contactFrom(undated, NOON, true, null), null);
  });

  it('allows a box clock to run five minutes ahead and no more', () => {
    const ahead = (ms: number) =>
      checkIn({ at: (NOON + ms) / 1000, heartbeat_s: 3600 });

    assert.equal(
      contactFrom(ahead(5 * MINUTE), NOON, false, null)?.atMs,
      NOON + 5 * MINUTE,
    );
    assert.equal(
      contactFrom(ahead(5 * MINUTE + 1000), NOON, false, null)?.atMs,
      NOON,
    );
  });

  it('does not take a replayed check-in from the future as new', () => {
    const future = checkIn({ at: (NOON + HOUR) / 1000 });

    assert.deepEqual(contactFrom(future, NOON, true, earlier), earlier);
  });

  it('takes a box as awake when it checks in live, not when it is replayed', () => {
    assert.equal(contactFrom(checkIn(), NOON, false, earlier)?.awake, true);
    assert.equal(contactFrom(checkIn(), NOON, true, earlier)?.awake, false);
  });
});

describe('box contact from a visit record', () => {
  it('moves the contact to the end of a visit that ended after it', () => {
    assert.deepEqual(contactFromVisit(NOON, NOON + 1000, earlier), {
      ...earlier,
      atMs: NOON,
    });
  });

  it('keeps the contact for a visit that ended before it', () => {
    assert.equal(contactFromVisit(NOON - 2 * HOUR, NOON, earlier), earlier);
  });

  it('keeps the contact for a visit that ends in the future', () => {
    assert.equal(contactFromVisit(NOON + HOUR, NOON, earlier), earlier);
  });
});
