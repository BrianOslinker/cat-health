import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { firmwareImage } from '../../../../test/helpers/firmwareImage.ts';
import { readFirmwareImage } from '../readFirmwareImage.ts';

describe('readFirmwareImage', () => {
  it('reads the header of an ESP-IDF application', () => {
    assert.deepEqual(readFirmwareImage(firmwareImage()), {
      chip: 9,
      project: 'litterbox-2',
      build: '7be20312',
      version: '2026.12.1',
      builtAt: '2026-12-22T14:24:05',
      takesUpdates: true,
    });
  });

  it('tells an image that cannot collect updates', () => {
    const image = firmwareImage({ updates: false });
    assert.equal(readFirmwareImage(image)?.takesUpdates, false);
  });

  it('reads a day the compiler padded with a space', () => {
    const image = firmwareImage({ date: 'Jan  2 2027' });
    assert.equal(readFirmwareImage(image)?.builtAt, '2027-01-02T14:24:05');
  });

  it('reads a reproducible build, which leaves out when it was built', () => {
    const image = readFirmwareImage(firmwareImage({ date: '', time: '' }));
    assert.equal(image?.builtAt, null);
    assert.equal(image?.build, '7be20312');
  });

  it('refuses a file that does not start like an ESP image', () => {
    const image = firmwareImage();
    image[0] = 0x7f;
    assert.equal(readFirmwareImage(image), null);
  });

  it('refuses an image without the application magic', () => {
    const image = firmwareImage();
    image.writeUInt32LE(0, 0x20);
    assert.equal(readFirmwareImage(image), null);
  });

  it('refuses a file that ends inside the header', () => {
    assert.equal(readFirmwareImage(firmwareImage().subarray(0, 0xcf)), null);
  });

  for (const [what, fields] of [
    ['no project name', { project: '' }],
    ['a control character in the project name', { project: 'box\n2' }],
    ['a byte outside ASCII in the version', { version: '1.0é' }],
    ['a date that is not one', { date: 'Feb 30 2026' }],
    ['a month that is not one', { date: 'Foo 22 2026' }],
    ['a time that is not one', { time: '24:00:00' }],
    ['a date without a time', { time: '' }],
    ['a time without a date', { date: '' }],
  ] as const) {
    it(`refuses ${what}`, () => {
      assert.equal(readFirmwareImage(firmwareImage(fields)), null);
    });
  }
});
