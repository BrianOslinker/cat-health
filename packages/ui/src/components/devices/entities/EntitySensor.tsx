import * as React from 'react';
import { formatSensorNumericDisplay } from '@/lib/formatSensorNumericDisplay';
import { cn } from '@/lib/utils';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import './EntityControl.css';

/** A kilo or more reads as kilos: "1.9 kg" rather than "1856 g". */
function inKilos(value: number, unit: string | undefined): number | null {
  return unit === 'g' && Math.abs(value) >= 1000
    ? Math.round(value / 100) / 10
    : null;
}

interface EntitySensorProps {
  label: string;
  /** A number is formatted here; anything else is drawn as it comes. */
  value: React.ReactNode;
  unit?: string;
  /** When set (ESPHome sensors), numeric values use this decimal precision. */
  accuracyDecimals?: number;
  /** ESPHome device_class — used when firmware omits `accuracy_decimals`. */
  deviceClass?: string;
  /** e.g. absolute timestamp tooltip for relative display values */
  valueTitle?: string;
  /**
   * `metric` — tabular headline size for numbers (default).
   * `body` — normal reading size for prose (relative times, text sensors).
   */
  valueVariant?: 'metric' | 'body';
  icon?: React.ReactNode;
  className?: string;
}

export const EntitySensor: React.FC<EntitySensorProps> = ({
  label,
  value,
  unit,
  accuracyDecimals,
  deviceClass,
  valueTitle,
  valueVariant = 'metric',
  icon,
  className,
}) => {
  const { formatNumber } = useFormatters();
  const kilos = typeof value === 'number' ? inKilos(value, unit) : null;
  const shownUnit = kilos === null ? unit : 'kg';
  const plainValue =
    typeof value === 'number'
      ? formatSensorNumericDisplay(value, {
          accuracyDecimals,
          unit,
          deviceClass,
          formatGroupedNumber: (numericValue) => formatNumber(numericValue),
        })
      : value;
  const displayValue = kilos === null ? plainValue : formatNumber(kilos);

  return (
    <div className={cn('entity-control', className)}>
      <div className="entity-info">
        {icon && <div className="entity-icon">{icon}</div>}
        <span className="entity-label">{label}</span>
      </div>
      <div
        className={cn('entity-value', valueVariant === 'body' && 'is-body')}
        title={valueTitle}
      >
        {displayValue}
        {shownUnit && <span className="unit">{shownUnit}</span>}
      </div>
    </div>
  );
};
