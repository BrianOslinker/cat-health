import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { UseMutationResult } from '@tanstack/react-query';
import { LITTERBOX_WASTE_LEFT_G, type LitterboxRulesPreviewDTO } from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { ControlTile } from '@/components/devices/controls/ControlTile';
import { Button } from '@/components/ui/Button';
import { DiscardUnsavedDialog } from '@/components/ui/DiscardUnsavedDialog';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { Switch } from '@/components/ui/Switch';
import { FormError, FormShell, FormTile } from '@/components/ui/form';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useUnsavedBlocker } from '@/hooks/form';
import { causeLabelKey } from '@/lib/eventAttribution';
import { ELIMINATION_LABEL_KEYS } from '@/lib/eventLabels';
import { LitterboxRulesPreview } from './LitterboxRulesPreview';
import {
  LITTERBOX_FIELD_LIMITS,
  type BoxValues,
  type LitterboxRuleField,
  type PetValues,
  type ReadRules,
} from './litterboxRulesDraft';
import type { useLitterboxRulesDraft } from './useLitterboxRulesDraft';
import './LitterboxRulesForm.css';

const PREVIEW_ROWS = 50;

const FIELD_LABEL_KEYS = {
  wobble_threshold_g: 'litterbox_rules.wobble_threshold_label',
  merge_gap_s: 'litterbox_rules.merge_gap_label',
  min_still_s: 'litterbox_rules.min_still_label',
  min_still_with_waste_s: 'litterbox_rules.min_still_with_waste_label',
  max_movement_g: 'litterbox_rules.max_movement_label',
  longest_pee_s: 'litterbox_rules.longest_pee_label',
  close_call_s: 'litterbox_rules.close_call_label',
  long_before_s: 'litterbox_rules.long_before_label',
} as const satisfies Record<LitterboxRuleField, string>;

/** Draws one of the form's number fields. */
export type NumberFieldRenderer = (
  field: LitterboxRuleField,
  unit: 'g' | 's',
  extra?: { placeholder?: string; help?: string },
) => React.ReactNode;

interface LitterboxRulesFormProps<V extends BoxValues | PetValues, R> {
  form: ReturnType<typeof useLitterboxRulesDraft<V>>;
  /** What the draft came to. */
  read: ReadRules<R>;
  save: UseMutationResult<unknown, Error, R>;
  preview: UseMutationResult<LitterboxRulesPreviewDTO, Error, R>;
  rescore: UseMutationResult<unknown, Error, void>;
  rescoreLabel: string;
  pets: readonly { id: number; name: string }[];
  /** Leaves the page: Cancel, and a save that went through. */
  onLeave: () => void;
  children: (parts: {
    number: NumberFieldRenderer;
    isSaving: boolean;
  }) => React.ReactNode;
}

