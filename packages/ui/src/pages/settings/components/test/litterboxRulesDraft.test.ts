import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_LITTERBOX_PET_RULES } from 'shared';

import { petValues, rebaseDraft } from '../litterboxRulesDraft.ts';

describe('rebaseDraft', () => {
  const base = petValues({
    ...DEFAULT_LITTERBOX_PET_RULES,
    rule: 'duration',
    with_time_before: true,
  });
  const draft = {
    values: { ...base, close_call_s: '4', long_before_s: '' },
    unreadable: ['long_before_s' as const],
  };

  it('keeps edits to the time-before fields while they show', () => {
    const next = { ...base, longest_pee_s: '12' };
    assert.deepEqual(rebaseDraft(base, draft, next), {
      values: { ...next, close_call_s: '4', long_before_s: '' },
      unreadable: ['long_before_s'],
    });
  });

  it('drops them where the newer method hides the fields', () => {
    const next = { ...base, rule: 'duration' as const };
    assert.deepEqual(rebaseDraft(base, draft, next), {
      values: next,
      unreadable: [],
    });
  });
});
