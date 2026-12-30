import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ActionControl,
  GetDeviceResponseDTO,
  SettingControl,
} from 'shared';
import { DeviceActions } from '@/components/devices/controls/DeviceActions';
import { DeviceLiveControls } from '@/components/devices/controls/DeviceLiveControls';
import { DeviceProcedures } from '@/components/devices/controls/DeviceProcedures';
import { DeviceSettingsForm } from '@/components/devices/controls/DeviceSettingsForm';
import { ResponsiveTileGrid } from '@/components/layout/ResponsiveTileGrid';
import { useApplyDeviceSettings } from '@/hooks/queries/deviceQueries';
import { deviceConfigSettings } from '@/lib/deviceDetailsTabs';
import { deviceEntities, readingNamed } from '@/lib/deviceEntities';
import { deviceWriteErrorMessage } from '@/lib/deviceControlErrors';
import { isOffline } from '@/lib/deviceSignalRanking';
import { BoxCommand } from './BoxCommand';
import { BoxNumberEdit } from './BoxNumberEdit';
import { BoxNumberField } from './BoxNumberField';
import { BoxSettingRow } from './BoxSettingRow';
import {
  CALIBRATE,
  EMPTY_BOX,
  isUnplaced,
  isUnplacedSetting,
  KNOWN_WEIGHT,
  LID,
  MEASURE_NOISE,
  MEASURED_BOX,
  SET_EMPTY_BOX,
} from './litterboxActions';
import { SetupFold } from './SetupFold';
import { UseMeasuredBox } from './UseMeasuredBox';
import { useBoxNumber } from './useBoxNumber';
import { useSettingText } from './useSettingText';
import './ScaleSetup.css';

/** What the box says once its zero is taken and it waits for the weight. */
const WAITS_FOR_WEIGHT = 'Add weight, press again';

interface CalibrationRowProps {
  deviceId: number;
  disabled: boolean;
  action: ActionControl;
  step: unknown;
  knownWeight: SettingControl | undefined;
}

const CalibrationRow: React.FC<CalibrationRowProps> = ({
  deviceId,
  disabled,
  action,
  step,
  knownWeight,
}) => {
  const { t } = useTranslation();
  const apply = useApplyDeviceSettings(deviceId);
  const weight = useBoxNumber(
    knownWeight ?? { type: { kind: 'number' }, value: null },
  );
  const typed = React.useRef<number | null>(null);
  const isSecondPress = step === WAITS_FOR_WEIGHT;

  /** The box reads the weight at the second press, so it has to be in first. */
  const saveWeight = async () => {
    if (!knownWeight || typed.current === null) return;
    if (typed.current === knownWeight.value) return;
    await apply.mutateAsync({ [knownWeight.key]: typed.current });
  };

  return (
    <BoxSettingRow
      label={t('devices.litterbox_page.calibration')}
      value={typeof step === 'string' ? step : undefined}
    >
      <BoxCommand
        deviceId={deviceId}
        disabled={disabled}
        action={action}
        label={t('devices.litterbox_page.calibrate')}
        question={
          isSecondPress
            ? t('devices.litterbox_page.calibrate_weight_question')
            : t('devices.litterbox_page.calibrate_question')
        }
        explanation={
          isSecondPress
            ? t('devices.litterbox_page.calibrate_weight_explanation')
            : t('devices.litterbox_page.calibrate_explanation')
        }
        confirmLabel={t('devices.controls.continue')}
        onOpen={weight.start}
        isReady={() => {
          if (!knownWeight) return true;
          typed.current = weight.take();
          return typed.current !== null;
        }}
        before={saveWeight}
      >
        {knownWeight && (
          <BoxNumberField
            label={t('devices.litterbox_page.known_weight')}
            number={weight}
          />
        )}
      </BoxCommand>
    </BoxSettingRow>
  );
};

interface ScaleSetupProps {
  device: GetDeviceResponseDTO;
  onDirtyChange: (dirty: boolean) => void;
}

