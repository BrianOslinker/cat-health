/* eslint-disable react-refresh/only-export-components -- Registry intentionally colocates private view adapters with resolution logic. */
import * as React from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  DEVICE_SIGNAL_KEYS,
  parseWithSchema,
  SurePetDeviceStateSchema,
  type DeviceSignal,
  type EntityDTO,
  type GetDeviceResponseDTO,
  type SignalValue,
} from 'shared';
import { isOffline } from '@/lib/deviceSignalRanking';
import {
  groupLitterboxEntities,
  litterboxLabel,
  litterboxWord,
  type LitterboxGroupId,
} from '@/lib/litterboxEntityGroups';
import type { TranslationKey } from '@/lib/translationKey';
import { DeviceActions } from '@/components/devices/controls/DeviceActions';
import { BatteryHistoryCard } from './BatteryHistoryCard';
import { LastCheckIn } from './LastCheckIn';
import { DeviceSignalsView } from './DeviceSignalsView';
import { ESPHomeView } from './ESPHomeView';
import { SureFeederView } from './SureFeederView';

export interface DevicePageContext {
  device: GetDeviceResponseDTO;
  entities?: EntityDTO[];
  sensors?: Record<string, unknown>;
}

export type DevicePageComponent = React.ComponentType<DevicePageContext>;

interface DevicePageRegistration {
  id: string;
  provider?: string;
  model?: string;
  type?: GetDeviceResponseDTO['type'];
  component: DevicePageComponent;
}

type DevicePageMatch = 'provider-model' | 'provider-type' | 'provider' | 'type';

const ESPHOME_WATER_BOWL_MODEL = 'CristianChelu.PetBowlMonitor';
const PETLIBRO_FOUNTAIN_MODEL = 'Petlibro.PLWF105';
const pageResolutionOrder: DevicePageMatch[] = [
  'provider-model',
  'provider-type',
  'provider',
  'type',
];

/** Presence and sleep, which the page header already states. */
const PRESENCE_KEYS: ReadonlySet<string> = new Set([
  DEVICE_SIGNAL_KEYS.OFFLINE,
  DEVICE_SIGNAL_KEYS.LAST_SEEN,
  DEVICE_SIGNAL_KEYS.SLEEP,
]);

/**
 * A signal's tiles: one, or one per cell of a split signal, whose readings
 * live in its cells (a dual feeder's two hoppers).
 */
function readingsOf(
  signal: DeviceSignal,
  index: number,
  t: TFunction,
): Array<{ key: string; label: string; value: SignalValue }> {
  const label = t(signal.label_key);
  if (signal.display.kind !== 'split') {
    return [{ key: `${signal.key}-${index}`, label, value: signal.value }];
  }
  return signal.display.cells.map((cell, cellIndex) => ({
    key: `${signal.key}-${index}-${cellIndex}`,
    label: `${label} · ${t(cell.label_key)}`,
    value: cell.value,
  }));
}

/** Any device no provider draws its own view of: its signals, one tile each. */
const SignalsDevicePage: DevicePageComponent = ({ device }) => {
  const { t } = useTranslation();
  const signals = device.signals ?? [];
  const actions = device.controls?.actions ?? [];
  return (
    <DeviceSignalsView
      readings={signals
        .filter((signal) => !PRESENCE_KEYS.has(signal.key))
        .flatMap((signal, index) => readingsOf(signal, index, t))}
      stale={isOffline(signals)}
      emptyMessage={t('devices.signals.no_readings')}
    >
      {actions.length > 0 && (
        <DeviceActions deviceId={device.id} actions={actions} />
      )}
    </DeviceSignalsView>
  );
};

/** A box that sleeps: its last check-in, and its battery over time. */
const BatteryLitterboxPage: DevicePageComponent = (context) => (
  <>
    <LastCheckIn at={context.device.last_seen} />
    <SignalsDevicePage {...context} />
    <BatteryHistoryCard deviceId={context.device.id} />
  </>
);

const ESPHomeDevicePage: DevicePageComponent = ({
  device,
  entities,
  sensors,
}) => {
  return (
    <ESPHomeView
      deviceId={device.id}
      entities={entities ?? []}
      sensors={sensors}
      controls={device.controls}
    />
  );
};

