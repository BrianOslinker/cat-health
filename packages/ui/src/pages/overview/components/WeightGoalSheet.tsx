import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Scale } from 'lucide-react';
import type { WeightStatusDTO } from 'shared';

import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { DialogTitle } from '@/components/ui/Dialog';
import { FormActions } from '@/components/ui/form/FormActions';
import { FormError } from '@/components/ui/form/FormError';
import { FormField, useFormFieldA11y } from '@/components/ui/form/FormField';
import { FormInlineDiscard } from '@/components/ui/form/FormInlineDiscard';
import { Input } from '@/components/ui/form/Input';
import { Sheet } from '@/components/ui/Sheet';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useDraftForm } from '@/hooks/form';
import {
  useDismissSlowWeightLoss,
  useDismissWeightAlert,
  useSavePetDietaryNeeds,
} from '@/hooks/queries/petQueries';
import { parseTargetWeight } from '@/pages/health/dietaryNeedsModel';

import { parseCalendarDate } from '@/lib/utils';
import { toShownGrams } from '../weightGoalModel';
import './WeightGoalSheet.css';

interface WeightGoalSheetProps {
  open: boolean;
  onClose: () => void;
  status: WeightStatusDTO;
}

/** Where a pet's goal weight is set or cleared, and a loss is read about and dismissed. */
const WeightGoalSheet: React.FC<WeightGoalSheetProps> = ({
  open,
  onClose,
  status,
}) => {
  const { t } = useTranslation();
  const { formatDayMonth, formatNumber, timezone } = useFormatters();
  const save = useSavePetDietaryNeeds(status.pet_id);
  const dismiss = useDismissWeightAlert(status.pet_id);
  const dismissNote = useDismissSlowWeightLoss(status.pet_id);
  const field = useFormFieldA11y(undefined, true);

  const saved = status.goal_g === null ? '' : String(status.goal_g / 1000);
  const { draft, setDraft, isDirty, commit, requestDiscard, discardConfirm } =
    useDraftForm(saved, { baselineKey: saved });
  const goalKg = parseTargetWeight(draft);
  const isInvalid = goalKg === 'invalid';

  const formatDay = (date: string) =>
    formatDayMonth(parseCalendarDate(date, timezone));

  const close = () => {
    save.reset();
    dismiss.reset();
    dismissNote.reset();
    onClose();
  };

  const submit = () => {
    if (isInvalid) return;
    save.mutate(
      { target_weight_kg: goalKg },
      {
        onSuccess: () => {
          commit();
          close();
        },
      },
    );
  };

  const preview = () => {
    if (isInvalid || goalKg === null || !status.latest) return null;
    const weightG = toShownGrams(status.latest.weight_g);
    const difference = toShownGrams(goalKg * 1000) - weightG;
    const grams = formatNumber(Math.abs(difference));
    const weight = formatNumber(weightG / 1000, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    if (difference === 0) return t('weight_goal.preview_same', { weight });
    return difference > 0
      ? t('weight_goal.preview_above', { grams, weight })
      : t('weight_goal.preview_below', { grams, weight });
  };
  const previewText = preview();

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) requestDiscard(close);
      }}
      dismissible={!isDirty}
      className="weight-goal-sheet"
    >
      <DialogTitle className="weight-goal-sheet-title">
        <Scale />
        {t('weight_goal.field_label_goal')}
      </DialogTitle>

      {status.alert && (
        <Callout
          tone="warning"
          actions={
            <Button
              variant="neutral"
              size="sm"
              disabled={dismiss.isPending}
              onClick={() => dismiss.mutate()}
            >
              {t('weight_goal.dismiss_alert')}
            </Button>
          }
        >
          <strong>{t('weight_goal.alert_not_eating')}</strong>{' '}
          {t('weight_goal.alert_not_eating_action')}
        </Callout>
      )}
      <FormError
        message={dismiss.isError ? t('weight_goal.dismiss_error') : null}
      />
      {status.slow_loss && (
        <Callout
          tone="info"
          actions={
            <Button
              variant="neutral"
              size="sm"
              disabled={dismissNote.isPending}
              onClick={() => dismissNote.mutate()}
            >
              {t('weight_goal.dismiss_note')}
            </Button>
          }
        >
          <strong>
            {t('weight_goal.slow_loss', {
              grams: formatNumber(toShownGrams(status.slow_loss.loss_g)),
              percent: formatNumber(status.slow_loss.loss_percent),
              from: formatDay(status.slow_loss.before_from),
              to: formatDay(status.slow_loss.before_to),
            })}
          </strong>{' '}
          {t('weight_goal.slow_cause')}
        </Callout>
      )}
      <FormError
        message={
          dismissNote.isError ? t('weight_goal.dismiss_note_error') : null
        }
      />

      <FormField
        label={t('weight_goal.field_label_goal')}
        description={t('weight_goal.field_description')}
        error={
          isInvalid ? t('health.dietary_needs.target_weight_error') : undefined
        }
        htmlFor={field.inputId}
        descriptionId={field.descriptionId}
      >
        <div className="weight-goal-sheet-field">
          <Input
            id={field.inputId}
            className="weight-goal-sheet-input"
            inputMode="decimal"
            variant={isInvalid ? 'error' : 'default'}
            aria-describedby={field.descriptionId}
            aria-invalid={isInvalid || undefined}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <span className="weight-goal-sheet-unit">
            {t('health.dietary_needs.unit_kg')}
          </span>
        </div>
      </FormField>
      {previewText && (
        <p className="weight-goal-sheet-preview">{previewText}</p>
      )}
      <p className="weight-goal-sheet-note">
        {t('weight_goal.field_shared_note')}
      </p>

      <FormError message={save.isError ? t('weight_goal.save_error') : null} />
      {discardConfirm.open ? (
        <FormInlineDiscard
          keepLabel={t('common.keep_editing')}
          discardLabel={t('common.discard')}
          onKeepEditing={discardConfirm.onCancel}
          onDiscard={discardConfirm.onConfirm}
        />
      ) : (
        <FormActions
          onCancel={() => requestDiscard(close)}
          cancelLabel={t('common.cancel')}
          submitLabel={t('common.save')}
          isSubmitting={save.isPending}
          submitDisabled={!isDirty || isInvalid}
          submitType="button"
          onSubmitClick={submit}
        />
      )}
    </Sheet>
  );
};

export default WeightGoalSheet;
