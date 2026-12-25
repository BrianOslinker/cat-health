import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { changeScene, openScene } from '../scene.ts';

let address: URL;
let reloads: number;

const open = (path: string) => {
  address = new URL(path, 'https://demo.example/');
};

describe('the demo scene', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    reloads = 0;
    Object.assign(globalThis, {
      window: {
        get location() {
          return { href: address.href, reload: () => (reloads += 1) };
        },
        history: {
          state: null,
          replaceState: (_: unknown, __: string, url: URL) => (address = url),
        },
      },
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => kept.set(key, value),
      },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'sessionStorage');
  });

  it('starts with the health changes', () => {
    open('/devices');
    assert.equal(openScene(), 'health');
  });

  it('opens the one a link names, and keeps it on other pages', () => {
    open('/devices/4?tab=settings&scene=scale');
    assert.equal(openScene(), 'scale');
    assert.equal(address.href, 'https://demo.example/devices/4?tab=settings');
    open('/health');
    assert.equal(openScene(), 'scale');
  });

  it('passes over a name it does not know', () => {
    open('/?scene=toString');
    assert.equal(openScene(), 'health');
  });

  it('starts again on the same page, without the old scene’s event', () => {
    open('/devices/1?tab=annotate&event=12');
    changeScene('well');
    assert.equal(reloads, 1);
    assert.equal(address.href, 'https://demo.example/devices/1?tab=annotate');
    assert.equal(openScene(), 'well');
  });
});
