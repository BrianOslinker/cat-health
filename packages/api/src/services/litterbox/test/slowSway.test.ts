import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { slowSway } from '../slowSway.ts';

const HZ = 10;

/** A squat of 5.5 kg with a slow and a fast wave of the given sizes. */
const squat = (seconds: number, slowG: number, fastG: number, hz = HZ) =>
  Array.from({ length: Math.round(seconds * hz) }, (_, i) => {
    const t = i / hz;
    return (
      5500 +
      slowG * Math.sin(2 * Math.PI * 0.25 * t) +
      fastG * Math.sin(2 * Math.PI * 2 * t)
    );
  });

const swayOf = (weightsG: number[], hz = HZ) =>
  slowSway(weightsG, { start: 0, end: weightsG.length }, hz);

describe('slowSway', () => {
  it('grows with slow movement and shrinks with fast movement', () => {
    const even = swayOf(squat(12, 5, 5))!;
    assert.ok(swayOf(squat(12, 15, 5))! > 2 * even);
    assert.ok(swayOf(squat(12, 5, 15))! < even / 2);
  });

  it('does not depend on how heavy the cat is or how big its wobble', () => {
    const even = swayOf(squat(12, 5, 5))!;
    const heavier = squat(12, 5, 5).map((g) => 1500 + g);
    assert.ok(Math.abs(swayOf(squat(12, 10, 10))! / even - 1) < 1e-6);
    assert.ok(Math.abs(swayOf(heavier)! / even - 1) < 1e-6);
  });

  it('reads the same at a slightly different sample rate', () => {
    const ratio =
      swayOf(squat(12, 5, 5, 9.96), 9.96)! / swayOf(squat(12, 5, 5))!;
    assert.ok(Math.abs(ratio - 1) < 0.1, `${ratio}`);
  });

  it('needs 6 s between the edges', () => {
    assert.equal(swayOf(squat(6.5, 5, 5)), null);
    assert.notEqual(swayOf(squat(6.6, 5, 5)), null);
  });

  it('cannot tell from samples too far apart, or a dead level', () => {
    assert.equal(swayOf(squat(12, 5, 5, 7), 7), null);
    assert.equal(swayOf(Array.from({ length: 120 }, () => 0)), null);
  });
});
