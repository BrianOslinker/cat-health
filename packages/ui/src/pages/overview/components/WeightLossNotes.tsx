import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { WeightStatusDTO } from 'shared';

import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { FormError } from '@/components/ui/form/FormError';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import {
  useDismissSlowWeightLoss,
  useDismissWeightAlert,
} from '@/hooks/queries/petQueries';

import { toShownGrams } from '../weightGoalModel';
import { useWeightWording } from './useWeightWording';
import './WeightLossNotes.css';

/** What the weight page says about a loss, each note to be dismissed. */
const WeightLossNotes: React.FC<{ status: WeightStatusDTO }> = ({ status }) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { formatDay } = useWeightWording();
  const dismiss = useDismissWeightAlert(status.pet_id);
  const dismissNote = useDismissSlowWeightLoss(status.pet_id);
  const { alert, slow_loss: slowLoss } = status;

  if (!alert && !slowLoss) return null;

  return (
    <div className="weight-loss-notes">
      {alert && (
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
          <strong>{t('weight_goal.alert_title')}</strong>
          <p>
            {t('weight_goal.alert_loss', {
              grams: formatNumber(toShownGrams(alert.loss_g)),
              percent: formatNumber(alert.loss_percent),
              date: formatDay(alert.since),
            })}{' '}
            {t('weight_goal.alert_call_vet')}
          </p>
          <p>
            <strong>{t('weight_goal.alert_not_eating')}</strong>{' '}
            {t('weight_goal.alert_not_eating_action')}
          </p>
        </Callout>
      )}
      <FormError
        message={dismiss.isError ? t('weight_goal.dismiss_error') : null}
      />
      {slowLoss && (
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
              grams: formatNumber(toShownGrams(slowLoss.loss_g)),
              percent: formatNumber(slowLoss.loss_percent),
              from: formatDay(slowLoss.before_from),
              to: formatDay(slowLoss.before_to),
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
    </div>
  );
};

export default WeightLossNotes;
