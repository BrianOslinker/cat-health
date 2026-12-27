import { useTranslation } from 'react-i18next';
import type { BoxOrdersDTO, BoxOrderState } from 'shared';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';

export const isWaiting = (state: BoxOrderState | undefined): boolean =>
  state === 'waiting' || state === 'not_taken';

/** When a box will hear what is asked of it, or why it has not yet. */
export function useWaitText() {
  const { t } = useTranslation();
  const { formatTime } = useFormatters();
  return (
    { nextCheckIn, isLate, isAlwaysOn, webPage }: BoxOrdersDTO,
    state: BoxOrderState,
  ): string => {
    if (isAlwaysOn && !webPage) return t('box_orders.waiting_offline');
    if (isLate) return t('box_orders.late');
    if (state === 'not_taken') {
      return isAlwaysOn
        ? t('box_orders.not_taken_now')
        : t('box_orders.not_taken');
    }
    return nextCheckIn
      ? t('box_orders.due', { time: formatTime(new Date(nextCheckIn)) })
      : t('box_orders.waiting');
  };
}
