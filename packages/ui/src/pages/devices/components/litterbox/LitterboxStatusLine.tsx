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
  baseUnstable: boolean;
  catInside: boolean;
}

/** What to know before reading the page; nothing when all is well. */
export const LitterboxStatusLine: React.FC<LitterboxStatusLineProps> = ({
  deviceId,
  offline,
  lastSeen,
  scaleFault,
  scaleUnsteady,
  baseUnstable,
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
  // Loose wiring explains a wobble too, and that has to be put right first.
  if (scaleUnsteady) return <ScaleRepair deviceId={deviceId} scaleUnsteady />;
  return (
    <>
      {/* It can last for days, so it does not hide what is going on now. */}
      {baseUnstable && (
        <Callout tone="warning">
          {t('devices.litterbox_page.base_unstable')}
        </Callout>
      )}
      {catInside ? (
        <Callout tone="info" icon={<Cat size={18} />}>
          {t('devices.litterbox_page.cat_inside')}
        </Callout>
      ) : (
        <ScaleRepair deviceId={deviceId} scaleUnsteady={false} />
      )}
    </>
  );
};
