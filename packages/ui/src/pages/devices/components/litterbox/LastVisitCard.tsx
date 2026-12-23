import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { GetEventListItemDTO, LitterboxUseEliminationType } from 'shared';
import EventDetailsModal from '@/components/events/EventDetailsModal';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { StatusPill } from '@/components/ui/StatusPill';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useLatestVisits } from '@/hooks/queries/deviceQueries';
import { usePets } from '@/hooks/queries/petQueries';
import { deviceTabSearch } from '@/lib/deviceDetailsTabs';
import { causeLabelKey } from '@/lib/eventAttribution';
import type { TranslationKey } from '@/lib/translationKey';
import {
  addCalendarDays,
  createDayRange,
  dateRangeToTimeRange,
  formatCalendarDate,
} from '@/lib/utils';
import './LastVisitCard.css';

const RESULT_KEYS: Record<LitterboxUseEliminationType, TranslationKey> = {
  urination: 'devices.litterbox_page.result_pee',
  defecation: 'devices.litterbox_page.result_poop',
  both: 'devices.litterbox_page.result_both',
  no_elimination: 'devices.litterbox_page.result_nothing',
  unknown: 'devices.litterbox_page.result_unknown',
};

/** The box's latest visit, and who has been in it today. */
export const LastVisitCard: React.FC<{ deviceId: number }> = ({ deviceId }) => {
  const { t } = useTranslation();
  const { formatDayMonth, formatNumber, formatTime, timezone } =
    useFormatters();
  const { data: pets } = usePets();
  const [opened, setOpened] = React.useState<GetEventListItemDTO | null>(null);

  const dayOf = (timestamp: string) =>
    formatCalendarDate(new Date(timestamp), timezone);
  const today = formatCalendarDate(new Date(), timezone);
  const { startTime } = dateRangeToTimeRange(
    createDayRange(new Date(), timezone),
    timezone,
  );
  const { data, isError } = useLatestVisits(deviceId, startTime);

  const when = (timestamp: string) => {
    const at = new Date(timestamp);
    const day = dayOf(timestamp);
    const time = formatTime(at);
    if (day === today) return `${t('common.today')}, ${time}`;
    if (day === addCalendarDays(today, -1, timezone)) {
      return `${t('common.yesterday')}, ${time}`;
    }
    return `${formatDayMonth(at)}, ${time}`;
  };

  const who = ({ caused_by, pet_id }: GetEventListItemDTO) => {
    if (caused_by === 'unknown') return t('devices.litterbox_page.unknown_cat');
    const pet = pets?.find(({ id }) => id === pet_id);
    return pet?.name ?? t(causeLabelKey(caused_by));
  };

  const duration = (seconds: number) => {
    const whole = Math.round(seconds);
    if (whole < 60) {
      return t('devices.litterbox_page.seconds', { count: whole });
    }
    return t('devices.litterbox_page.minutes', {
      minutes: Math.floor(whole / 60),
      seconds: whole % 60,
    });
  };

  const result = ({ data: visit }: GetEventListItemDTO) => {
    if (visit.type !== 'litterbox_use') return null;
    const left = t(RESULT_KEYS[visit.elimination_type ?? 'unknown']);
    const grams = Math.round(visit.elimination_weight ?? 0);
    const amount = grams > 0 ? `${left}, ${formatNumber(grams)} g` : left;
    return `${amount} · ${duration(visit.duration)}`;
  };

  const last = data?.last;
  const counts = new Map<string, number>();
  for (const visit of data?.today ?? []) {
    const name = who(visit);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  const emptyMessage = () => {
    if (isError) return t('devices.error_loading_events');
    return data ? t('devices.litterbox_page.no_visits') : ' ';
  };

  return (
    <section className="last-visit-card">
      <SectionHeader size="compact">
        {t('devices.litterbox_page.last_visit')}
      </SectionHeader>
      <Card>
        {last ? (
          <>
            <div className="last-visit-card-visit">
              <p className="last-visit-card-when">{when(last.timestamp)}</p>
              <p className="last-visit-card-who">
                <strong>{who(last)}</strong>
                {last.caused_by === 'unknown' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setOpened(last)}
                  >
                    {t('devices.litterbox_page.choose_cat')}
                  </Button>
                )}
              </p>
              <p>
                {result(last)}{' '}
                {last.data.type === 'litterbox_use' && last.data.straining && (
                  <StatusPill variant="warn">
                    {t('overview.straining')}
                  </StatusPill>
                )}
              </p>
            </div>
            <p className="last-visit-card-today">
              <span>
                {counts.size > 0
                  ? t('devices.litterbox_page.visits_today', {
                      cats: [...counts]
                        .map(([name, count]) => `${name} ${count}`)
                        .join(', '),
                    })
                  : t('devices.litterbox_page.no_visits_today')}
              </span>
              <Link
                to={{ search: deviceTabSearch('history') }}
                replace
                preventScrollReset
              >
                {t('devices.litterbox_page.all_visits')}
              </Link>
            </p>
          </>
        ) : (
          <p aria-busy={!data && !isError}>{emptyMessage()}</p>
        )}
      </Card>
      <EventDetailsModal
        isOpen={opened !== null}
        event={opened}
        onClose={() => setOpened(null)}
      />
    </section>
  );
};
