import * as React from 'react';
import { Card, CardContent } from '@/components/ui/Card';
import { ArrowRight, Scale } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  createSmoothAreaPath,
  createSmoothLinePath,
} from '@/components/charts/smoothPath';
import UntrackedRegionOverlay from '@/components/charts/UntrackedRegionOverlay';
import type { UntrackedIntervalDTO } from 'shared';

import type { WeighedDay, WeightTrend } from '../weightGoalModel';
import CardDetailsLink from './CardDetailsLink';
import OverviewCardHeader from './OverviewCardHeader';
import './WeightTrendCard.css';

export type WeightTrendCardState =
  | { status: 'loading' }
  | { status: 'empty' }
  | {
      status: 'data';
      /** Oldest first, at least one. */
      days: WeighedDay[];
      /** Right edge of the plotted time range, in epoch ms. */
      rangeEnd: number;
      untrackedIntervals: UntrackedIntervalDTO[];
      /** Which way the charted days went, said beside the weight; null leaves it out. */
      trend: { direction: WeightTrend; label: string; spoken: string } | null;
      /** The chart in words. */
      spokenChart: string;
      /** Preformatted header weight (e.g. "4.20 kg"), or null when untracked. */
      headerWeightLabel: string | null;
      /** Preformatted relative/short timestamp for the header weight. */
      timeLabel: string;
      /** Preformatted dates of the chart's edges; no start when both are the same day. */
      startLabel: string | null;
      endLabel: string;
    };

export interface WeightTrendCardViewProps {
  state: WeightTrendCardState;
  /** Text rendered in the chart slot when there is no weight history. */
  emptyLabel: string;
  /** Placeholder shown when the header weight is unavailable (e.g. "-.-- kg"). */
  placeholder: string;
  /** What stands between the weight and the chart: the goal, or a warning. */
  goal?: React.ReactNode;
  labels: { title: string; details: string; openDetails: string };
}

const DETAILS_PATH = '/overview/weight';

const CHART_WIDTH = 300;
const CHART_HEIGHT = 75;

// Weight is stored in grams; clamp the y-axis to at least this many grams so
// day-to-day noise on an otherwise-flat weight doesn't produce a spiky chart.
const MIN_WEIGHT_RANGE_G = 500;

interface ChartPoint {
  x: number;
  y: number;
  weight: number;
  timestamp: string;
}

function timeToX(
  time: number,
  rangeStart: number,
  rangeEnd: number,
  width: number,
): number {
  if (rangeEnd <= rangeStart) {
    return 0;
  }

  const clamped = Math.min(Math.max(time, rangeStart), rangeEnd);
  return ((clamped - rangeStart) / (rangeEnd - rangeStart)) * width;
}

// Carries the last known weight flat out to the right edge of the chart so
// the plot never leaves a blank gap between the last reading and "now" —
// the untracked overlay indicates whether that carried-forward stretch is
// actually stale.
function extendToChartEdge(
  points: ChartPoint[],
  chartWidth: number,
): ChartPoint[] {
  const last = points[points.length - 1];
  if (!last || last.x >= chartWidth) {
    return points;
  }

  return [...points, { ...last, x: chartWidth }];
}

function toChartPoints(
  points: readonly WeighedDay[],
  rangeStart: number,
  rangeEnd: number,
  paddedMinWeight: number,
  paddedWeightRange: number,
): ChartPoint[] {
  return points.map((point) => ({
    x: timeToX(
      new Date(point.timestamp).getTime(),
      rangeStart,
      rangeEnd,
      CHART_WIDTH,
    ),
    y: (1 - (point.grams - paddedMinWeight) / paddedWeightRange) * CHART_HEIGHT,
    weight: point.grams,
    timestamp: point.timestamp,
  }));
}

