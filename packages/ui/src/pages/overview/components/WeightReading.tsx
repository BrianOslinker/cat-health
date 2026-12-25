import * as React from 'react';
import { ArrowRight } from 'lucide-react';

import { cn } from '@/lib/utils';
import type { TrendTone, WeightTrend } from '../weightGoalModel';
import './WeightReading.css';

export interface WeightTrendReading {
  direction: WeightTrend;
  tone: TrendTone;
  label: string;
  /** With the day it is measured from, which the arrow does not show. */
  spoken: string;
}

interface WeightReadingProps {
  /** Null when there is no current weight; `placeholder` stands in. */
  weight: string | null;
  placeholder?: string;
  trend: WeightTrendReading | null;
  /** The day or time of the weight. */
  time: string;
}

/** A pet's weight, which way it is going, and when it was taken. */
const WeightReading: React.FC<WeightReadingProps> = ({
  weight,
  placeholder,
  trend,
  time,
}) => (
  <div className="weight-reading">
    <div
      className={cn('weight-value', {
        'weight-value--untracked': weight === null,
      })}
    >
      {weight ?? placeholder}
    </div>
    {trend && (
      <p className="weight-trend">
        <ArrowRight
          className={cn('trend-icon', trend.direction, trend.tone)}
          aria-hidden
        />
        <span aria-hidden>{trend.label}</span>
        <span className="sr-only">{trend.spoken}</span>
      </p>
    )}
    <div className="weight-time">{time}</div>
  </div>
);

export default WeightReading;
