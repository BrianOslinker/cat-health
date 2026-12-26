import * as React from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  DEVICE_SIGNAL_KEYS,
  scoreDeviceSignal,
  type DeviceListItemDTO,
  type DeviceSignal,
  type SignalDisplay,
} from 'shared';
import { getDeviceIcon } from '@/components/icons/deviceIcons';
import { AttentionIcon } from '@/components/ui/AttentionIcon';
import { DepositPips } from '@/components/ui/DepositPips';
import { BatteryLevel } from '@/components/ui/BatteryLevel';
import { Meter } from '@/components/ui/Meter';
import { SignalStrength } from '@/components/ui/SignalStrength';
import { Tooltip } from '@/components/ui/Tooltip';
import { SignalValue } from '@/components/devices/SignalValue';
import { SleepSummary } from '@/components/devices/SleepSummary';
import { getSignalIcon } from '@/components/devices/signalIcons';
import { useDeviceSlots } from '@/hooks/useDeviceSlots';
import { useHeldPrevious } from '@/hooks/useHeldPrevious';
import type { RankedSignal } from '@/lib/deviceSignalRanking';
import { signalLabelKey } from '@/lib/attentionLabel';
import { signalStrengthText } from '@/lib/signalQuality';
import { deviceMakeAndModel } from '@/pages/settings/provider-wizard/flows/providerBrandRegistry.ts';
import { LevelGauge, SignalGauge } from './SignalGauge';
import { cn } from '@/lib/utils';
import './DeviceCard.css';

interface DeviceCardProps {
  device: DeviceListItemDTO;
  className?: string;
  preview?: DeviceCardPreview;
}

export interface DeviceCardPreview {
  atlasUrl: string;
  atlasWidth: number;
  atlasHeight: number;
  cellSize: number;
  x: number;
  y: number;
}

const STATUS_CLASS: Record<string, string> = {
  online: 'online',
  offline: 'offline',
  error: 'error',
};

/**
 * One device, as four tiers at fixed heights: identity, the gauge, two meta
 * lines, and a status drawer.
 *
 * The tiers never change shape. What changes is which of the device's signals
 * occupies each one, decided by `useDeviceSlots`, so a card carries the most
 * useful thing that device can currently say without the grid reflowing when
 * that changes.
 */
