import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  BOX_SETTING_LIMITS,
  type ActionControl,
  type ControlValueType,
  type GetDeviceResponseDTO,
} from 'shared';
import {
  type DeviceEntities,
  deviceEntities,
  readingNamed,
} from '@/lib/deviceEntities';
import { isOffline } from '@/lib/deviceSignalRanking';
import { catsIn } from '@/lib/litterboxEntityGroups';
import { BoxCommand } from './BoxCommand';
import { BoxNumberField } from './BoxNumberField';
import { BoxSettingRow } from './BoxSettingRow';
import { SET_CAT_WEIGHT } from './litterboxActions';
import { SettingsSection } from './SettingsSection';
import { useBoxNumber } from './useBoxNumber';
import { useReadingText } from './useReadingText';

/** The weights the box takes for a cat. */
const CAT_KG: ControlValueType = {
  kind: 'number',
  ...BOX_SETTING_LIMITS.cat1_kg,
  unit: 'kg',
};

interface CatWeightRowProps {
  deviceId: number;
  disabled: boolean;
  action: ActionControl;
  readings: DeviceEntities;
  cat: string;
  /** The box numbers its cats from 1, in the order it lists them. */
  number: number;
}

const CatWeightRow: React.FC<CatWeightRowProps> = ({
  deviceId,
  disabled,
  action,
  readings,
  cat,
  number,
}) => {
  const { t } = useTranslation();
  const { valueOf } = useReadingText();
  const name = `${cat} Weight`;
  const reading = readingNamed(readings, name);
  const entity = readings.entities?.find(
    (candidate) => candidate.name === name,
  );
  const weight = useBoxNumber({ type: CAT_KG, value: reading });
  const kilos = Number(weight.text.replace(',', '.'));

  return (
    <BoxSettingRow label={cat} value={entity && valueOf(entity, reading)}>
      <BoxCommand
        deviceId={deviceId}
        disabled={disabled}
        action={action}
        label={t('common.edit')}
        question={t('devices.litterbox_page.set_cat_weight', { cat })}
        explanation={t('devices.litterbox_page.cat_weight_explanation')}
        confirmLabel={t('common.save')}
        args={{ cat: number, weight: kilos }}
        onOpen={weight.start}
        isReady={() => weight.take() !== null}
        proof={{
          reading,
          isDone: () =>
            typeof reading === 'number' && Math.abs(reading - kilos) < 0.005,
        }}
      >
        <BoxNumberField
          label={t('devices.litterbox_page.weight')}
          number={weight}
        />
      </BoxCommand>
    </BoxSettingRow>
  );
};

/** What each cat weighs, by which a connected box tells them apart. */
export const CatWeightSettings: React.FC<{ device: GetDeviceResponseDTO }> = ({
  device,
}) => {
  const { t } = useTranslation();
  const readings = deviceEntities(device);
  const cats = catsIn(readings.entities ?? []);
  const action = device.controls?.actions.find(SET_CAT_WEIGHT);
  if (!action || cats.length === 0) return null;

  return (
    <SettingsSection title={t('devices.litterbox_page.cat_weights')}>
      {cats.map((cat, index) => (
        <CatWeightRow
          key={cat}
          deviceId={device.id}
          disabled={isOffline(device.signals ?? [])}
          action={action}
          readings={readings}
          cat={cat}
          number={index + 1}
        />
      ))}
    </SettingsSection>
  );
};
