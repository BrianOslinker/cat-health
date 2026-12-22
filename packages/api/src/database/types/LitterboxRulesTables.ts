import type { ColumnType } from 'kysely';
import type { LitterboxBoxRules, LitterboxPetRules } from 'shared';

/** Read as `unknown`: a row is only rules once its schema says so. */
type RulesColumn<T> = ColumnType<unknown, T, T>;

export interface LitterboxBoxRulesTable {
  device_id: number;
  rules: RulesColumn<LitterboxBoxRules>;
}

export interface LitterboxPetRulesTable {
  pet_id: number;
  rules: RulesColumn<LitterboxPetRules>;
}
