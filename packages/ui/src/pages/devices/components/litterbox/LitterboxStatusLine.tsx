import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Cat } from 'lucide-react';
import { Callout } from '@/components/ui/Callout';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { formatCalendarDate } from '@/lib/utils';

interface LitterboxStatusLineProps {
  offline: boolean;
  lastSeen: string | null;
  scaleFault: boolean;
  scaleUnsteady: boolean;
  catInside: boolean;
}

/** The one thing to know before reading the page; nothing when all is well. */
export const LitterboxStatusLine: React.FC<LitterboxStatusLineProps> = ({
  offline,
  lastSeen,
  scaleFault,
  scaleUnsteady,
  catInside,
}) => {
  const { t } = useTranslation();
  const { formatDateTime, formatTime, timezone } = useFormatters();

  const since = (timestamp: string) => {
    const at = new Date(timestamp);
    const isToday =
      formatCalendarDate(at, timezone) ===
      formatCalendarDate(new Date(), timezone);
    return isToday ? formatTime(at) : formatDateTime(at);
  };

  if (offline) {
    return (
      <Callout tone="warning">
        {lastSeen
          ? t('devices.litterbox_page.offline_since', { time: since(lastSeen) })
          : t('devices.litterbox_page.offline')}
      </Callout>
    );
  }
  if (scaleFault) {
    return <Callout>{t('devices.litterbox_page.scale_fault')}</Callout>;
  }
  if (scaleUnsteady) {
    return (
      <Callout tone="warning">
        {t('devices.litterbox_page.scale_unsteady')}
      </Callout>
    );
  }
  if (catInside) {
    return (
      <Callout tone="info" icon={<Cat size={18} />}>
        {t('devices.litterbox_page.cat_inside')}
      </Callout>
    );
  }
  return null;
};
