import * as React from 'react';
import { FormTile, Input, Select } from '@/components/ui/form';
import { Switch } from '@/components/ui/Switch';
import type { ControlDraftValue } from '@/lib/deviceControlDraft';
import type { ResolvedControlType } from '@/lib/deviceControlLabels';

/** What fits in one tile: a single switch, number or choice. */
export type TileControlType = Extract<
  ResolvedControlType,
  { kind: 'boolean' | 'number' | 'enum' }
>;
import { roundEntityNumericValue } from '@/lib/formatSensorNumericDisplay';
import { cn } from '@/lib/utils';
import './ControlTile.css';

interface ControlTileProps {
  label: string;
  type: TileControlType;
  value: ControlDraftValue;
  onChange: (value: ControlDraftValue) => void;
  /**
   * A number is typed a character at a time, so it is only final once the
   * field loses focus or Enter is pressed. Switches and selects are final on
   * change.
   */
  onCommit?: () => void;
  /**
   * Told on each keystroke whether a number field holds text it cannot parse,
   * which `onChange` reports as ''.
   */
  onBadInput?: (badInput: boolean) => void;
  disabled?: boolean;
  /** Shown in an empty number field: what leaving it empty comes to. */
  placeholder?: string;
  /** Set while a write is in flight; what a screen reader hears. */
  busyLabel?: string;
  error?: string;
  /** What the setting does, in a line under it. */
  help?: string;
  className?: string;
}

/** One device setting as a tile, drawn from its value type. */
const ControlTile: React.FC<ControlTileProps> = ({
  label,
  type,
  value,
  onChange,
  onCommit,
  onBadInput,
  disabled,
  placeholder,
  busyLabel,
  error,
  help,
  className,
}) => {
  const id = React.useId();

  const control = (() => {
    switch (type.kind) {
      case 'boolean':
        return (
          <Switch
            id={id}
            checked={value === true}
            onCheckedChange={onChange}
            disabled={disabled}
            aria-describedby={help && `${id}-help`}
          />
        );
      case 'number':
        return (
          <div className="control-tile-number">
            <Input
              id={id}
              className="control-tile-input"
              type="number"
              inputMode="decimal"
              value={typeof value === 'string' ? value : ''}
              min={type.min}
              max={type.max}
              step={
                type.step === undefined
                  ? 'any'
                  : roundEntityNumericValue(type.step, { step: type.step })
              }
              placeholder={placeholder}
              onChange={(event) => onChange(event.target.value)}
              onInput={(event) =>
                onBadInput?.(event.currentTarget.validity.badInput)
              }
              onBlur={onCommit}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && onCommit) {
                  event.preventDefault();
                  onCommit();
                }
              }}
              disabled={disabled}
              aria-describedby={help && `${id}-help`}
              variant={error ? 'error' : 'default'}
            />
            {type.unit ? (
              <span className="control-tile-unit">{type.unit}</span>
            ) : null}
          </div>
        );
      case 'enum':
        return (
          <Select
            id={id}
            className="control-tile-select"
            value={typeof value === 'string' ? value : ''}
            placeholder={value === '' ? '—' : undefined}
            options={type.options}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
            aria-describedby={help && `${id}-help`}
            variant={error ? 'error' : 'default'}
          />
        );
    }
  })();

  return (
    <FormTile
      className={cn('control-tile', className)}
      label={label}
      htmlFor={id}
      busyLabel={busyLabel}
      error={error}
      help={help}
    >
      {control}
    </FormTile>
  );
};

export { ControlTile, type ControlTileProps };