/** What the box's and a pet's visit rules share: preview, save and re-score. */
export function LitterboxRulesForm<V extends BoxValues | PetValues, R>({
  form,
  read,
  save,
  preview,
  rescore,
  rescoreLabel,
  pets,
  onLeave,
  children,
}: LitterboxRulesFormProps<V, R>) {
  const { t } = useTranslation();
  const { formatDateTime, formatNumber } = useFormatters();
  const { draft, patch, markUnreadable, commit, isDirty, revision } = form;
  const { rules, errors } = read;
  const [alsoRescore, setAlsoRescore] = React.useState(false);
  const isMounted = React.useRef(true);
  React.useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);
  const rescoreId = `${React.useId()}-rescore`;

  const { blockerOpen, onConfirmLeave, onCancelLeave, markSaved } =
    useUnsavedBlocker(isDirty);
  const isSaving = save.isPending || rescore.isPending;

  /* A preview, answered or still on its way, is of the values it was sent. */
  const resetPreview = preview.reset;
  React.useEffect(() => resetPreview(), [revision, resetPreview]);

  const petName = (petId: number | null) =>
    pets.find((pet) => pet.id === petId)?.name ?? t(causeLabelKey('unknown'));

  const fieldLabel = (field: LitterboxRuleField) =>
    t(FIELD_LABEL_KEYS[field], { grams: formatNumber(LITTERBOX_WASTE_LEFT_G) });

  const fieldHelp = (field: LitterboxRuleField) => {
    if (field === 'min_still_s') return t('litterbox_rules.min_still_help');
    if (field === 'min_still_with_waste_s') {
      return t('litterbox_rules.min_still_with_waste_help');
    }
    return undefined;
  };

  const errorText = (field: LitterboxRuleField) => {
    const error = errors.get(field);
    if (!error) return undefined;
    if (error.kind === 'range') {
      return t('litterbox_rules.error_range', {
        minimum: formatNumber(error.minimum),
        maximum: formatNumber(error.maximum),
      });
    }
    if (error.kind === 'clashes_with_pet') {
      return t('litterbox_rules.error_clashes_with_pet', {
        name: petName(error.pet_id),
      });
    }
    if (error.kind === 'inherited_too_long') {
      return t('litterbox_rules.error_inherited_too_long', {
        maximum: formatNumber(error.maximum),
      });
    }
    return t(`litterbox_rules.error_${error.kind}`);
  };

  const texts: Partial<Record<LitterboxRuleField, string>> = draft.values;
  const number: NumberFieldRenderer = (field, unit, extra) => (
    <ControlTile
      label={fieldLabel(field)}
      type={{
        kind: 'number',
        unit,
        min: LITTERBOX_FIELD_LIMITS[field].minimum,
        max: LITTERBOX_FIELD_LIMITS[field].maximum,
      }}
      value={texts[field] ?? ''}
      placeholder={extra?.placeholder}
      help={extra?.help ?? fieldHelp(field)}
      error={errorText(field)}
      disabled={isSaving}
      onChange={(next) => patch({ [field]: String(next) } as Partial<V>)}
      onBadInput={(bad) => markUnreadable(field, bad)}
    />
  );

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!rules || (!isDirty && !alsoRescore)) return;
    preview.reset();
    rescore.reset();
    void saveThenRescore(rules);
  };

  /* Awaited here rather than chained on per-call callbacks, which are dropped
     with the page: a re-score that was asked for still has to run. */
  const saveThenRescore = async (next: R) => {
    try {
      await save.mutateAsync(next);
      commit();
      if (alsoRescore) await rescore.mutateAsync();
    } catch (error) {
      console.error(error);
      return;
    }
    if (!isMounted.current) return;
    markSaved();
    onLeave();
  };

  const submitError = () => {
    if (save.isError) {
      return apiErrorMessage(save.error, t('litterbox_rules.save_error'));
    }
    if (rescore.isError) return t('litterbox_rules.rescore_error');
    return null;
  };

  const result = preview.data;
  const previewView = () => {
    if (!result) return null;
    const { changes, visits, weight_changes, reviewed } = result;
    const summary = [
      changes.length === 0 && weight_changes === 0
        ? t('litterbox_rules.no_changes')
        : t('litterbox_rules.results', {
            count: visits,
            changed: changes.length,
            visits,
          }),
    ];
    if (weight_changes > 0) {
      summary.push(t('litterbox_rules.weights', { count: weight_changes }));
    }
    if (reviewed.total > 0) {
      summary.push(
        t('litterbox_rules.reviewed', {
          count: reviewed.total,
          matching: reviewed.matching,
        }),
      );
    }
    const rows = changes.slice(0, PREVIEW_ROWS).map((change) => {
      const { from, to } = change;
      const cat =
        from.pet_id === to.pet_id
          ? petName(to.pet_id)
          : `${petName(from.pet_id)} → ${petName(to.pet_id)}`;
      return {
        key: String(change.event_id),
        label: `${formatDateTime(new Date(change.timestamp))} · ${cat}`,
        value: `${t(ELIMINATION_LABEL_KEYS[from.elimination_type])} → ${t(ELIMINATION_LABEL_KEYS[to.elimination_type])}`,
      };
    });
    const hidden = changes.length - rows.length;
    return (
      <LitterboxRulesPreview
        summary={summary}
        rows={rows}
        more={
          hidden > 0
            ? t('litterbox_rules.more_rows', { count: hidden })
            : undefined
        }
      />
    );
  };

  return (
    <div className="litterbox-rules-form">
      <FormShell
        onSubmit={handleSubmit}
        error={submitError()}
        actions={{
          onCancel: onLeave,
          cancelLabel: t('settings.cancel'),
          submitLabel: isSaving
            ? t('settings.saving')
            : t('settings.save_changes'),
          isSubmitting: isSaving,
          submitDisabled: !rules || (!isDirty && !alsoRescore),
        }}
      >
        {children({ number, isSaving })}

        <section
          className="rules-past-visits"
          aria-label={t('litterbox_rules.past_visits')}
        >
          <SectionHeader size="compact">
            {t('litterbox_rules.past_visits')}
          </SectionHeader>
          <div className="rules-preview">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!rules || preview.isPending || isSaving}
              aria-busy={preview.isPending || undefined}
              onClick={() => {
                if (rules) preview.mutate(rules);
              }}
            >
              {t('litterbox_rules.preview')}
            </Button>
            <FormError
              message={
                preview.isError
                  ? apiErrorMessage(
                      preview.error,
                      t('litterbox_rules.preview_error'),
                    )
                  : null
              }
            />
            {previewView()}
          </div>

          <div className="rules-rescore">
            <FormTile label={rescoreLabel} htmlFor={rescoreId}>
              <Switch
                id={rescoreId}
                checked={alsoRescore}
                onCheckedChange={setAlsoRescore}
                disabled={isSaving}
                aria-describedby={`${rescoreId}-help`}
              />
            </FormTile>
            <p id={`${rescoreId}-help`}>{t('litterbox_rules.rescore_help')}</p>
          </div>
        </section>

        {/* Each field announces its own error; on a phone only a mark shows there. */}
        {errors.size > 0 && (
          <div className="rules-errors">
            {[...errors.keys()].map((field) => (
              <p key={field}>{`${fieldLabel(field)}: ${errorText(field)}`}</p>
            ))}
          </div>
        )}
      </FormShell>

      <DiscardUnsavedDialog
        open={blockerOpen}
        onConfirm={onConfirmLeave}
        onCancel={onCancelLeave}
      />
    </div>
  );
}
