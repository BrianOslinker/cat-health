import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { LitterAmountDTO } from 'shared';

import { Fold } from '@/components/ui/Fold';
import { StatusPill } from '@/components/ui/StatusPill';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import './DailyAmountFold.css';

/**
 * Group averages of healthy cats on dry food, in mL/kg a day: Zanghi 2018
 * (doi 10.2460/ajvr.79.7.733), Thomas 2017 (10.1017/jns.2017.9) and Gonçalves
 * Tozato 2024 (10.1371/journal.pone.0315949). Averages, not limits.
 */
const STUDY_AVERAGES = { min: 10, max: 16 } as const;

interface DailyAmountFoldProps {
  amount: LitterAmountDTO;
  petName: string;
  formatDay: (date: string) => string;
}

/** How much a pet pees a day: a rough figure, so folded away and never a warning. */
const DailyAmountFold: React.FC<DailyAmountFoldProps> = ({
  amount,
  petName,
  formatDay,
}) => {
  const { t } = useTranslation();

  return (
    <div className="daily-amount-fold">
      <Fold
        title={t('litter_box.daily_title')}
        status={
          amount.ml_per_day === null ? (
            t('litter_box.learning_progress', {
              done: amount.full_days,
              needed: amount.days_needed,
            })
          ) : (
            <StatusPill>{t('litter_box.daily_experimental')}</StatusPill>
          )
        }
        isQuiet
      >
        {amount.ml_per_day === null ? (
          <>
            <p className="litter-summary-note">
              {t('litter_box.daily_waiting', {
                needed: amount.days_needed,
                pet: petName,
              })}
            </p>
            {amount.ready_on !== null && (
              <p className="litter-summary-note">
                {t('litter_box.learning_due', {
                  date: formatDay(amount.ready_on),
                })}
              </p>
            )}
          </>
        ) : (
          <Average
            amount={amount}
            mlPerDay={amount.ml_per_day}
            petName={petName}
          />
        )}
      </Fold>
    </div>
  );
};

function Average({
  amount,
  mlPerDay,
  petName,
}: {
  amount: LitterAmountDTO;
  mlPerDay: number;
  petName: string;
}) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { ml_per_kg, usual_ml_per_day, at_least } = amount;
  const whole = (value: number) => formatNumber(Math.round(value));
  /* "At least" must not promise more than was measured. */
  const measured = (value: number) =>
    at_least ? formatNumber(Math.floor(value)) : whole(value);
  const perDay = t(
    at_least ? 'litter_box.daily_ml_least' : 'litter_box.daily_ml',
    { ml: measured(mlPerDay) },
  );
  const span = t('litter_box.daily_span', { count: amount.days_needed });

  return (
    <>
      <div>
        <p className="daily-amount-fold-value">
          {ml_per_kg === null
            ? perDay
            : t(
                at_least
                  ? 'litter_box.daily_per_kg_least'
                  : 'litter_box.daily_per_kg',
                { ml: measured(ml_per_kg) },
              )}
        </p>
        <p className="litter-summary-note">
          {ml_per_kg === null ? span : `${perDay}. ${span}`}
        </p>
      </div>
      <dl>
        <div>
          <dt>{t('litter_box.daily_usual', { name: petName })}</dt>
          <dd>
            {usual_ml_per_day === null
              ? t('litter_box.daily_usual_unknown')
              : t('litter_box.daily_usual_value', {
                  ml: whole(usual_ml_per_day),
                })}
          </dd>
        </div>
        <div>
          <dt>{t('litter_box.daily_studies')}</dt>
          <dd>
            {t('litter_box.daily_studies_value', {
              min: formatNumber(STUDY_AVERAGES.min),
              max: formatNumber(STUDY_AVERAGES.max),
            })}
          </dd>
        </div>
      </dl>
      {at_least && (
        <p className="litter-summary-note">
          {t('litter_box.daily_least_note')}
        </p>
      )}
      <p className="litter-summary-note">{t('litter_box.daily_note')}</p>
    </>
  );
}

export default DailyAmountFold;