const GROUP_TITLES: Record<LitterboxGroupId, TranslationKey> = {
  box: 'devices.litterbox_page.in_the_box',
  cats: 'devices.litterbox_page.cats',
  last_visit: 'devices.litterbox_page.last_visit',
  scale: 'devices.litterbox_page.scale',
};

/** A connected box: its readings by what they are about, in plain words. */
const ESPHomeLitterboxPage: DevicePageComponent = ({
  device,
  entities,
  sensors,
}) => {
  const { t } = useTranslation();
  const { groups, rest } = React.useMemo(
    () => groupLitterboxEntities(entities ?? []),
    [entities],
  );
  const wordFor = React.useCallback(
    (entity: EntityDTO, value: unknown) => {
      const key = litterboxWord(entity, value);
      return key && t(key);
    },
    [t],
  );
  const labelFor = React.useCallback(
    (entity: EntityDTO) => {
      const label = litterboxLabel(entity, entities ?? []);
      return label && t(label.key, { cat: label.cat });
    },
    [entities, t],
  );
  return (
    <ESPHomeView
      deviceId={device.id}
      sections={groups.map((group) => ({
        title: t(GROUP_TITLES[group.id]),
        entities: group.entities,
      }))}
      entities={rest}
      sensors={sensors}
      controls={device.controls}
      labelFor={labelFor}
      wordFor={wordFor}
    />
  );
};

const SureFeederDevicePage: DevicePageComponent = ({ device }) => {
  const state = parseWithSchema(SurePetDeviceStateSchema, device.state);
  return (
    <SureFeederView
      deviceId={device.id}
      state={state}
      actions={device.controls?.actions ?? []}
      procedures={device.controls?.procedures ?? []}
    />
  );
};

const devicePageRegistry: DevicePageRegistration[] = [
  {
    id: 'esphome-water-bowl-model',
    provider: 'esphome',
    model: ESPHOME_WATER_BOWL_MODEL,
    component: ESPHomeDevicePage,
  },
  {
    id: 'esphome-petlibro-fountain-model',
    provider: 'esphome',
    model: PETLIBRO_FOUNTAIN_MODEL,
    component: ESPHomeDevicePage,
  },
  {
    id: 'esphome-water-fountain-type',
    provider: 'esphome',
    type: 'water_fountain',
    component: ESPHomeDevicePage,
  },
  {
    id: 'esphome-litterbox-type',
    provider: 'esphome',
    type: 'litterbox',
    component: ESPHomeLitterboxPage,
  },
  {
    id: 'esphome-provider-fallback',
    provider: 'esphome',
    component: ESPHomeDevicePage,
  },
  {
    id: 'mqtt-litterbox',
    provider: 'mqtt',
    type: 'litterbox',
    component: BatteryLitterboxPage,
  },
  {
    id: 'surepet-feeder',
    provider: 'surepet',
    type: 'feeder',
    component: SureFeederDevicePage,
  },
];

const registrationMatchesDevice = (
  registration: DevicePageRegistration,
  device: GetDeviceResponseDTO,
  model: string | undefined,
): boolean => {
  if (registration.provider && registration.provider !== device.provider) {
    return false;
  }

  if (registration.model && registration.model !== model) {
    return false;
  }

  if (registration.type && registration.type !== device.type) {
    return false;
  }

  return true;
};

const registrationMatchesResolutionStep = (
  registration: DevicePageRegistration,
  match: DevicePageMatch,
): boolean => {
  switch (match) {
    case 'provider-model':
      return Boolean(registration.provider && registration.model);
    case 'provider-type':
      return Boolean(
        registration.provider && registration.type && !registration.model,
      );
    case 'provider':
      return Boolean(
        registration.provider && !registration.model && !registration.type,
      );
    case 'type':
      return Boolean(
        registration.type && !registration.provider && !registration.model,
      );
  }
};

export const resolveDevicePage = (
  device: GetDeviceResponseDTO,
): DevicePageComponent => {
  const model = device.model ?? undefined;

  for (const match of pageResolutionOrder) {
    const registration = devicePageRegistry.find((candidate) => {
      return (
        registrationMatchesDevice(candidate, device, model) &&
        registrationMatchesResolutionStep(candidate, match)
      );
    });

    if (registration) {
      return registration.component;
    }
  }

  return SignalsDevicePage;
};
