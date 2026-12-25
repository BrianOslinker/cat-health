import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { BOX_SETTING_LIMITS, type ControlValueType } from 'shared';
import { Callout } from '@/components/ui/Callout';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { toControlDraftValue } from '@/lib/deviceControlDraft';
import { BoxNumberField } from './BoxNumberField';
import { useBoxNumber, type BoxNumber } from './useBoxNumber';
import { useCatWeightText } from './useCatWeightText';
import './CatWeightForm.css';

/** The weights a box takes for a cat. */
const CAT_KG: ControlValueType = {
  kind: 'number',
  ...BOX_SETTING_LIMITS.cat1_kg,
  unit: 'kg',
};
/** A box takes a visit for a cat's within this much of its weight. */
const MATCH_TOLERANCE = 0.1;

export interface BoxCat {
  /** What the box calls it when a weight is sent. */
  id: string;
  name: string;
  /** Null while the box has no weight for it. */
  kg: number | null;
}

export interface CatWeightDraft {
  cats: readonly BoxCat[];
  cat: BoxCat;
  number: BoxNumber;
  /** The weight typed, or NaN. */
  kilos: number;
  /** So far from the weight as it stands that the box may lose the cat. */
  isFarOff: boolean;
  pick: (cat: BoxCat) => void;
  start: () => void;
}

/** A weight being typed for one of the box's cats. */
export function useCatWeightDraft(
  cats: readonly [BoxCat, ...BoxCat[]],
): CatWeightDraft {
  const [pickedId, setPickedId] = React.useState(cats[0].id);
  const cat = cats.find(({ id }) => id === pickedId) ?? cats[0];
  const number = useBoxNumber({ type: CAT_KG, value: cat.kg });
  const kilos = number.text.trim()
    ? Number(number.text.replace(',', '.'))
    : NaN;

  const pick = (next: BoxCat) => {
    setPickedId(next.id);
    number.change(String(toControlDraftValue(CAT_KG, next.kg)));
  };
  return {
    cats,
    cat,
    number,
    kilos,
    isFarOff:
      cat.kg !== null && Math.abs(kilos - cat.kg) > MATCH_TOLERANCE * cat.kg,
    pick,
    start: () => pick(cats[0]),
  };
}

/** Which cat, what it weighs now, and what to make of it. */
export const CatWeightForm: React.FC<{
  draft: CatWeightDraft;
  failure?: string;
}> = ({ draft, failure }) => {
  const { t } = useTranslation();
  const weightText = useCatWeightText();
  const { cats, cat, number, isFarOff, pick } = draft;
  const weight = weightText(cat.kg);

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
        <p>{t('devices.litterbox_page.weight_now', { weight })}</p>
      )}
      <BoxNumberField
        label={t('devices.litterbox_page.weight')}
        number={number}
        failure={failure}
      />
      <Callout
        tone="warning"
        message={
          isFarOff
            ? t('devices.litterbox_page.weight_far_off', {
                cat: cat.name,
                weight,
              })
            : undefined
        }
      />
    </div>
  );
};
