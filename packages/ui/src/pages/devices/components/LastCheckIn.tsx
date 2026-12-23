import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import './LastCheckIn.css';

/** How old the readings under it are, for a box that is mostly asleep. */
export const LastCheckIn: React.FC<{ at: string | null }> = ({ at }) => {
  const { t } = useTranslation();
  const { formatDateTime } = useFormatters();
  if (at === null) return null;
  return (
    <p className="last-check-in">
      {t('battery_history.last_check_in', {
        time: formatDateTime(new Date(at)),
      })}
    </p>
  );
};
