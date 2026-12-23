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

/** A connected box's readings as words: what each is called, and what it says. */
export function useReadingText(entities: readonly EntityDTO[]) {
  const { t } = useTranslation();
  const { formatNumber, dateFnsLocale } = useFormatters();

  const labelOf = (entity: EntityDTO): string => {
    const label = litterboxLabel(entity, entities);
    return label ? t(label.key, { cat: label.cat }) : entity.name;
  };

  const numberText = (
    value: number,
    { unit, accuracyDecimals, deviceClass }: EntityDTO,
  ) => {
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
