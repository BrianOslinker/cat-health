import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { DEVICE_SIGNAL_KEYS, type DeviceSignal } from 'shared';
import { SignalValue } from '@/components/devices/SignalValue';
import { AttentionIcon } from '@/components/ui/AttentionIcon';
import { Card } from '@/components/ui/Card';
import { DepositPips } from '@/components/ui/DepositPips';
import { LabelValueRows } from '@/components/ui/LabelValueRows';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { signalLabelKey } from '@/lib/attentionLabel';
import {
  rankLitterboxContents,
  type RankedSignal,
} from '@/lib/deviceSignalRanking';
import { cn } from '@/lib/utils';
import { LevelGauge } from '../SignalGauge';
import './LitterCard.css';

interface LitterCardProps {
  signals: readonly DeviceSignal[];
  /** The box is unreachable, so these are its last readings. */
  stale: boolean;
  /** A footnote to the readings. */
  children?: React.ReactNode;
}

/** A generous fill reads a little over 100; past this the reading is in doubt. */
const OVERFULL_PERCENT = 105;

const isOverfull = ({ key, value }: DeviceSignal): boolean =>
  key === DEVICE_SIGNAL_KEYS.LITTER_REMAINING &&
  value.kind === 'number' &&
  (value.percent ?? 0) > OVERFULL_PERCENT;

/** What is in the box, led by whatever is due and otherwise by the litter. */
export const LitterCard: React.FC<LitterCardProps> = ({
  signals,
  stale,
  children,
}) => {
  const { t } = useTranslation();
  const isDoubtful = (signal: DeviceSignal) => !stale && isOverfull(signal);
  const [lead, ...rest] = rankLitterboxContents(signals).map((entry) =>
    isDoubtful(entry.signal) ? { ...entry, tone: 'soon' as const } : entry,
  );

  const toneOf = ({ tone }: RankedSignal) => (stale ? 'stale' : tone);

  const label = (entry: RankedSignal) => (
    <>
      {entry.tone !== 'calm' && !stale && (
        <AttentionIcon
          tone={entry.tone}
          label={t(`devices.attention.${entry.tone}`)}
        />
      )}
      {t(
        isDoubtful(entry.signal)
          ? 'devices.litterbox_page.overfull'
          : signalLabelKey(entry),
      )}
    </>
  );

  const pips = ({ signal }: RankedSignal) =>
    signal.display.kind === 'pips' ? (
      <DepositPips
        pips={signal.display.pips}
        of={signal.display.of}
        label={t(signal.label_key)}
        valueText={t('devices.signals.units.deposits', {
          count: signal.display.pips.length,
        })}
      />
    ) : null;

  return (
    <section className="litter-card">
      <SectionHeader size="compact">
        {t('devices.litterbox_page.litter')}
      </SectionHeader>
      <Card>
        {lead ? (
          <div className={cn('litter-card-lead', 'tone', toneOf(lead))}>
            <p>
              <span className="litter-card-label">{label(lead)}</span>
              <strong>
                <SignalValue value={lead.signal.value} />
              </strong>
            </p>
            <LevelGauge
              display={lead.signal.display}
              tone={toneOf(lead)}
              label={t(lead.signal.label_key)}
            />
            {pips(lead)}
          </div>
        ) : (
          <p className="litter-card-empty">
            {t('devices.signals.no_readings')}
          </p>
        )}
        {signals.some(isDoubtful) && (
          <p className="litter-card-note">
            {t('devices.litterbox_page.overfull_help')}
          </p>
        )}
        <LabelValueRows
          rows={rest.map((entry) => ({
            key: entry.signal.key,
            label: <span className="litter-card-label">{label(entry)}</span>,
            value: (
              <span className={cn('litter-card-value', 'tone', toneOf(entry))}>
                {pips(entry)}
                <span>
                  <SignalValue value={entry.signal.value} />
                </span>
              </span>
            ),
          }))}
        />
        {children}
      </Card>
    </section>
  );
};
