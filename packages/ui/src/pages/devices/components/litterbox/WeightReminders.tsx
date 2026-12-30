import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  BOX_SETTING_LIMITS,
  boxKind,
  DEVICE_SIGNAL_KEYS,
  type GetDeviceResponseDTO,
} from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import {
  useBoxOrders,
  useChangeBoxSettings,
} from '@/hooks/queries/boxOrdersQueries';
import { useApplyDeviceSettings } from '@/hooks/queries/deviceQueries';
import { emptyBoxChange, litterOverFull } from '@/lib/boxWeightReminders';
import { type DeviceEntities, readingNamed } from '@/lib/deviceEntities';
import { deviceWriteErrorMessage } from '@/lib/deviceControlErrors';
import { EMPTY_BOX, FULL_LITTER, MEASURED_BOX } from './litterboxActions';
import { UseMeasuredBox } from './UseMeasuredBox';
import { useSettingText } from './useSettingText';
import { UseWeight } from './UseWeight';
import { isWaiting } from './useWaitText';

type Weights = { box_g: number } | { litter_full_kg: number };
type Reminder = 'empty_box' | 'full_litter';

const FULL_STEP = BOX_SETTING_LIMITS.litter_full_kg.step;
const numberOr = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * The weights a reminder was dismissed at. This browser alone keeps them; one
 * that refuses to only does so until the page is left.
 */
function useDismissed(deviceId: number) {
  const keyOf = (what: Reminder) => `weight-reminder:${deviceId}:${what}`;
  const [here, setHere] = React.useState<Partial<Record<Reminder, number>>>({});
  return {
    at: (what: Reminder): number | null => {
      if (here[what] !== undefined) return here[what];
      try {
        const kept = window.localStorage.getItem(keyOf(what));
        return kept === null ? null : numberOr(Number(kept));
      } catch {
        return null;
      }
    },
    dismiss: (what: Reminder, grams: number) => {
      setHere((before) => ({ ...before, [what]: grams }));
      try {
        window.localStorage.setItem(keyOf(what), String(grams));
      } catch {
        // Nothing lost but the memory of it.
      }
    },
  };
}

/** What the box goes by, and how to change it, however it is connected. */
function useWeights(device: GetDeviceResponseDTO, readings: DeviceEntities) {
  const { t } = useTranslation();
  const isDirect = boxKind(device) === 'direct';
  const { data: orders } = useBoxOrders(device.id, !isDirect);
  const change = useChangeBoxSettings(device.id);
  const apply = useApplyDeviceSettings(device.id);
  const litterNow = device.signals?.find(
    ({ key }) => key === DEVICE_SIGNAL_KEYS.LITTER_REMAINING,
  )?.value;
  const litterKg =
    litterNow?.kind === 'number' && litterNow.unit === 'kg'
      ? litterNow.value
      : null;

  if (isDirect) {
    const settings = device.controls?.settings ?? [];
    const box = settings.find(EMPTY_BOX);
    const full = settings.find(FULL_LITTER);
    return {
      litterKg,
      measuredG: box ? numberOr(readingNamed(readings, MEASURED_BOX)) : null,
      boxG: numberOr(box?.value),
      fullKg: numberOr(full?.value),
      autoBoxWeight: false,
      autoFullLitter: false,
      isSaving: apply.isPending,
      failure: apply.error
        ? deviceWriteErrorMessage(
            apply.error,
            t,
            t('devices.controls.save_failed'),
          )
        : undefined,
      reset: () => apply.reset(),
      save: (weights: Weights, close: () => void) => {
        const setting = 'box_g' in weights ? box : full;
        const [value] = Object.values(weights);
        if (!setting) return;
        apply.mutate({ [setting.key]: value }, { onSuccess: close });
      },
    };
  }

  const order = orders?.settings;
  const coming = order && isWaiting(order.state) ? order.values : {};
  const current = orders?.current;
  return {
    litterKg,
    measuredG: current?.measured_box_g ?? null,
    boxG: coming.box_g ?? current?.box_g ?? null,
    fullKg: coming.litter_full_kg ?? current?.litter_full_kg ?? null,
    autoBoxWeight: coming.auto_box_weight ?? current?.auto_box_weight === true,
    autoFullLitter:
      coming.auto_full_litter ?? current?.auto_full_litter === true,
    isSaving: change.isPending,
    failure: change.error
      ? apiErrorMessage(change.error, t('box_orders.save_error'))
      : undefined,
    reset: () => change.reset(),
    save: (weights: Weights, close: () => void) =>
      change.mutate(weights, { onSuccess: close }),
  };
}

interface WeightRemindersProps {
  device: GetDeviceResponseDTO;
  readings: DeviceEntities;
}

/** Asks about a weight the box goes by, once what it measures says otherwise. */
export const WeightReminders: React.FC<WeightRemindersProps> = ({
  device,
  readings,
}) => {
  const { t } = useTranslation();
  const settingText = useSettingText();
  const weights = useWeights(device, readings);
  const dismissed = useDismissed(device.id);
  const { litterKg, fullKg, measuredG, boxG, isSaving, failure } = weights;
  const common = { isSaving, failure, onOpen: weights.reset };

  const inGrams = (value: number) =>
    settingText({ type: { kind: 'number', step: 1, unit: 'g' }, value });
  const inKilos = (value: number) =>
    settingText({
      type: { kind: 'number', step: FULL_STEP, unit: 'kg' },
      value,
    });
  const notNow = (what: Reminder, grams: number) => (
    <Button
      type="button"
      variant="ghost"
      onClick={() => dismissed.dismiss(what, grams)}
    >
      {t('box_weights.not_now')}
    </Button>
  );

  const changeG = weights.autoBoxWeight
    ? null
    : emptyBoxChange(measuredG, boxG, dismissed.at('empty_box'));
  const litterG = litterKg === null ? null : Math.round(litterKg * 1000);
  const overG = weights.autoFullLitter
    ? null
    : litterOverFull(
        litterG,
        fullKg === null ? null : Math.round(fullKg * 1000),
        dismissed.at('full_litter'),
      );
  const newFullKg =
    litterKg === null
      ? 0
      : Math.round(litterKg / FULL_STEP) / Math.round(1 / FULL_STEP);

  return (
    <>
      {changeG !== null && measuredG !== null && (
        <Callout
          tone="info"
          actions={
            <>
              <UseMeasuredBox
                {...common}
                measuredG={measuredG}
                storedG={boxG}
                onSave={(grams, close) => weights.save({ box_g: grams }, close)}
              />
              {notNow('empty_box', measuredG)}
            </>
          }
        >
          {t(
            changeG > 0 ? 'box_weights.box_heavier' : 'box_weights.box_lighter',
            { difference: inGrams(Math.abs(changeG)) },
          )}
        </Callout>
      )}
      {overG !== null && litterG !== null && (
        <Callout
          tone="info"
          actions={
            <>
              <UseWeight
                {...common}
                label={t('devices.litterbox_page.use_current_litter', {
                  weight: inKilos(newFullKg),
                })}
                question={t('devices.litterbox_page.set_full_litter_question')}
                explanation={t('box_setup.litter_now', {
                  weight: inKilos(newFullKg),
                })}
                confirmLabel={t('devices.litterbox_page.use_as_full')}
                onSave={(close) =>
                  weights.save({ litter_full_kg: newFullKg }, close)
                }
              />
              {notNow('full_litter', litterG)}
            </>
          }
        >
          {t('box_weights.over_full', { difference: inGrams(overG) })}
        </Callout>
      )}
    </>
  );
};
