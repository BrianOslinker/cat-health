import * as React from 'react';

import { Callout } from '@/components/ui/Callout';
import { cn } from '@/lib/utils';

import './WeightGoalStatus.css';

export interface WeightGoalStatusProps {
  /** A fast-loss warning, shown in place of the goal. */
  alert: { title: string; loss: string; action: string } | null;
  /** What stands in for the bar when there is none. */
  label: string | null;
  /** Whether `label` is a quiet prompt rather than a reading. */
  muted?: boolean;
  /** The bar from the goal to her weight; null when there is no reading to place. */
  bar: {
    position: number;
    past: boolean;
    goalLabel: string;
    /** How far from the goal, and which side; null when there is no difference. */
    distance: { amount: string; side: string } | null;
  } | null;
  /** A slow loss, said under the goal; a fast one takes its place. */
  note?: { title: string; text: string } | null;
}

/** What the weight card says under the weight: the warning, or how far she is from her goal. */
const WeightGoalStatus: React.FC<WeightGoalStatusProps> = ({
  alert,
  label,
  muted = false,
  bar,
  note = null,
}) => {
  if (alert) {
    return (
      <div className="weight-goal-status">
        <Callout tone="warning" className="weight-goal-alert">
          <strong>{alert.title}</strong>
          <span>{alert.loss}</span>
          <span>{alert.action}</span>
        </Callout>
      </div>
    );
  }

  return (
    <div className="weight-goal-status">
      {!bar && <p className={cn('weight-goal-label', { muted })}>{label}</p>}
      {bar && (
        <div
          className="weight-goal-bar"
          style={
            {
              '--weight-goal-start': `${Math.min(50, bar.position)}%`,
              '--weight-goal-length': `${Math.abs(bar.position - 50)}%`,
              '--weight-goal-position': `${bar.position}%`,
            } as React.CSSProperties
          }
        >
          <div className="weight-goal-track" aria-hidden>
            <span className="weight-goal-gap" />
            <span className="weight-goal-tick" />
            <span
              className={cn('weight-goal-dot', {
                'past-end': bar.past,
                below: bar.position < 50,
              })}
            />
          </div>
          <div className="weight-goal-words">
            {bar.distance && (
              <span
                className={cn('weight-goal-distance', {
                  below: bar.position < 50,
                })}
              >
                <strong>{bar.distance.amount}</strong> {bar.distance.side}
              </span>
            )}
            <span className="weight-goal-mark">{bar.goalLabel}</span>
          </div>
        </div>
      )}
      {note && (
        <Callout tone="info" className="weight-goal-alert weight-goal-note">
          <strong>{note.title}</strong>
          <span>{note.text}</span>
        </Callout>
      )}
    </div>
  );
};

export default WeightGoalStatus;
