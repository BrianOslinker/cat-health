import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { WeighInDTO } from 'shared';

import { ChartLegend } from '@/components/charts/ChartLegend';
import { TimeLineChart } from '@/components/charts/TimeLineChart';
import {
  TimeLineDots,
  TimeLineLevel,
  TimeLineReader,
} from '@/components/charts/TimeLineLayers';
import type { TimePoint } from '@/components/charts/timePath';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';

import { cn, formatCalendarDate } from '@/lib/utils';
import { weightTicks } from '../weightGoalModel';
import { useWeighBoxes } from './useWeighBoxes';
import { useWeightWording } from './useWeightWording';
import {
  boxKey,
  boxColor,
  byDay,
  middleOf,
  type WeighBox,
} from './weighInModel';
import './WeightHistoryChart.css';

const DAY_MS = 86_400_000;
/** A longer pause than this breaks the line. */
const GAP_MS = 7 * DAY_MS;

/** How close the dots stand, by the days drawn rather than the span chosen. */
function densityOf(spanMs: number): 'roomy' | 'close' | 'packed' {
  const days = spanMs / DAY_MS;
  if (days <= 45) return 'roomy';
  if (days <= 120) return 'close';
  return 'packed';
}

interface WeightHistoryChartProps {
  /** Newest first, at least one. */
  weighIns: readonly WeighInDTO[];
  /** How far back the chart reaches; from the first weigh-in when left out. */
  days: number | undefined;
  /** The chart's right edge, in epoch ms. */
  now: number;
  goalG: number | null;
}

/** A pet's weight over time: a dot per weigh-in, a line through each day's middle one. */
const WeightHistoryChart: React.FC<WeightHistoryChartProps> = ({
  weighIns,
  days,
  now,
  goalG,
}) => {
  const { t } = useTranslation();
  const { formatDate, formatDayMonth, formatNumber, timezone } =
    useFormatters();
  const { formatWeight, formatDay } = useWeightWording();
  const [readAt, setReadAt] = React.useState<number | null>(null);

  const daily = byDay(weighIns)
    .flatMap(({ date, weighIns: day }) => {
      const middle = middleOf(day);
      if (!middle) return [];
      return [{ date, at: middle.at, value: middle.grams, box: middle.box }];
    })
    .reverse();
  const first = Date.parse(weighIns[weighIns.length - 1].timestamp);
  const last = Date.parse(weighIns[0].timestamp);
  /* Level out to the oldest and newest dots, which the days' middles can miss. */
  const line: TimePoint[] = [...daily];
  if (first < daily[0].at) line.unshift({ ...daily[0], at: first });
  const newestDay = daily[daily.length - 1];
  if (last > newestDay.at) line.push({ ...newestDay, at: last });
  const from =
    days === undefined ? Math.min(first, now - DAY_MS) : now - days * DAY_MS;
  const to = Math.max(now, last);
  const ticks = weightTicks([
    ...weighIns.map((weighIn) => weighIn.weight_g),
    ...(goalG === null ? [] : [goalG]),
  ]).map((value) => ({
    value,
    label: t('weight_goal.kilograms', {
      weight: formatNumber(value / 1000, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }),
    }),
  }));

  const yearOf = (at: number) =>
    formatCalendarDate(new Date(at), timezone).slice(0, 4);
  const edge = (at: number) =>
    yearOf(from) === yearOf(to)
      ? formatDayMonth(new Date(at))
      : formatDate(new Date(at));
  const read = daily.find(({ at }) => at === readAt);
  const reading = read
    ? t('weight_page.reading_value', {
        date: formatDay(read.date),
        weight: formatWeight(read.value),
      })
    : t('weight_page.hint');
  const boxes = useWeighBoxes(weighIns);
  /* As the crosshair is, when the reading is no single box's. */
  const readBox = boxes.find(({ key }) => key === read?.box);
  const readColor = readBox ? boxColor(readBox) : 'var(--color-text-light)';
  const boxName = (box: WeighBox) => box.name ?? t('weight_page.typed_in');
  const goalLabel =
    goalG === null
      ? null
      : t('weight_page.goal_line', { weight: formatWeight(goalG) });

  return (
    <div className={cn('weight-history-chart', densityOf(to - from))}>
      <p className="weight-history-chart-reading">{reading}</p>
      <TimeLineChart
        points={line}
        from={from}
        to={to}
        ticks={ticks}
        gapMs={GAP_MS}
        spoken={[
          t('weight_page.spoken', {
            from: edge(first),
            to: edge(to),
            first: formatWeight(daily[0].value),
            last: formatWeight(newestDay.value),
          }),
          goalLabel,
        ]
          .filter(Boolean)
          .join('. ')}
      >
        {boxes.map((box) => (
          <TimeLineDots
            key={box.key}
            color={boxColor(box)}
            points={weighIns
              .filter((weighIn) => boxKey(weighIn) === box.key)
              /* Oldest first, as the chart's lines are. */
              .reverse()
              .map(
                (weighIn): TimePoint => ({
                  at: Date.parse(weighIn.timestamp),
                  value: weighIn.weight_g,
                }),
              )}
          />
        ))}
        {goalG !== null && goalLabel && (
          <TimeLineLevel value={goalG} label={goalLabel} />
        )}
        <TimeLineReader
          points={daily}
          at={readAt}
          onRead={setReadAt}
          label={t('weight_page.reading')}
          valueText={reading}
          color={readColor}
        />
      </TimeLineChart>
      <div className="weight-history-chart-axis" aria-hidden="true">
        <span>{edge(from)}</span>
        <span>{edge(to)}</span>
      </div>
      <ChartLegend
        variant="inline"
        items={boxes.map((box) => ({
          label: boxName(box),
          swatch: (
            <span
              className="weight-history-chart-key"
              style={{ background: boxColor(box) }}
              aria-hidden="true"
            />
          ),
        }))}
      />
    </div>
  );
};

export default WeightHistoryChart;
