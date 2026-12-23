import type { LitterboxUseEliminationType } from 'shared';

export type LitterboxDotType = Exclude<LitterboxUseEliminationType, 'both'>;

export const DOT_COLORS: Record<LitterboxDotType, string> = {
  urination: 'var(--color-litterbox-urination)',
  defecation: 'var(--color-litterbox-defecation)',
  no_elimination: 'var(--color-text-muted)',
  unknown: 'var(--color-border)',
};
