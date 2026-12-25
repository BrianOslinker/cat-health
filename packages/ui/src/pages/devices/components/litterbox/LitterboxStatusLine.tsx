import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Cat } from 'lucide-react';
import { Callout } from '@/components/ui/Callout';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { formatCalendarDate } from '@/lib/utils';
import { ScaleRepair } from './ScaleRepair';

interface LitterboxStatusLineProps {
  deviceId: number;
  offline: boolean;
  lastSeen: string | null;
  scaleFault: boolean;
  scaleUnsteady: boolean;
  catInside: boolean;
}

/** The one thing to know before reading the page; nothing when all is well. */
export const LitterboxStatusLine: React.FC<LitterboxStatusLineProps> = ({
  deviceId,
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
  if (catInside && !scaleUnsteady) {
    return (
      <Callout tone="info" icon={<Cat size={18} />}>
        {t('devices.litterbox_page.cat_inside')}
      </Callout>
    );
  }
  return <ScaleRepair deviceId={deviceId} scaleUnsteady={scaleUnsteady} />;
};
