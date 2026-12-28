import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  BATTERY_HISTORY_DAYS,
  type BatteryHistoryDays,
  type GetBatteryHistoryResponseDTO,
} from 'shared';
import { TriangleAlert, Zap } from 'lucide-react';
import {
  ChartLegend,
  type ChartLegendItem,
} from '@/components/charts/ChartLegend';
import { TimeLineChart } from '@/components/charts/TimeLineChart';
import {
  TimeLineEstimate,
  TimeLineMarks,
  TimeLineReader,
} from '@/components/charts/TimeLineLayers';
import type { TimePoint } from '@/components/charts/timePath';
import { Card, CardContent } from '@/components/ui/Card';
import { Fold } from '@/components/ui/Fold';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useBatteryHistory } from '@/hooks/queries/batteryQueries';
import { batteryEstimate } from './batteryEstimate';
import './BatteryHistoryCard.css';

const DEFAULT_DAYS: BatteryHistoryDays = 30;
const SHORTEST_RANGE_MS = Math.min(...BATTERY_HISTORY_DAYS) * 86_400_000;
const TIMES_BELOW_MS = 2 * 86_400_000;
const PERCENT_TICKS = [0, 50, 100];
/** From where a lithium cell is empty to where it is full. */
const VOLT_TICKS = [3, 3.6, 4.2];
const NOW_LABEL_MAX_SHARE = 0.8;
/** The levels a gauge gave; a box without one gives only volts. */
const levelsOf = ({ points }: GetBatteryHistoryResponseDTO): TimePoint[] =>
  points.flatMap(({ at, percent }) =>
    percent === null ? [] : [{ at: Date.parse(at), value: percent }],
  );

/** A level as the card shows it, so that what it says of one agrees with it. */
const asShown = (percent: number) => Math.round(percent * 10) / 10;

const CHARGE_ICON = <Zap size={14} aria-hidden="true" />;

