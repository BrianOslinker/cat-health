import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { BoxOrdersDTO } from 'shared';
import { BoxSettingRow } from './BoxSettingRow';
import { SleepingBoxSetting } from './SleepingBoxSetting';
import { useSettingText } from './useSettingText';

interface BoxScaleRowsProps {
  deviceId: number;
  orders: BoxOrdersDTO;
  /** While the box can't be reached. */
  disabled: boolean;
}

/** What stands on the scale, and what of it is not litter. */
export const BoxScaleRows: React.FC<BoxScaleRowsProps> = ({
  deviceId,
  orders,
  disabled,
}) => {
  const { t } = useTranslation();
  const settingText = useSettingText();
  const { live, current } = orders;

  const weight = () => {
    const kg = live ? live.kg : current.scale_kg;
    const text = settingText({
      type: { kind: 'number', step: 0.01, unit: 'kg' },
      value: kg,
    });
    return live || kg === null
      ? text
      : t('box_setup.at_check_in', { weight: text });
  };

  return (
    <>
      <BoxSettingRow label={t('box_setup.on_the_scale')} value={weight()} />
      <SleepingBoxSetting
        deviceId={deviceId}
        orders={orders}
        setting="box_g"
        label={t('devices.litterbox_page.empty_box')}
        value={current.box_g}
        explanation={t('box_setup.box_explanation')}
        disabled={disabled}
      />
      <SleepingBoxSetting
        deviceId={deviceId}
        orders={orders}
        setting="lid_g"
        label={t('devices.litterbox_page.lid')}
        value={current.lid_g}
        explanation={t('box_setup.lid_explanation')}
        disabled={disabled}
      />
    </>
  );
};
