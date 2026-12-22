import * as React from 'react';
import type { LitterboxRulesDTO } from 'shared';
import {
  draftFromRules,
  rebaseDraft,
  type LitterboxRulesDraft,
} from './litterboxRulesDraft';

/**
 * The draft of the saved rules. Unlike `useDraftForm`, new saved rules do not
 * replace it: they are merged in by `rebaseDraft`.
 */
export function useLitterboxRulesDraft(saved: LitterboxRulesDTO) {
  const server = React.useMemo(() => draftFromRules(saved), [saved]);
  const serverKey = JSON.stringify(server);
  const [state, setState] = React.useState({
    serverKey,
    base: server,
    draft: server,
  });

  // Rebased during render, so no committed render compares the old draft with
  // the new rules.
  let current = state;
  if (state.serverKey !== serverKey) {
    current = {
      serverKey,
      base: server,
      draft: rebaseDraft(state.base, state.draft, server),
    };
    setState(current);
  }

  const setDraft = React.useCallback(
    (update: (draft: LitterboxRulesDraft) => LitterboxRulesDraft) => {
      setState((prev) => ({ ...prev, draft: update(prev.draft) }));
    },
    [],
  );
  /** Takes the draft as saved, ahead of the server's answer arriving. */
  const commit = React.useCallback(() => {
    setState((prev) => ({ ...prev, base: prev.draft }));
  }, []);

  return {
    draft: current.draft,
    setDraft,
    commit,
    isDirty: JSON.stringify(current.draft) !== JSON.stringify(current.base),
    /** Changes whenever the draft or the saved rules do. */
    revision: JSON.stringify([current.draft, serverKey]),
  };
}