/** A battery box's level over time, and how long it may last. */
export const BatteryHistoryCard: React.FC<{ deviceId: number }> = ({
  deviceId,
}) => {
  const { t } = useTranslation();
  const { formatDateTime, formatDayMonth, formatNumber, formatTime } =
    useFormatters();
  const [days, setDays] = React.useState<BatteryHistoryDays>(DEFAULT_DAYS);
  const [readAt, setReadAt] = React.useState<number | null>(null);
  const { data, isError } = useBatteryHistory(deviceId, days);

  const percent = (value: number, digits = 1) =>
    t('battery_history.percent', {
      value: formatNumber(value, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }),
    });
  const moment = (date: Date) => `${formatDayMonth(date)}, ${formatTime(date)}`;
  const volts = (value: number, digits: number) =>
    t('battery_history.volts', {
      value: formatNumber(value, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }),
    });

  /** What is wrong with the battery, or null when nothing is. */
  const trouble = ({
    silentSince,
    daysLeft,
    latest,
    reservePercent,
  }: GetBatteryHistoryResponseDTO) => {
    const isDue =
      latest !== null &&
      latest.percent !== null &&
      asShown(latest.percent) <= reservePercent;
    if (silentSince !== null) {
      const time = formatDateTime(new Date(silentSince));
      return isDue
        ? t('battery_history.charge_now_silent', { time })
        : t('battery_history.silent', { time });
    }
    return isDue || (daysLeft !== null && Math.round(daysLeft) === 0)
      ? t('battery_history.charge_now')
      : null;
  };

  /** Left out where it cannot be told: without a gauge, or while in trouble. */
  const timeLeft = (history: GetBatteryHistoryResponseDTO) => {
    const { daysLeft, latest, reservePercent } = history;
    if (latest === null || latest.percent === null || trouble(history)) {
      return null;
    }
    return (
      <Fold
        title={t('battery_history.time_left')}
        status={
          daysLeft === null
            ? t('battery_history.too_soon')
            : t('battery_history.days_left', { count: Math.round(daysLeft) })
        }
        isQuiet
      >
        <p className="battery-history-card-note">
          {daysLeft === null
            ? t('battery_history.too_soon_text')
            : t('battery_history.days_left_until', {
                percent: formatNumber(reservePercent),
              })}
        </p>
      </Fold>
    );
  };

  const drain = ({ drain }: GetBatteryHistoryResponseDTO) =>
    drain &&
    t(drain.rough ? 'battery_history.drain_rough' : 'battery_history.drain', {
      percent: percent(drain.percentPerDay),
    });

  /** Without `wakes` when the server is older than this page. */
  const wakeTable = ({ wakes }: Partial<GetBatteryHistoryResponseDTO>) => {
    if (!wakes || (!wakes.lastDay && !wakes.perDay)) return null;
    const { lastDay, perDay } = wakes;
    const count = (value: number | null | undefined) =>
      value == null ? '–' : formatNumber(value, { maximumFractionDigits: 1 });
    const minutes = (seconds: number | null | undefined) =>
      seconds == null
        ? '–'
        : t('battery_history.minutes', { value: count(seconds / 60) });
    const rows = [
      [
        t('battery_history.visit_wakes'),
        count(lastDay?.visitWakes),
        count(perDay?.visitWakes),
      ],
      [
        t('battery_history.false_wakes'),
        count(lastDay?.falseWakes),
        count(perDay?.falseWakes),
      ],
      [
        t('battery_history.awake'),
        minutes(lastDay?.awakeS),
        minutes(perDay?.awakeS),
      ],
    ];
    return (
      <table className="battery-history-card-wakes">
        <thead>
          <tr>
            <th scope="col">{t('battery_history.wakes')}</th>
            <th scope="col">{t('battery_history.last_day')}</th>
            <th scope="col">{t('battery_history.per_day')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, last, average]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{last}</td>
              <td>{average}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  };

  const latestLevel = ({ latest }: GetBatteryHistoryResponseDTO) => {
    if (latest === null) return null;
    return latest.percent === null
      ? volts(latest.volts, 2)
      : percent(latest.percent);
  };

  const headline = (history: GetBatteryHistoryResponseDTO) => {
    const warning = trouble(history);
    return (
      <p className="battery-history-card-headline">
        <strong>{latestLevel(history)}</strong>
        {warning && (
          <span className="battery-history-card-warning">
            <TriangleAlert size={18} aria-hidden="true" />
            {warning}
          </span>
        )}
      </p>
    );
  };

  const spanOf = (history: GetBatteryHistoryResponseDTO) => {
    const from = Date.parse(history.from);
    const now = Date.parse(history.to);
    const edge = (at: number) => {
      const date = new Date(at);
      // In a short span both ends can fall on one day, so the time tells more.
      return now - from < TIMES_BELOW_MS ? moment(date) : formatDayMonth(date);
    };
    const spoken = (
      name: string,
      points: readonly TimePoint[],
      say: (value: number) => string,
    ) =>
      t('battery_history.spoken', {
        name,
        from: edge(from),
        to: edge(now),
        first: say(points[0].value),
        last: say(points[points.length - 1].value),
      });
    return { from, now, edge, spoken };
  };

  /** For a box without a gauge, whose volts are all there is to draw. */
  const voltageChart = (history: GetBatteryHistoryResponseDTO) => {
    const { from, now, edge, spoken } = spanOf(history);
    const voltages = history.points.map(
      (point): TimePoint => ({ at: Date.parse(point.at), value: point.volts }),
    );
    return (
      <div className="battery-history-card-chart">
        <TimeLineChart
          points={voltages}
          from={from}
          to={now}
          ticks={VOLT_TICKS.map((value) => ({
            value,
            label: volts(value, 1),
          }))}
          gapMs={history.gapMs}
          spoken={spoken(t('battery_history.voltage'), voltages, (value) =>
            volts(value, 2),
          )}
        />
        <div className="battery-history-card-axis" aria-hidden="true">
          <span>{edge(from)}</span>
          <span>{edge(now)}</span>
        </div>
      </div>
    );
  };

  const rangeControl = (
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
  );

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
        <>
          {data.latest && headline(data)}
          <p className="battery-history-card-note">
            {t('battery_history.empty')}
          </p>
          {days !== DEFAULT_DAYS && rangeControl}
        </>
      );
    }

    const { from, now, edge, spoken } = spanOf(data);
    const levels = levelsOf(data);
    /* While every range would show the same readings there is nothing to pick. */
    const hasRanges = days !== DEFAULT_DAYS || now - from > SHORTEST_RANGE_MS;
    const estimate = batteryEstimate(data);
    const end = estimate?.at(-1)?.at ?? now;
    const charges = data.charges.map((at) => Date.parse(at));
    const lastCharge = data.charges.at(-1);
    const read = data.points.find(({ at }) => Date.parse(at) === readAt);
    const reading = read
      ? t('battery_history.point', {
          time: formatDateTime(new Date(read.at)),
          percent: percent(read.percent ?? 0),
          volts: volts(read.volts, 2),
        })
      : t('battery_history.hint');
    const legend: ChartLegendItem[] = [
      ...(lastCharge
        ? [
            {
              label: t('battery_history.last_charged', {
                time: moment(new Date(lastCharge)),
              }),
              swatch: CHARGE_ICON,
            },
          ]
        : []),
      ...(estimate
        ? [
            {
              label: t('battery_history.estimate', {
                percent: formatNumber(data.reservePercent),
              }),
              swatch: <span className="battery-history-card-dots" />,
            },
          ]
        : []),
    ];

    return (
      <>
        {headline(data)}
        {data.drain && (
          <p className="battery-history-card-drain">{drain(data)}</p>
        )}
        {hasRanges && rangeControl}
        {levels.length === 0 && voltageChart(data)}
        {levels.length > 0 && (
          <div className="battery-history-card-chart">
            <p className="battery-history-card-reading">{reading}</p>
            <TimeLineChart
              points={levels}
              from={from}
              to={end}
              ticks={PERCENT_TICKS.map((value) => ({
                value,
                label: percent(value, 0),
              }))}
              gapMs={data.gapMs}
              spoken={spoken(t('battery_history.level'), levels, percent)}
            >
              <TimeLineMarks times={charges} icon={CHARGE_ICON} />
              {estimate && <TimeLineEstimate line={estimate} />}
              <TimeLineReader
                at={readAt}
                onRead={setReadAt}
                label={t('battery_history.reading')}
                valueText={reading}
              />
            </TimeLineChart>
            <div className="battery-history-card-axis" aria-hidden="true">
              <span>{edge(from)}</span>
              {/* Close to the end the two labels would run together. */}
              {(now - from) / (end - from) < NOW_LABEL_MAX_SHARE && (
                <span
                  className="battery-history-card-now"
                  style={{ left: `${((now - from) / (end - from)) * 100}%` }}
                >
                  {t('battery_history.now')}
                </span>
              )}
              <span>{edge(end)}</span>
            </div>
            {legend.length > 0 && (
              <ChartLegend items={legend} variant="inline" />
            )}
          </div>
        )}
      </>
    );
  };

  const wakes = data && data.points.length > 0 ? wakeTable(data) : null;

  return (
    <section className="battery-history-card">
      <SectionHeader size="compact">{t('battery_history.title')}</SectionHeader>
      <Card>
        <CardContent>{content()}</CardContent>
        {data && data.points.length > 0 && timeLeft(data)}
        {wakes && (
          <Fold title={t('battery_history.uses')} isQuiet>
            {wakes}
          </Fold>
        )}
      </Card>
    </section>
  );
};
