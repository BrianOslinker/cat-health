import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { GetDeviceResponseDTO } from 'shared';
import { DeviceActions } from '@/components/devices/controls/DeviceActions';
import { DeviceLiveControls } from '@/components/devices/controls/DeviceLiveControls';
import { DeviceProcedures } from '@/components/devices/controls/DeviceProcedures';
import { ResponsiveTileGrid } from '@/components/layout/ResponsiveTileGrid';
import { Card } from '@/components/ui/Card';
import { FormField, Input } from '@/components/ui/form';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { deviceEntities, readingNamed } from '@/lib/deviceEntities';
import { isOffline } from '@/lib/deviceSignalRanking';
import { catsIn } from '@/lib/litterboxEntityGroups';
import { BoxCommand } from './BoxCommand';
import {
  CALIBRATE,
  isUnplaced,
  MEASURE_NOISE,
  SET_CAT_WEIGHT,
  SET_EMPTY_BOX,
  SET_FULL_LITTER,
} from './litterboxActions';
import { useReadingText } from './useReadingText';
import './LitterboxSetup.css';

/** What the box says once its zero is taken and it waits for the weight. */
const WAITS_FOR_WEIGHT = 'Add weight, press again';

/** The weights the box takes for a cat, in kilos. */
const CAT_KG = { min: 1, max: 20 };

/** Setting a connected box up, and calibrating its scale. */
export const LitterboxSetup: React.FC<{ device: GetDeviceResponseDTO }> = ({
  device,
}) => {
  const { t } = useTranslation();
  const readings = deviceEntities(device);
  const { entities = [] } = readings;
  const { valueOf } = useReadingText(entities);
  const [catKg, setCatKg] = React.useState('');
  const [isInvalid, setIsInvalid] = React.useState(false);
  const inputId = React.useId();

  const { controls } = device;
  if (!controls) return null;
  const { actions, procedures, settings } = controls;
  const live = settings.filter(({ placement }) => placement === 'control');
  const others = actions.filter(isUnplaced);

  const textOf = (name: string) => {
    const entity = entities.find((candidate) => candidate.name === name);
    const value = readingNamed(readings, name);
    return entity && value !== null ? valueOf(entity, value) : undefined;
  };
  const now = (value: string | undefined) =>
    value && t('devices.litterbox_page.now_value', { value });

  const calibrate = actions.find(CALIBRATE);
  const emptyBox = actions.find(SET_EMPTY_BOX);
  const fullLitter = actions.find(SET_FULL_LITTER);
  const noise = actions.find(MEASURE_NOISE);
  const setCatWeight = actions.find(SET_CAT_WEIGHT);
  const isSecondPress =
    readingNamed(readings, 'Calibration Step') === WAITS_FOR_WEIGHT;
  const knownWeight = textOf('Calibration Known Weight') ?? '';
  const common = {
    deviceId: device.id,
    disabled: isOffline(device.signals ?? []),
  };
  const kilos = Number(catKg.replace(',', '.'));

  return (
    <section className="litterbox-setup">
      <SectionHeader>{t('devices.litterbox_page.setup')}</SectionHeader>
      <Card>
        {calibrate && (
          <BoxCommand
            {...common}
            action={calibrate}
            label={t('devices.litterbox_page.calibrate')}
            current={textOf('Calibration Step')}
            question={
              isSecondPress
                ? t('devices.litterbox_page.calibrate_weight_question', {
                    weight: knownWeight,
                  })
                : t('devices.litterbox_page.calibrate_question')
            }
            explanation={
              isSecondPress
                ? t('devices.litterbox_page.calibrate_weight_explanation')
                : t('devices.litterbox_page.calibrate_explanation', {
                    weight: knownWeight,
                  })
            }
            confirmLabel={t('devices.controls.continue')}
          />
        )}
        {emptyBox && (
          <BoxCommand
            {...common}
            action={emptyBox}
            label={t('devices.litterbox_page.set_empty_box')}
            current={now(textOf('Empty Box Weight'))}
            question={t('devices.litterbox_page.set_empty_box_question')}
            confirmLabel={t('devices.litterbox_page.set_weight')}
          />
        )}
        {fullLitter && (
          <BoxCommand
            {...common}
            action={fullLitter}
            label={t('devices.litterbox_page.set_full_litter')}
            current={now(textOf('Full Litter Weight'))}
            question={t('devices.litterbox_page.set_full_litter_question')}
            confirmLabel={t('devices.litterbox_page.set_weight')}
          />
        )}
        {noise && (
          <BoxCommand
            {...common}
            action={noise}
            label={t('devices.litterbox_page.measure_noise')}
            current={textOf('Scale Noise Test')}
            question={t('devices.litterbox_page.measure_noise_question')}
            explanation={t('devices.litterbox_page.measure_noise_explanation')}
            confirmLabel={t('devices.controls.start')}
          />
        )}
        {setCatWeight &&
          catsIn(entities).map((cat, index) => {
            const reading = readingNamed(readings, `${cat} Weight`);
            return (
              <BoxCommand
                {...common}
                key={cat}
                action={setCatWeight}
                label={t('devices.litterbox_page.set_cat_weight', { cat })}
                current={now(textOf(`${cat} Weight`))}
                question={t('devices.litterbox_page.set_cat_weight', { cat })}
                explanation={t('devices.litterbox_page.cat_weight_explanation')}
                confirmLabel={t('devices.litterbox_page.set_weight')}
                /* The box numbers its cats from 1, in the order it lists them. */
                args={{ cat: index + 1, weight: kilos }}
                onOpen={() => {
                  setCatKg('');
                  setIsInvalid(false);
                }}
                isReady={() => {
                  const isValid = kilos >= CAT_KG.min && kilos <= CAT_KG.max;
                  setIsInvalid(!isValid);
                  return isValid;
                }}
                proof={{
                  reading,
                  isDone: () =>
                    typeof reading === 'number' &&
                    Math.abs(reading - kilos) < 0.005,
                }}
              >
                <FormField
                  label={t('devices.litterbox_page.weight_kg')}
                  htmlFor={inputId}
                  error={
                    isInvalid
                      ? t('devices.litterbox_page.cat_weight_invalid', CAT_KG)
                      : undefined
                  }
                >
                  <Input
                    id={inputId}
                    inputMode="decimal"
                    value={catKg}
                    onChange={(event) => setCatKg(event.target.value)}
                  />
                </FormField>
              </BoxCommand>
            );
          })}
      </Card>
      {others.length + procedures.length + live.length > 0 && (
        <ResponsiveTileGrid>
          <DeviceLiveControls deviceId={device.id} settings={live} />
          <DeviceActions deviceId={device.id} actions={others} />
          <DeviceProcedures deviceId={device.id} procedures={procedures} />
        </ResponsiveTileGrid>
      )}
    </section>
  );
};
