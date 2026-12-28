import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DEFAULT_LITTERBOX_BOX_RULES,
  DEFAULT_LITTERBOX_PET_RULES,
  LitterboxBoxRulesSchema,
  LitterboxPetRulesEntrySchema,
  litterboxRulesProblem,
} from '../../src/schemas/api/litterboxRules.ts';
import { parseWithSchema } from '../../src/schemas/runtimeSchema.ts';

const rules = (
  box: Partial<typeof DEFAULT_LITTERBOX_BOX_RULES> = {},
  pet: Partial<typeof DEFAULT_LITTERBOX_PET_RULES> = {},
) => ({
  box: { ...DEFAULT_LITTERBOX_BOX_RULES, ...box },
  pets: [{ pet_id: 1, ...DEFAULT_LITTERBOX_PET_RULES, ...pet }],
});

describe('litterboxRulesProblem', () => {
  it('accepts the defaults', () => {
    assert.equal(litterboxRulesProblem(rules()), null);
  });

  it('accepts the household rules', () => {
    assert.equal(
      litterboxRulesProblem(
        rules(
          {
            merge_gap_s: 3,
            min_still_s: 7,
            min_still_with_waste_s: 5,
            max_movement_g: 20,
            cat_weight_method: 'average',
          },
          {
            rule: 'duration',
            longest_pee_s: 10,
            min_still_s: 5,
            min_still_with_waste_s: 3,
          },
        ),
      ),
      null,
    );
  });

  it('refuses a box minimum with waste above the plain minimum', () => {
    assert.deepEqual(
      litterboxRulesProblem(
        rules({ min_still_s: 7, min_still_with_waste_s: 8 }),
      ),
      { field: 'min_still_with_waste_s', pet_id: null },
    );
  });

  it("compares a cat's own minimum with the box value it inherits", () => {
    assert.deepEqual(litterboxRulesProblem(rules({}, { min_still_s: 5 })), {
      field: 'min_still_with_waste_s',
      pet_id: 1,
    });
  });

  it('refuses a longest pee below the minimum with waste', () => {
    assert.deepEqual(
      litterboxRulesProblem(rules({}, { rule: 'duration', longest_pee_s: 6 })),
      { field: 'longest_pee_s', pet_id: 1 },
    );
  });

  it('ignores longest pee on the wobble rule', () => {
    assert.equal(litterboxRulesProblem(rules({}, { longest_pee_s: 6 })), null);
  });

  it('wants a close call smaller than the longest pee, where it counts', () => {
    const pet = { rule: 'duration' as const, close_call_s: 10 };
    assert.deepEqual(
      litterboxRulesProblem(rules({}, { ...pet, with_time_before: true })),
      { field: 'close_call_s', pet_id: 1 },
    );
    assert.equal(litterboxRulesProblem(rules({}, pet)), null);
    assert.equal(
      litterboxRulesProblem(
        rules({}, { ...pet, close_call_s: 9.9, with_time_before: true }),
      ),
      null,
    );
  });

  it("checks a cat's longest pee against its own minimum with waste", () => {
    assert.equal(
      litterboxRulesProblem(
        rules(
          {},
          {
            rule: 'duration',
            longest_pee_s: 5,
            min_still_s: 5,
            min_still_with_waste_s: 5,
          },
        ),
      ),
      null,
    );
  });

  it('reports the box before any pet', () => {
    const broken = rules(
      { min_still_s: 4, min_still_with_waste_s: 8 },
      { rule: 'duration', longest_pee_s: 1 },
    );
    assert.deepEqual(litterboxRulesProblem(broken), {
      field: 'min_still_with_waste_s',
      pet_id: null,
    });
  });

  it('reports the first broken pet in array order', () => {
    const broken = {
      box: DEFAULT_LITTERBOX_BOX_RULES,
      pets: [
        { pet_id: 2, ...DEFAULT_LITTERBOX_PET_RULES, min_still_s: 5 },
        { pet_id: 3, ...DEFAULT_LITTERBOX_PET_RULES, min_still_s: 4 },
      ],
    };
    assert.deepEqual(litterboxRulesProblem(broken), {
      field: 'min_still_with_waste_s',
      pet_id: 2,
    });
  });
});

describe('litterbox rule limits', () => {
  it('refuses a box value just outside each range', () => {
    const valid = DEFAULT_LITTERBOX_BOX_RULES;
    const outside: Partial<Record<keyof typeof valid, unknown>>[] = [
      { wobble_threshold_g: 0.49 },
      { wobble_threshold_g: 100.01 },
      { merge_gap_s: -0.01 },
      { merge_gap_s: 10.01 },
      { min_still_s: 0.99 },
      { min_still_s: 60.01 },
      { min_still_with_waste_s: 0.99 },
      { min_still_with_waste_s: 60.01 },
      { max_movement_g: 0.49 },
      { max_movement_g: 100.01 },
    ];
    for (const change of outside) {
      assert.equal(
        parseWithSchema(LitterboxBoxRulesSchema, { ...valid, ...change }),
        undefined,
        JSON.stringify(change),
      );
    }
  });

  it('accepts a box value on each range edge', () => {
    const edges = [
      { wobble_threshold_g: 0.5, merge_gap_s: 0, min_still_s: 1 },
      {
        wobble_threshold_g: 100,
        merge_gap_s: 10,
        min_still_s: 60,
        min_still_with_waste_s: 60,
        max_movement_g: 100,
      },
    ];
    for (const change of edges) {
      assert.ok(
        parseWithSchema(LitterboxBoxRulesSchema, {
          ...DEFAULT_LITTERBOX_BOX_RULES,
          ...change,
        }),
      );
    }
  });

  it('refuses a cat value just outside its range', () => {
    const valid = { pet_id: 1, ...DEFAULT_LITTERBOX_PET_RULES };
    for (const change of [
      { longest_pee_s: 0.99 },
      { longest_pee_s: 60.01 },
      { min_still_s: 0.99 },
      { min_still_s: 60.01 },
      { min_still_with_waste_s: 0.99 },
      { min_still_with_waste_s: 60.01 },
      { close_call_s: 0.4 },
      { close_call_s: 30.1 },
      { long_before_s: 0.9 },
      { long_before_s: 600.1 },
    ]) {
      assert.equal(
        parseWithSchema(LitterboxPetRulesEntrySchema, { ...valid, ...change }),
        undefined,
        JSON.stringify(change),
      );
    }
  });
});