const WeightTrendCardView: React.FC<WeightTrendCardViewProps> = ({
  state,
  emptyLabel,
  placeholder,
  goal,
  labels,
}) => {
  const header = (
    <OverviewCardHeader icon={<Scale />} title={labels.title}>
      <CardDetailsLink to={DETAILS_PATH} aria-label={labels.openDetails}>
        {labels.details}
      </CardDetailsLink>
    </OverviewCardHeader>
  );

  if (state.status === 'empty') {
    return (
      <Card className="weight-trend-card">
        {header}
        <div className="weight-trend-info">
          <div className="weight-value">{placeholder}</div>
        </div>
        {goal}
        <CardContent noPadding empty className="weight-chart-slot">
          <p>{emptyLabel}</p>
        </CardContent>
      </Card>
    );
  }

  if (state.status === 'loading') {
    return (
      <Card className="weight-trend-card" isLoading>
        {header}
        <div className="weight-trend-info" aria-hidden>
          <div className="weight-value">{placeholder}</div>
        </div>
        <CardContent noPadding className="weight-chart-slot">
          <div className="weight-chart" aria-hidden />
          <ChartDates start={null} end={'\u00a0'} />
        </CardContent>
      </Card>
    );
  }

  const {
    days,
    rangeEnd,
    untrackedIntervals,
    trend,
    spokenChart,
    headerWeightLabel,
    timeLabel,
    startLabel,
    endLabel,
  } = state;

  // Anchor the left edge to the first available reading rather than the fixed
  // lookback window, so the plotted line always reaches x=0 instead of leaving
  // a gap when history is shorter than the requested range.
  const chartStart = new Date(days[0].timestamp).getTime();

  const weights = days.map((day) => day.grams);
  const minWeight = Math.min(...weights);
  const maxWeight = Math.max(...weights);
  const dataMidWeight = (minWeight + maxWeight) / 2;
  const displayWeightRange =
    Math.max(maxWeight - minWeight, MIN_WEIGHT_RANGE_G) * 1.2;
  const paddedMinWeight = dataMidWeight - displayWeightRange / 2;
  const paddedWeightRange = displayWeightRange;

  const chartPoints = extendToChartEdge(
    toChartPoints(
      days,
      chartStart,
      rangeEnd,
      paddedMinWeight,
      paddedWeightRange,
    ),
    CHART_WIDTH,
  );
  const areaPath = createSmoothAreaPath(chartPoints, CHART_HEIGHT);
  const linePath = createSmoothLinePath(chartPoints);

  return (
    <Card className="weight-trend-card">
      {header}
      <div className="weight-trend-info">
        <div
          className={cn('weight-value', {
            'weight-value--untracked': headerWeightLabel == null,
          })}
        >
          {headerWeightLabel ?? placeholder}
        </div>
        {trend && (
          <p className="weight-trend">
            <ArrowRight
              className={cn('trend-icon', trend.direction)}
              aria-hidden
            />
            <span aria-hidden>{trend.label}</span>
            <span className="sr-only">{trend.spoken}</span>
          </p>
        )}
        <div className="weight-time">{timeLabel}</div>
      </div>
      {goal}
      <CardContent noPadding className="weight-chart-slot">
        <svg
          role="img"
          aria-label={spokenChart}
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="weight-chart"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient
              id="weightGradient"
              x1="0%"
              y1="0%"
              x2="0%"
              y2="100%"
            >
              <stop
                offset="0%"
                stopColor="var(--color-primary)"
                stopOpacity="0.3"
              />
              <stop
                offset="100%"
                stopColor="var(--color-primary)"
                stopOpacity="0.1"
              />
            </linearGradient>
          </defs>
          {areaPath ? <path d={areaPath} fill="url(#weightGradient)" /> : null}
          {linePath ? (
            <path
              d={linePath}
              fill="none"
              stroke="var(--color-primary)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
          <UntrackedRegionOverlay
            intervals={untrackedIntervals}
            minTime={chartStart}
            maxTime={rangeEnd}
            patternId="weight-trend-untracked"
            chartWidth={CHART_WIDTH}
            chartHeight={CHART_HEIGHT}
            fadeFromTop
          />
        </svg>
        <ChartDates start={startLabel} end={endLabel} />
      </CardContent>
    </Card>
  );
};

function ChartDates({ start, end }: { start: string | null; end: string }) {
  return (
    <div className="weight-chart-dates">
      <span>{start}</span>
      <span>{end}</span>
    </div>
  );
}

export default WeightTrendCardView;
