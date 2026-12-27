import * as React from 'react';
import {
  rebaseDraft,
  type BoxValues,
  type LitterboxRuleField,
  type PetValues,
  type RulesDraft,
} from './litterboxRulesDraft';

/**
 * The draft of the saved values. Unlike `useDraftForm`, new saved values do not
 * replace it: they are merged in by `rebaseDraft`.
 */
export function useLitterboxRulesDraft<V extends BoxValues | PetValues>(
  server: V,
) {
  const serverKey = JSON.stringify(server);
  const [state, setState] = React.useState(() => {
    const draft: RulesDraft<V> = { values: server, unreadable: [] };
    return { serverKey, base: draft, draft };
  });

  // Rebased during render, so no committed render compares the old draft with
  // the new values.
  let current = state;
  if (state.serverKey !== serverKey) {
    current = {
      serverKey,
      base: { values: server, unreadable: [] },
      draft: rebaseDraft(state.base.values, state.draft, server),
    };
    setState(current);
  }

  const patch = React.useCallback((values: Partial<V>) => {
    setState((prev) => ({
      ...prev,
      draft: { ...prev.draft, values: { ...prev.draft.values, ...values } },
    }));
  }, []);
  const markUnreadable = React.useCallback(
    (field: LitterboxRuleField, badInput: boolean) => {
      setState((prev) => {
        const { unreadable } = prev.draft;
        if (unreadable.includes(field) === badInput) return prev;
        return {
          ...prev,
          draft: {
            ...prev.draft,
            unreadable: badInput
              ? [...unreadable, field]
              : unreadable.filter((other) => other !== field),
          },
        };
      });
    },
    [],
  );
  /** Takes the draft as saved, ahead of the server's answer arriving. */
  const commit = React.useCallback(() => {
    setState((prev) => ({ ...prev, base: prev.draft }));
  }, []);

  return {
    draft: current.draft,
    patch,
    markUnreadable,
    commit,
    isDirty: JSON.stringify(current.draft) !== JSON.stringify(current.base),
    /** Changes whenever the draft or the saved values do. */
    revision: JSON.stringify([current.draft, serverKey]),
  };
}
