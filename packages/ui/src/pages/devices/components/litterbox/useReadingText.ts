import { useTranslation } from 'react-i18next';
import type { EntityDTO } from 'shared';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import {
  coerceEpochDate,
  formatRelativeTimeAgo,
} from '@/lib/formatRelativeTime';
import { formatSensorNumericDisplay } from '@/lib/formatSensorNumericDisplay';
import { formatStructuredValue } from '@/lib/formatStructuredValue';
import { inKilos } from '@/lib/inKilos';
import { litterboxLabel, litterboxWord } from '@/lib/litterboxEntityGroups';

const HOUR_S = 3600;

/** A connected box's readings as words: what each is called, and what it says. */
export function useReadingText() {
  const { t } = useTranslation();
  const { formatNumber, dateFnsLocale } = useFormatters();

  const labelOf = (entity: EntityDTO): string => {
    const label = litterboxLabel(entity);
    return label ? t(label) : entity.name;
  };

  const numberText = (
    value: number,
    { unit, accuracyDecimals, deviceClass }: EntityDTO,
  ) => {
    if (unit === 's' && value >= HOUR_S) {
      return t('devices.litterbox_page.hours', {
        value: formatNumber(value / HOUR_S, { maximumFractionDigits: 1 }),
      });
    }
    const kilos = inKilos(value, unit);
    if (kilos !== null) return `${formatNumber(kilos)} kg`;
    const shown = formatSensorNumericDisplay(value, {
      accuracyDecimals,
      unit,
      deviceClass,
      formatGroupedNumber: (grouped) => formatNumber(grouped),
    });
    if (shown === null) return t('devices.esphome.no_reading');
    return unit ? `${shown} ${unit}` : shown;
  };

  const valueOf = (entity: EntityDTO, value: unknown): string => {
    if (value === undefined || value === null) {
      return t('devices.esphome.no_reading');
    }
    const word = litterboxWord(entity, value);
    if (word) return t(word);
    if (entity.deviceClass === 'timestamp') {
      const at = coerceEpochDate(value);
      return (
        (at && formatRelativeTimeAgo(at, { locale: dateFnsLocale })) ??
        t('devices.esphome.no_reading')
      );
    }
    if (typeof value === 'number') return numberText(value, entity);
    if (typeof value === 'string') return value;
    return formatStructuredValue(value, {
      formatGroupedNumber: (grouped) => formatNumber(grouped),
    }).summary;
  };

  return { labelOf, valueOf };
}
