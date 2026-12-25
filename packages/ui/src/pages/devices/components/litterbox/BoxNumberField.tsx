import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { FormField, Input } from '@/components/ui/form';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import type { BoxNumber } from './useBoxNumber';

interface BoxNumberFieldProps {
  label: string;
  number: BoxNumber;
  /** Why the box did not take it. */
  failure?: string;
}

/** The field a box's number is typed into. */
export const BoxNumberField: React.FC<BoxNumberFieldProps> = ({
  label,
  number: { text, unit, min, max, isInvalid, change },
  failure,
}) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const inputId = React.useId();

  const refusal = () => {
    if (!isInvalid) return failure;
    if (min === undefined || max === undefined) {
      return t('devices.controls.invalid_value');
    }
    return t('devices.litterbox_page.number_invalid', {
      min: formatNumber(min),
      max: formatNumber(max),
    });
  };

  return (
    <FormField
      label={
        unit
          ? t('devices.litterbox_page.label_with_unit', { label, unit })
          : label
      }
      htmlFor={inputId}
      error={refusal()}
    >
      <Input
        id={inputId}
        inputMode="decimal"
        value={text}
        onChange={(event) => change(event.target.value)}
      />
    </FormField>
  );
};
