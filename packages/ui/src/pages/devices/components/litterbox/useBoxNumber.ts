import * as React from 'react';
import type { SettingControl } from 'shared';
import {
  fromControlDraftValue,
  toControlDraftValue,
} from '@/lib/deviceControlDraft';

/** What a number may be, and what it is counted in. */
export interface NumberRange {
  min?: number;
  max?: number;
  unit?: string;
}

export interface BoxNumber extends NumberRange {
  text: string;
  isInvalid: boolean;
  change: (text: string) => void;
  /** Fills in the number as it stands. */
  start: () => void;
  /** The number typed, or null, and marked, when it is not one to send. */
  take: () => number | null;
}

/** A number being typed for one of a box's settings. */
export function useBoxNumber({
  type,
  value,
}: Pick<SettingControl, 'type' | 'value'>): BoxNumber {
  const [text, setText] = React.useState('');
  const [isInvalid, setIsInvalid] = React.useState(false);
  const range: NumberRange = type.kind === 'number' ? type : {};
  const { min = -Infinity, max = Infinity } = range;

  return {
    min: range.min,
    max: range.max,
    unit: range.unit,
    text,
    isInvalid,
    change: (next) => {
      setText(next);
      setIsInvalid(false);
    },
    start: () => {
      setText(String(toControlDraftValue(type, value)));
      setIsInvalid(false);
    },
    take: () => {
      const typed = fromControlDraftValue(type, text.replace(',', '.'));
      const isValid = typeof typed === 'number' && typed >= min && typed <= max;
      setIsInvalid(!isValid);
      return isValid ? typed : null;
    },
  };
}