/** Setting up a connected box's scale, and whatever else its firmware offers. */
export const ScaleSetup: React.FC<ScaleSetupProps> = ({
  device,
  onDirtyChange,
}) => {
  const { t } = useTranslation();
  const settingText = useSettingText();
  const apply = useApplyDeviceSettings(device.id);
  const { controls } = device;
  if (!controls) return null;
  const { actions, procedures, settings } = controls;
  const readings = deviceEntities(device);
  const common = {
    deviceId: device.id,
    disabled: isOffline(device.signals ?? []),
  };

  const calibrate = actions.find(CALIBRATE);
  const weighEmpty = actions.find(SET_EMPTY_BOX);
  const noise = actions.find(MEASURE_NOISE);
  const emptyBox = settings.find(EMPTY_BOX);
  const lid = settings.find(LID);
  const live = settings.filter(({ placement }) => placement === 'control');
  const others = actions.filter(isUnplaced);
  const otherSettings = deviceConfigSettings(device).filter(isUnplacedSetting);
  const hasTiles = others.length + procedures.length + live.length > 0;
  const hasRows = calibrate || weighEmpty || noise || emptyBox || lid;
  if (!hasRows && !hasTiles && otherSettings.length === 0) return null;

  const step = readingNamed(readings, 'Calibration Step');
  const measured = readingNamed(readings, MEASURED_BOX);
  const noiseTest = readingNamed(readings, 'Scale Noise Test');
  const emptyLabel = t('devices.litterbox_page.empty_box');
  const lidLabel = t('devices.litterbox_page.lid');

  return (
    <SetupFold
      title={t('devices.litterbox_page.setup')}
      open={step === WAITS_FOR_WEIGHT}
    >
      <div className="scale-setup">
        <div>
          {calibrate && (
            <CalibrationRow
              {...common}
              action={calibrate}
              step={step}
              knownWeight={settings.find(KNOWN_WEIGHT)}
            />
          )}
          {(emptyBox || weighEmpty) && (
            <BoxSettingRow
              label={emptyLabel}
              value={emptyBox && settingText(emptyBox)}
            >
              {emptyBox && (
                <BoxNumberEdit
                  {...common}
                  setting={emptyBox}
                  label={emptyLabel}
                />
              )}
              {emptyBox && (
                <UseMeasuredBox
                  measuredG={typeof measured === 'number' ? measured : null}
                  storedG={
                    typeof emptyBox.value === 'number' ? emptyBox.value : null
                  }
                  disabled={common.disabled}
                  isSaving={apply.isPending}
                  failure={
                    apply.error
                      ? deviceWriteErrorMessage(
                          apply.error,
                          t,
                          t('devices.controls.save_failed'),
                        )
                      : undefined
                  }
                  onOpen={() => apply.reset()}
                  onSave={(grams, close) =>
                    apply.mutate(
                      { [emptyBox.key]: grams },
                      { onSuccess: close },
                    )
                  }
                />
              )}
              {weighEmpty && (
                <BoxCommand
                  {...common}
                  action={weighEmpty}
                  label={t('devices.litterbox_page.weigh_now')}
                  question={t('devices.litterbox_page.set_empty_box_question')}
                  confirmLabel={t('devices.litterbox_page.weigh_now')}
                />
              )}
            </BoxSettingRow>
          )}
          {lid && (
            <BoxSettingRow label={lidLabel} value={settingText(lid)}>
              <BoxNumberEdit {...common} setting={lid} label={lidLabel} />
            </BoxSettingRow>
          )}
          {noise && (
            <BoxSettingRow
              label={t('devices.litterbox_page.noise_test')}
              value={typeof noiseTest === 'string' ? noiseTest : undefined}
            >
              <BoxCommand
                {...common}
                action={noise}
                label={t('devices.litterbox_page.measure')}
                question={t('devices.litterbox_page.measure_noise_question')}
                explanation={t(
                  'devices.litterbox_page.measure_noise_explanation',
                )}
                confirmLabel={t('devices.controls.start')}
              />
            </BoxSettingRow>
          )}
        </div>
        {hasTiles && (
          <ResponsiveTileGrid>
            <DeviceLiveControls deviceId={device.id} settings={live} />
            <DeviceActions deviceId={device.id} actions={others} />
            <DeviceProcedures deviceId={device.id} procedures={procedures} />
          </ResponsiveTileGrid>
        )}
        {otherSettings.length > 0 && (
          <DeviceSettingsForm
            deviceId={device.id}
            settings={otherSettings}
            onDirtyChange={onDirtyChange}
            accountId={device.provider_account_id}
          />
        )}
      </div>
    </SetupFold>
  );
};
