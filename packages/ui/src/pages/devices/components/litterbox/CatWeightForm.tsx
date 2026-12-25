import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Callout } from '@/components/ui/Callout';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { BoxNumberField } from './BoxNumberField';
import type { CatWeightDraft } from './useCatWeightDraft';
import { useCatWeightText } from './useCatWeightText';
import './CatWeightForm.css';

/** Which cat, what it weighs now, and what to make of it. */
export const CatWeightForm: React.FC<{
  draft: CatWeightDraft;
  failure?: string;
}> = ({ draft, failure }) => {
  const { t } = useTranslation();
  const weightText = useCatWeightText();
  const { cats, cat, number, warning, pick } = draft;

  return (
    <div className="cat-weight-form">
      {cats.length > 1 && (
        <SegmentedControl
          aria-label={t('devices.litterbox_page.which_cat')}
          options={cats.map(({ id, name }) => ({ value: id, label: name }))}
          value={cat.id}
          onValueChange={(id) => {
            const next = cats.find((candidate) => candidate.id === id);
            if (next) pick(next);
          }}
        />
      )}
      {cat.kg !== null && (
        <p>
          {t('devices.litterbox_page.weight_now', {
            weight: weightText(cat.kg),
          })}
        </p>
      )}
      {cat.waiting !== undefined && (
        <p>{t('box_orders.changing', { value: weightText(cat.waiting) })}</p>
      )}
      <BoxNumberField
        label={t('devices.litterbox_page.weight')}
        number={number}
        failure={failure}
      />
      {/* Always there, or a screen reader would not hear it fill. */}
      <div className="cat-weight-form-warning" role="status">
        <Callout tone="warning" message={warning} />
      </div>
    </div>
  );
};
