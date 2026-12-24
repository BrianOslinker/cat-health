import { useTranslation } from 'react-i18next';
import type { LitterSummaryResponseDTO } from 'shared';

type LongPeeGap = NonNullable<LitterSummaryResponseDTO['long_pee_gap']>;

/** Says how long a pet has gone without a recorded pee. */
export function useLongPeeGapTitle() {
  const { t } = useTranslation();
  return ({ hours }: LongPeeGap) =>
    hours === null
      ? t('litter_box.never_title')
      : t('litter_box.long_gap_title', { count: Math.floor(hours / 24) });
}
