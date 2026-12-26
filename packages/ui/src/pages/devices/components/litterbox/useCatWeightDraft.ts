import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { BOX_SETTING_LIMITS, type ControlValueType } from 'shared';
import { toControlDraftValue } from '@/lib/deviceControlDraft';
import { useBoxNumber, type BoxNumber } from './useBoxNumber';
import { useCatWeightText } from './useCatWeightText';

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
  /** What it will be once the box takes a change that waits for it. */
  waiting?: number;
}

export interface CatWeightDraft {
  cats: readonly BoxCat[];
  cat: BoxCat;
  number: BoxNumber;
  /** The weight typed, or NaN. */
  kilos: number;
  /** Says whose weight it is, unless there is a cat to pick. */
  title: string;
  confirmLabel: string;
  /** Why the box may not know the cat by this weight. */
  warning?: string;
  pick: (cat: BoxCat) => void;
  start: () => void;
}

const expectedKg = ({ kg, waiting }: BoxCat) => waiting ?? kg;

const isWithinReach = (kilos: number | null, of: number | null) =>
  kilos !== null && of !== null && Math.abs(kilos - of) <= MATCH_TOLERANCE * of;

/** A weight being typed for one of `cats`, out of all that use the box. */
export function useCatWeightDraft(
  cats: readonly [BoxCat, ...BoxCat[]],
  boxCats: readonly BoxCat[],
): CatWeightDraft {
  const { t } = useTranslation();
  const weightText = useCatWeightText();
  const [pickedId, setPickedId] = React.useState(cats[0].id);
  const cat = cats.find(({ id }) => id === pickedId) ?? cats[0];
  const number = useBoxNumber({ type: CAT_KG, value: cat.kg });
  const kilos = number.text.trim()
    ? Number(number.text.replace(',', '.'))
    : NaN;

  const pick = (next: BoxCat) => {
    setPickedId(next.id);
    number.change(String(toControlDraftValue(CAT_KG, expectedKg(next))));
  };

  const warning = () => {
    if (Number.isNaN(kilos)) return undefined;
    // Two cats that already weigh alike would otherwise warn at every weight.
    const lookalike = boxCats.find(
      (other) =>
        other.id !== cat.id &&
        isWithinReach(kilos, expectedKg(other)) &&
        !isWithinReach(cat.kg, expectedKg(other)),
    );
    if (lookalike) {
      return t('devices.litterbox_page.weight_like_other', {
        cat: cat.name,
        other: lookalike.name,
        weight: weightText(expectedKg(lookalike)),
      });
    }
    if (cat.kg === null || isWithinReach(kilos, cat.kg)) return undefined;
    return t('devices.litterbox_page.weight_far_off', {
      cat: cat.name,
      weight: weightText(cat.kg),
    });
  };
  const warningText = warning();

  return {
    cats,
    cat,
    number,
    kilos,
    title:
      cats.length > 1
        ? t('devices.litterbox_page.correct_weight')
        : t('devices.litterbox_page.set_cat_weight', { cat: cat.name }),
    confirmLabel: warningText
      ? t('devices.litterbox_page.save_anyway')
      : t('common.save'),
    warning: warningText,
    pick,
    start: () => pick(cats[0]),
  };
}