const DeviceCard: React.FC<DeviceCardProps> = ({
  device,
  className,
  preview,
}) => {
  const { t } = useTranslation();
  const { gauge, meta, drawer, sleep, attention, stale } = useDeviceSlots(
    device.signals,
    device.type,
  );
  const id = React.useId();

  /* A litter box says how it is doing here, so that two of them read alike. */
  const subtitle = () => {
    if (sleep) return <SleepSummary value={sleep.value} />;
    if (device.type === 'litterbox' && device.status === 'online') {
      return t('devices.status.online');
    }
    return deviceMakeAndModel(device, t);
  };

  /* The card in words: the meters and glyphs would only repeat them. */
  const spokenIds = [
    `${id}-name`,
    `${id}-status`,
    ...(sleep ? [`${id}-subtitle`] : []),
    ...(attention ? [`${id}-attention`] : []),
    `${id}-primary`,
    ...meta.flatMap(({ signal }) => [
      `${id}-${signal.key}-label`,
      `${id}-${signal.key}-value`,
    ]),
  ].join(' ');

  return (
    <Link
      to={`/devices/${device.id}`}
      className={cn('device-card', className)}
      aria-labelledby={spokenIds}
    >
      <div className="device-card-head">
        <span className="device-card-tile">
          {getDeviceIcon(device.type)}
          {preview ? <DeviceCardTilePreview preview={preview} /> : null}
          <span
            id={`${id}-status`}
            role="img"
            aria-label={t(`devices.status.${device.status ?? 'unknown'}`)}
            className={cn(
              'device-card-status',
              STATUS_CLASS[device.status ?? ''] ?? 'unknown',
            )}
            title={t(`devices.status.${device.status ?? 'unknown'}`)}
          />
        </span>

        <span className="device-card-identity">
          <span id={`${id}-name`} className="device-card-name">
            {device.name}
          </span>
          <span
            id={`${id}-subtitle`}
            className={cn('device-card-model', sleep && 'sentence')}
          >
            {subtitle()}
          </span>
        </span>

        {/* Wide cards have room to carry the drawer up here; narrow ones don't. */}
        <span className="device-card-drawer inline">
          <DrawerCells signals={drawer} />
        </span>

        {attention ? (
          <AttentionIcon
            id={`${id}-attention`}
            tone={attention}
            label={t(`devices.attention.${attention}`)}
          />
        ) : null}
      </div>

      <div className="device-card-body">
        <div className="device-card-primary">
          {gauge ? (
            <>
              {/* A split gauge labels its own halves, so the row above it would
                  only repeat them. */}
              {gauge.signal.display.kind === 'split' ? null : (
                <div id={`${id}-primary`} className="device-card-primary-row">
                  <span className="device-card-primary-label">
                    {t(signalLabelKey(gauge))}
                  </span>{' '}
                  <span
                    className={cn(
                      'device-card-primary-value',
                      'tone',
                      stale ? 'stale' : gauge.tone,
                    )}
                  >
                    <SignalValue
                      value={gauge.signal.value}
                      stale={stale}
                      short
                    />
                  </span>
                </div>
              )}
              <div
                id={
                  gauge.signal.display.kind === 'split'
                    ? `${id}-primary`
                    : undefined
                }
                className="device-card-gauge"
              >
                <SignalGauge
                  signalKey={gauge.signal.key}
                  display={gauge.signal.display}
                  tone={gauge.tone}
                  label={t(gauge.signal.label_key)}
                  stale={stale}
                />
              </div>
            </>
          ) : sleep ? null : (
            /* A device can be reachable and still have told us nothing yet —
               a cloud account mid-first-sync, or one restored from a backup.
               Saying so beats an empty card, which reads as a broken one. */
            <>
              <div id={`${id}-primary`} className="device-card-primary-row">
                <span className="device-card-primary-label">
                  {t('devices.signals.no_readings')}
                </span>
                <span className="device-card-primary-value tone stale">
                  {'—'}
                </span>
              </div>
              <div className="device-card-gauge">
                <Meter
                  value={0}
                  tone="stale"
                  label={t('devices.signals.no_readings')}
                />
              </div>
            </>
          )}
        </div>

        <div className="device-card-meta">
          {meta.map((entry) => (
            <MetaSignalLine
              key={entry.signal.key}
              id={`${id}-${entry.signal.key}`}
              entry={entry}
            />
          ))}
        </div>
      </div>

      <div className="device-card-drawer footer">
        <DrawerCells signals={drawer} />
      </div>
    </Link>
  );
};

/**
 * A demoted signal. A level that lost the gauge keeps a short bar so its
 * severity still reads at a glance, which is what the colour is for.
 */
const MetaSignalLine: React.FC<{ id: string; entry: RankedSignal }> = ({
  id,
  entry,
}) => {
  const { t } = useTranslation();
  const { signal, tone } = entry;
  const label = t(signalLabelKey(entry));
  /* Colour is for what is known: a reading there is none of is not fine. */
  const shownTone = signal.value.kind === 'none' ? 'stale' : tone;
  /* Waste in the box is a plain fact: green would call it good. */
  const isPlain =
    signal.key === DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP && shownTone === 'calm';

  return (
    <div
      className={cn('device-card-meta-line', !isPlain && ['tone', shownTone])}
    >
      <span className="device-card-meta-icon" aria-hidden="true">
        {getSignalIcon(signal.icon)}
      </span>
      <span id={`${id}-label`} className="device-card-meta-label">
        {label}
      </span>
      <MetaGauge display={signal.display} tone={tone} label={label} />
      <span id={`${id}-value`} className="device-card-meta-value">
        <SignalValue value={signal.value} short />
      </span>
    </div>
  );
};

/** A meta line's short bar, or the deposits in a box one by one. */
const MetaGauge: React.FC<{
  display: SignalDisplay;
  tone: RankedSignal['tone'];
  label: string;
}> = ({ display, tone, label }) => {
  const { t } = useTranslation();
  if (display.kind === 'pips') {
    return (
      <DepositPips
        pips={display.pips}
        of={display.of}
        label={label}
        valueText={t('devices.signals.units.deposits', {
          count: display.pips.length,
        })}
        className="device-card-meta-pips"
      />
    );
  }
  return (
    <LevelGauge
      display={display}
      tone={tone}
      size="sm"
      label={label}
      className="device-card-meta-bar"
    />
  );
};

