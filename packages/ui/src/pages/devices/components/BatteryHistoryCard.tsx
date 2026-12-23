import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  BATTERY_HISTORY_DAYS,
  type BatteryHistoryDays,
  type GetBatteryHistoryResponseDTO,
} from 'shared';
import { TimeLineChart } from '@/components/charts/TimeLineChart';
import type { TimePoint } from '@/components/charts/timePath';
import { Card, CardContent } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useBatteryHistory } from '@/hooks/queries/batteryQueries';
import './BatteryHistoryCard.css';

const TIMES_BELOW_MS = 2 * 86_400_000;
const PERCENT_TICKS = [0, 50, 100];
/** From where a lithium cell is empty to where it is full. */
const VOLT_TICKS = [3, 3.6, 4.2];

/** A battery box's level and voltage over time, and how long it may last. */
export const BatteryHistoryCard: React.FC<{ deviceId: number }> = ({
  deviceId,
}) => {
  const { t } = useTranslation();
  const { formatDateTime, formatDayMonth, formatNumber, formatTime } =
    useFormatters();
  const [days, setDays] = React.useState<BatteryHistoryDays>(30);
  const { data, isError } = useBatteryHistory(deviceId, days);

  const percent = (value: number) =>
    t('battery_history.percent', {
      value: formatNumber(value, { maximumFractionDigits: 0 }),
    });
  const volts = (value: number, digits: number) =>
    t('battery_history.volts', {
      value: formatNumber(value, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }),
    });

  const outlook = ({ silentSince, daysLeft }: GetBatteryHistoryResponseDTO) => {
    if (silentSince !== null) {
      return t('battery_history.silent', {
        time: formatDateTime(new Date(silentSince)),
      });
    }
    if (daysLeft === null) return t('battery_history.days_left_unknown');
    const count = Math.round(daysLeft);
    return count === 0
      ? t('battery_history.charge_now')
      : t('battery_history.days_left', { count });
  };

  const content = () => {
    if (!data) {
      return (
        <p className="battery-history-card-note" aria-busy={!isError}>
          {isError ? t('battery_history.error') : ' '}
        </p>
      );
    }
    if (data.points.length === 0) {
      return (
        <p className="battery-history-card-note">
          {t('battery_history.empty')}
        </p>
      );
    }

    const from = Date.parse(data.from);
    const to = Date.parse(data.to);
    // In a short span both ends can fall on one day, so the time tells more.
    const edge = (at: number) => {
      const date = new Date(at);
      const day = formatDayMonth(date);
      return to - from < TIMES_BELOW_MS ? `${day}, ${formatTime(date)}` : day;
    };
    const start = edge(from);
    const end = edge(to);
    const levels = data.points.flatMap((point): TimePoint[] =>
      point.percent === null
        ? []
        : [{ at: Date.parse(point.at), value: point.percent }],
    );
    const voltages = data.points.map(
      (point): TimePoint => ({ at: Date.parse(point.at), value: point.volts }),
    );

    const chart = (
      name: string,
      points: TimePoint[],
      ticks: number[],
      tickLabel: (value: number) => string,
      spokenValue: (value: number) => string,
    ) => {
      const last = points.at(-1);
      if (!last) return null;
      return (
        <div className="battery-history-card-chart">
          <h3>{name}</h3>
          <TimeLineChart
            points={points}
            from={from}
            to={to}
            ticks={ticks.map((value) => ({ value, label: tickLabel(value) }))}
            gapMs={data.gapMs}
            spoken={t('battery_history.spoken', {
              name,
              from: start,
              to: end,
              first: spokenValue(points[0].value),
              last: spokenValue(last.value),
            })}
          />
          <div className="battery-history-card-axis" aria-hidden="true">
            <span>{start}</span>
            <span>{end}</span>
          </div>
        </div>
      );
    };

    return (
      <>
        <p className="battery-history-card-note">{outlook(data)}</p>
        {chart(
          t('battery_history.level'),
          levels,
          PERCENT_TICKS,
          percent,
          percent,
        )}
        {chart(
          t('battery_history.voltage'),
          voltages,
          VOLT_TICKS,
          (value) => volts(value, 1),
          (value) => volts(value, 2),
        )}
      </>
    );
  };

  return (
    <section className="battery-history-card">
      <SectionHeader size="compact">{t('battery_history.title')}</SectionHeader>
      <Card>
        <CardContent>
          <SegmentedControl
            aria-label={t('battery_history.range')}
            options={BATTERY_HISTORY_DAYS.map((count) => ({
              value: String(count),
              label: t('battery_history.days', { count }),
            }))}
            value={String(days)}
            onValueChange={(value) => {
              const chosen = BATTERY_HISTORY_DAYS.find(
                (count) => String(count) === value,
              );
              if (chosen) setDays(chosen);
            }}
          />
          {content()}
        </CardContent>
      </Card>
    </section>
  );
};
