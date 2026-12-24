import { useTranslation } from 'react-i18next';
import type { SettingControl } from 'shared';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { roundEntityNumericValue } from '@/lib/formatSensorNumericDisplay';

/** How one of a box's numbers stands, in its own unit and to its own step. */
export function useSettingText() {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  return ({ type, value }: Pick<SettingControl, 'type' | 'value'>): string => {
    if (typeof value !== 'number' || type.kind !== 'number') {
      return t('devices.esphome.no_reading');
    }
    const { step, unit } = type;
    const shown = formatNumber(roundEntityNumericValue(value, { step, unit }));
    return unit ? `${shown} ${unit}` : shown;
  };
}
