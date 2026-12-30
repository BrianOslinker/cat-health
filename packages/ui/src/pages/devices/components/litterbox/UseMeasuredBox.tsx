import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { BOX_SETTING_LIMITS } from 'shared';
import { UseWeight, type UseWeightProps } from './UseWeight';
import { useSettingText } from './useSettingText';

const LIMITS = BOX_SETTING_LIMITS.box_g;

interface UseMeasuredBoxProps extends Pick<
  UseWeightProps,
  'disabled' | 'isSaving' | 'failure' | 'onOpen'
> {
  measuredG: number | null;
  /** The Empty Box Weight, or what it is about to become. */
  storedG: number | null;
  onSave: (grams: number, close: () => void) => void;
}

/** Offers what the box weighed at its last deep clean, where that differs. */
export const UseMeasuredBox: React.FC<UseMeasuredBoxProps> = ({
  measuredG,
  storedG,
  onSave,
  ...rest
}) => {
  const { t } = useTranslation();
  const settingText = useSettingText();
  if (measuredG === null) return null;
  const grams = Math.round(measuredG);
  const isUsable = grams >= LIMITS.min && grams <= LIMITS.max;
  if (!isUsable || grams === Math.round(storedG ?? 0)) return null;
  const weight = settingText({
    type: { kind: 'number', step: 1, unit: 'g' },
    value: grams,
  });
  return (
    <UseWeight
      {...rest}
      label={t('box_weights.use_deep_clean', { weight })}
      question={t('box_weights.use_deep_clean_question', { weight })}
      explanation={t('box_weights.use_deep_clean_explanation')}
      confirmLabel={t('box_weights.use')}
      onSave={(close) => onSave(grams, close)}
    />
  );
};