/**
 * Signal strength, battery and recognition, drawn wherever the drawer sits.
 *
 * Every cell is a coarse reading by construction — four bars, three cells, or
 * a bare icon — so the exact figure lives in a tooltip rather than in a meta
 * line. A line would put the same reading on the card twice, inches from the
 * glyph, which reads as a fault rather than as detail.
 *
 * Pointer and keyboard only. Where the number matters on a phone, the device's
 * own page carries it in text, which is a tap away from here.
 */
const DrawerCells: React.FC<{ signals: readonly DeviceSignal[] }> = ({
  signals,
}) => (
  <>
    {signals.map((signal) => (
      <Tooltip key={signal.key} content={<DrawerDetail signal={signal} />}>
        {/*
         * The trigger has to be this span rather than the cell itself:
         * Radix clones its child to attach handlers, and the cells are not
         * all components that forward what it passes.
         */}
        <span className="device-card-drawer-cell">
          <DrawerCell signal={signal} />
        </span>
      </Tooltip>
    ))}
  </>
);

/**
 * What the glyph is too coarse to say.
 *
 * Signal strength gets words rather than the raw figure: a bar count has no
 * legend and "-55 dBm" means nothing without one. Everything else already
 * reports in units a person reads, so it goes through `SignalValue` unchanged.
 */
const DrawerDetail: React.FC<{ signal: DeviceSignal }> = ({ signal }) => {
  const { t } = useTranslation();
  const label = t(signal.label_key);
  const strength = signalStrengthText(signal, t);

  if (strength) {
    return <>{`${label}: ${strength}`}</>;
  }

  if (signal.value.kind === 'none') {
    return <>{label}</>;
  }

  return (
    <>
      {label}
      {': '}
      <SignalValue value={signal.value} />
    </>
  );
};

/** The glyph for one drawer signal, at whatever fidelity it supports. */
const DrawerCell: React.FC<{ signal: DeviceSignal }> = ({ signal }) => {
  const { t } = useTranslation();

  if (
    signal.key === DEVICE_SIGNAL_KEYS.SIGNAL_STRENGTH &&
    signal.display.kind === 'segments'
  ) {
    /* The same words the tooltip shows, so a screen reader and a pointer are
     * told the same thing rather than "Signal" and "Signal: Good (-58 dBm)". */
    const strength = signalStrengthText(signal, t);
    const label = t('devices.signals.signal_strength');

    return (
      <SignalStrength
        lit={signal.display.lit}
        of={signal.display.of}
        label={strength ? `${label}: ${strength}` : label}
      />
    );
  }

  if (
    signal.key === DEVICE_SIGNAL_KEYS.BATTERY &&
    signal.value.kind === 'percent'
  ) {
    return (
      <BatteryLevel
        percent={signal.value.value}
        tone={batteryTone(signal.value.value)}
        label={t('devices.signals.units.battery', {
          value: signal.value.value,
        })}
      />
    );
  }

  return (
    <span className="device-card-drawer-icon">
      {getSignalIcon(signal.icon)}
    </span>
  );
};

const batteryTone = (percent: number) =>
  scoreDeviceSignal({
    key: DEVICE_SIGNAL_KEYS.BATTERY,
    severity: { kind: 'percent', value: percent },
  }).tone;

export default DeviceCard;

function DeviceCardTilePreview({ preview }: { preview: DeviceCardPreview }) {
  const { current, previous } = useHeldPrevious(preview, preview.atlasUrl);
  return (
    <>
      {previous && previous.atlasUrl !== current.atlasUrl ? (
        <span
          key={previous.atlasUrl}
          className="device-card-tile-preview"
          style={previewStyle(previous)}
        />
      ) : null}
      <span
        key={current.atlasUrl}
        className="device-card-tile-preview"
        style={previewStyle(current)}
      />
    </>
  );
}

function previewStyle(preview: DeviceCardPreview): React.CSSProperties {
  const { atlasUrl, atlasWidth, atlasHeight, cellSize, x, y } = preview;
  // A relative url() is resolved against the stylesheet, and prod CSS lives
  // in /assets/, so absolutize against the document (and its <base href>).
  const atlasHref = new URL(atlasUrl, document.baseURI).href;
  return {
    '--device-card-atlas': `url(${JSON.stringify(atlasHref)})`,
    '--device-card-atlas-cols': String(atlasWidth / cellSize),
    '--device-card-atlas-rows': String(atlasHeight / cellSize),
    '--device-card-atlas-col': String(x / cellSize),
    '--device-card-atlas-row': String(y / cellSize),
  } as React.CSSProperties;
}
