import type { LitterboxUseEliminationType } from 'shared';
import type { LitterMarkKind } from './LitterMark';

export interface VisitMark {
  kind: LitterMarkKind;
  /** A poop that left next to nothing; a pee like that has a mark of its own. */
  isRinged?: boolean;
}

/** The marks one visit is drawn as, in every chart of visits. */
export function visitMarks({
  type,
  straining = false,
}: {
  type: LitterboxUseEliminationType;
  straining?: boolean;
}): VisitMark[] {
  const pee: VisitMark = { kind: straining ? 'small' : 'pee' };
  switch (type) {
    case 'urination':
      return [pee];
    case 'defecation':
      return [{ kind: 'poop', isRinged: straining }];
    case 'both':
      return [pee, { kind: 'poop' }];
    case 'no_elimination':
      return [{ kind: 'nothing' }];
    case 'unknown':
      return [{ kind: 'unknown' }];
  }
}
