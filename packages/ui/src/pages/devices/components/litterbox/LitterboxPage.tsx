import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEVICE_SIGNAL_KEYS,
  type DeviceSignal,
  type EntityDTO,
  type GetDeviceResponseDTO,
} from 'shared';
import { SignalValue } from '@/components/devices/SignalValue';
import { AttentionIcon } from '@/components/ui/AttentionIcon';
import { Fold } from '@/components/ui/Fold';
import { FoldCard } from '@/components/ui/FoldCard';
import {
  LabelValueRows,
  type LabelValueRow,
} from '@/components/ui/LabelValueRows';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import {
  type DeviceEntities,
  mergeEntityValue,
  readingNamed,
} from '@/lib/deviceEntities';
import { isReading } from '@/lib/deviceEntityDashboard';
import { isOffline, rankLitterboxContents } from '@/lib/deviceSignalRanking';
import {
  beyondSignals,
  groupLitterboxEntities,
  type LitterboxGroupId,
} from '@/lib/litterboxEntityGroups';
import { signalStrengthText } from '@/lib/signalQuality';
import type { TranslationKey } from '@/lib/translationKey';
import { cn } from '@/lib/utils';
import { BatteryHistoryCard } from '../BatteryHistoryCard';
import { CleanCorrections } from './CleanCorrections';
import { LastVisitCard } from './LastVisitCard';
import { LitterboxStatusLine } from './LitterboxStatusLine';
import { LitterCard } from './LitterCard';
import { useReadingText } from './useReadingText';
import './LitterboxPage.css';

const GROUP_TITLES: Record<LitterboxGroupId, TranslationKey> = {
  scale: 'devices.litterbox_page.scale',
  cats: 'devices.litterbox_page.cats',
  last_visit: 'devices.litterbox_page.last_visit',
  box: 'devices.litterbox_page.in_the_box',
  sensors: 'devices.litterbox_page.sensors',
};

/** Signals the header, the status line or a card of their own already gives. */
const SHOWN_ELSEWHERE: ReadonlySet<string> = new Set([
  DEVICE_SIGNAL_KEYS.OFFLINE,
  DEVICE_SIGNAL_KEYS.LAST_SEEN,
  DEVICE_SIGNAL_KEYS.SLEEP,
  DEVICE_SIGNAL_KEYS.SCALE_FAULT,
  DEVICE_SIGNAL_KEYS.SCALE_UNSTEADY,
]);

const NOT_INSIDE: ReadonlySet<unknown> = new Set([null, '', 'empty']);

interface LitterboxPageProps extends DeviceEntities {
  device: GetDeviceResponseDTO;
}

/** A litter box, connected or asleep on a battery: both read the same way. */
export const LitterboxPage: React.FC<LitterboxPageProps> = ({
  device,
  entities = [],
  sensors,
}) => {
  const { t } = useTranslation();
  const { formatDateTime } = useFormatters();
  const { labelOf, valueOf } = useReadingText(entities);

  const signals = device.signals ?? [];
  const offline = isOffline(signals);
  const fault = signals.find(
    ({ key }) => key === DEVICE_SIGNAL_KEYS.SCALE_FAULT,
  );
  const unsteady = signals.find(
    ({ key }) => key === DEVICE_SIGNAL_KEYS.SCALE_UNSTEADY,
  );
  const scaleTrouble = fault ?? unsteady;
  const readings = { entities, sensors };
  const catInside = !NOT_INSIDE.has(readingNamed(readings, 'State Machine'));
  const hasBattery = device.provider === 'mqtt';

  const { groups, rest } = groupLitterboxEntities(
    beyondSignals(entities.filter(isReading), signals),
  );
  const scale = groups.find(({ id }) => id === 'scale');
  const inLitterCard = new Set(
    rankLitterboxContents(signals).map(({ signal }) => signal.key),
  );

  const entityRow = (entity: EntityDTO): LabelValueRow => ({
    key: `${entity.type}:${entity.name}`,
    label: labelOf(entity),
    value: valueOf(entity, mergeEntityValue(entity, sensors)),
  });
  const signalRow = (signal: DeviceSignal): LabelValueRow => ({
    key: signal.key,
    label: t(signal.label_key),
    value: signalStrengthText(signal, t) ?? (
      <SignalValue value={signal.value} />
    ),
  });

  const deviceRows: LabelValueRow[] = [
    ...(device.last_seen
      ? [
          {
            key: 'last_seen',
            label: t('devices.litterbox_page.last_check_in'),
            value: formatDateTime(new Date(device.last_seen)),
          },
        ]
      : []),
    ...signals
      .filter(
        ({ key }) =>
          !SHOWN_ELSEWHERE.has(key) &&
          !inLitterCard.has(key) &&
          !(hasBattery && key === DEVICE_SIGNAL_KEYS.BATTERY),
      )
      .map(signalRow),
    ...rest.map(entityRow),
  ];

  const scaleStatus = () => {
    if (!scaleTrouble) {
      return offline ? undefined : t('devices.litterbox_page.scale_fine');
    }
    const tone = fault ? 'now' : 'soon';
    return (
      <span className={cn('scale-status', !offline && ['tone', tone])}>
        {!offline && (
          <AttentionIcon tone={tone} label={t(`devices.attention.${tone}`)} />
        )}
        {/* The status line above says to check the wiring; which sensor, only this does. */}
        {fault ? (
          <SignalValue value={fault.value} />
        ) : (
          t('devices.litterbox_page.scale_status_unsteady')
        )}
      </span>
    );
  };

  const scoopBlockedBy = () => {
    if (fault) return 'fault';
    return catInside ? 'cat' : null;
  };

  return (
    <div className={cn('litterbox-page', offline && 'stale')}>
      <LitterboxStatusLine
        offline={offline}
        lastSeen={device.last_seen}
        scaleFault={fault !== undefined}
        scaleUnsteady={unsteady !== undefined}
        catInside={catInside}
      />
      <div className="litterbox-page-columns">
        <div className="litterbox-page-column">
          <LitterCard signals={signals} stale={offline}>
            <CleanCorrections
              deviceId={device.id}
              actions={device.controls?.actions ?? []}
              readings={readings}
              offline={offline}
              blockedBy={scoopBlockedBy()}
            />
          </LitterCard>
          <LastVisitCard deviceId={device.id} />
        </div>
        <div className="litterbox-page-column">
          {hasBattery && <BatteryHistoryCard deviceId={device.id} />}
          <FoldCard>
            <Fold
              title={t('devices.litterbox_page.scale')}
              status={scaleStatus()}
              open={scaleTrouble !== undefined}
            >
              {scale ? (
                <LabelValueRows rows={scale.entities.map(entityRow)} />
              ) : (
                <p>
                  {scaleTrouble
                    ? t('devices.litterbox_page.scale_fault_detail')
                    : t('devices.litterbox_page.scale_fine_detail')}
                </p>
              )}
            </Fold>
            <Fold title={t('devices.litterbox_page.technical')}>
              <LabelValueRows rows={deviceRows} />
              {groups
                .filter((group) => group !== scale)
                .map(({ id, entities: shown }) => (
                  <React.Fragment key={id}>
                    <h3>{t(GROUP_TITLES[id])}</h3>
                    <LabelValueRows rows={shown.map(entityRow)} />
                  </React.Fragment>
                ))}
            </Fold>
          </FoldCard>
        </div>
      </div>
    </div>
  );
};
