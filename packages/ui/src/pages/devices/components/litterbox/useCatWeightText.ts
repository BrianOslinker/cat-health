import { useTranslation } from 'react-i18next';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';

/** What a box takes a cat to weigh, always to 10 g. */
export function useCatWeightText() {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  return (kg: number | null): string =>
    kg === null
      ? t('devices.litterbox_page.no_weight')
      : `${formatNumber(kg, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg`;
}
