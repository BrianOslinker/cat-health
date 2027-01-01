import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  boxKind,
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
import { SectionHeader } from '@/components/ui/SectionHeader';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useBoxOrders } from '@/hooks/queries/boxOrdersQueries';
import { useScaleRepair } from '@/hooks/queries/scaleRepairQueries';
import {
  type DeviceEntities,
  mergeEntityValue,
  readingNamed,
} from '@/lib/deviceEntities';
import { isReading } from '@/lib/deviceEntityDashboard';
import { isOffline, rankLitterboxContents } from '@/lib/deviceSignalRanking';
import {
  beyondCards,
  beyondSignals,
  groupLitterboxEntities,
  type LitterboxGroupId,
} from '@/lib/litterboxEntityGroups';
import { signalStrengthText } from '@/lib/signalQuality';
import { cn } from '@/lib/utils';
import { BatteryHistoryCard } from '../BatteryHistoryCard';
import { ChipTemperatureChart } from './ChipTemperatureChart';
import { CleanCorrections } from './CleanCorrections';
import { LastVisitCard } from './LastVisitCard';
import { LitterboxStatusLine } from './LitterboxStatusLine';
import { LitterCard } from './LitterCard';
import { MissedCleans } from './MissedCleans';
import { useReadingText } from './useReadingText';
import { WeightReminders } from './WeightReminders';
import './LitterboxPage.css';

/** Signals the header, the status line or a card of their own already gives. */
const SHOWN_ELSEWHERE: ReadonlySet<string> = new Set([
  DEVICE_SIGNAL_KEYS.OFFLINE,
  DEVICE_SIGNAL_KEYS.LAST_SEEN,
  DEVICE_SIGNAL_KEYS.SLEEP,
  DEVICE_SIGNAL_KEYS.SCALE_FAULT,
  DEVICE_SIGNAL_KEYS.SCALE_UNSTEADY,
  DEVICE_SIGNAL_KEYS.BASE_UNSTABLE,
  DEVICE_SIGNAL_KEYS.SCALE_MISSED_CHECKS,
]);

const NOT_INSIDE: ReadonlySet<unknown> = new Set([null, '', 'empty']);

interface LitterboxPageProps extends DeviceEntities {
  device: GetDeviceResponseDTO;
}

/** A litter box, connected or asleep on a battery: all read the same way. */
export const LitterboxPage: React.FC<LitterboxPageProps> = ({
  device,
  entities = [],
  sensors,
}) => {
  const { t } = useTranslation();
  const { formatDateTime } = useFormatters();
  const { labelOf, valueOf } = useReadingText();

  const { data: repair } = useScaleRepair(device.id);

  const signals = device.signals ?? [];
  const offline = isOffline(signals);
  const fault = signals.find(
    ({ key }) => key === DEVICE_SIGNAL_KEYS.SCALE_FAULT,
  );
  const unsteady = signals.find(
    ({ key }) => key === DEVICE_SIGNAL_KEYS.SCALE_UNSTEADY,
  );
  const wobbly = signals.find(
    ({ key }) => key === DEVICE_SIGNAL_KEYS.BASE_UNSTABLE,
  );
  const scaleTrouble = fault ?? unsteady ?? wobbly;
  const readings = { entities, sensors };
  const kind = boxKind(device);
  const hasBattery = kind === 'sleeping';
  const isConnected = kind === 'connected';
  // Only this box says over MQTT, as it happens, whether a cat is inside.
  const { data: orders } = useBoxOrders(device.id, isConnected);
  const catInside = isConnected
    ? orders?.live?.cat_inside === true
    : !NOT_INSIDE.has(readingNamed(readings, 'State Machine'));

  const { groups, rest } = groupLitterboxEntities(
    beyondSignals(beyondCards(entities.filter(isReading)), signals),
  );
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

  const rowsOf = (id: LitterboxGroupId) =>
    groups.find((group) => group.id === id)?.entities.map(entityRow) ?? [];
  const scaleRows = rowsOf('scale');
  const boxRows = rowsOf('box');
  const sensorRows = rowsOf('sensors');
  const missedRows = signals
    .filter(({ key }) => key === DEVICE_SIGNAL_KEYS.SCALE_MISSED_CHECKS)
    .map(signalRow);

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
      if (offline) return undefined;
      // The old movements still happened: a repair is no proof of a sound scale.
      return repair?.repaired_at
        ? t('devices.litterbox_page.scale_watching')
        : t('devices.litterbox_page.scale_fine');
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
        ) : unsteady ? (
          t('devices.litterbox_page.scale_status_unsteady')
        ) : (
          t('devices.litterbox_page.scale_status_wobbly')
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
        deviceId={device.id}
        offline={offline}
        lastSeen={device.last_seen}
        scaleFault={fault !== undefined}
        scaleUnsteady={unsteady !== undefined}
        baseUnstable={wobbly !== undefined}
        catInside={catInside}
      />
      {/* A scale in trouble gives no weight worth going by. */}
      {!offline && !scaleTrouble && !catInside && (
        <WeightReminders device={device} readings={readings} />
      )}
      <div className="litterbox-page-row litterbox-page-now">
        <LitterCard signals={signals} stale={offline}>
          <CleanCorrections
            deviceId={device.id}
            actions={device.controls?.actions ?? []}
            readings={readings}
            offline={offline}
            blockedBy={scoopBlockedBy()}
          />
          {hasBattery && <MissedCleans deviceId={device.id} />}
          {isConnected && (
            <MissedCleans
              deviceId={device.id}
              scoopBlockedBy={scoopBlockedBy()}
            />
          )}
        </LitterCard>
        <LastVisitCard deviceId={device.id} />
      </div>
      <div className="litterbox-page-row">
        {hasBattery && <BatteryHistoryCard deviceId={device.id} />}
        <section>
          <SectionHeader size="compact">
            {t('devices.litterbox_page.readings')}
          </SectionHeader>
          <FoldCard>
            <Fold
              title={t('devices.litterbox_page.scale')}
              status={scaleStatus()}
              open={scaleTrouble !== undefined}
            >
              {scaleRows.length === 0 && (
                <p>
                  {fault || unsteady
                    ? t('devices.litterbox_page.scale_fault_detail')
                    : t('devices.litterbox_page.scale_fine_detail')}
                </p>
              )}
              <LabelValueRows rows={[...scaleRows, ...missedRows]} />
            </Fold>
            <Fold title={t('devices.litterbox_page.technical')}>
              <LabelValueRows rows={[...boxRows, ...deviceRows]} />
              {hasBattery && <ChipTemperatureChart deviceId={device.id} />}
            </Fold>
            {sensorRows.length > 0 && (
              <Fold title={t('devices.litterbox_page.sensors')}>
                <LabelValueRows rows={sensorRows} />
              </Fold>
            )}
          </FoldCard>
        </section>
      </div>
    </div>
  );
};
