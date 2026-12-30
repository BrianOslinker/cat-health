import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { BoxOrdersDTO } from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { useChangeBoxSettings } from '@/hooks/queries/boxOrdersQueries';
import { BoxAutoSwitch } from './BoxAutoSwitch';
import { BoxSettingRow } from './BoxSettingRow';
import { SleepingBoxSetting } from './SleepingBoxSetting';
import { UseMeasuredBox } from './UseMeasuredBox';
import { useSettingText } from './useSettingText';
import { isWaiting } from './useWaitText';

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
  const change = useChangeBoxSettings(deviceId);
  const { live, current, settings } = orders;
  const coming = isWaiting(settings?.state) ? settings?.values : undefined;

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
      >
        {/* A known number, so unlike weighing it can wait for the box to wake. */}
        <UseMeasuredBox
          measuredG={current.measured_box_g}
          storedG={coming?.box_g ?? current.box_g}
          isSaving={change.isPending}
          failure={
            change.error
              ? apiErrorMessage(change.error, t('box_orders.save_error'))
              : undefined
          }
          onOpen={() => change.reset()}
          onSave={(grams, close) =>
            change.mutate({ box_g: grams }, { onSuccess: close })
          }
        />
      </SleepingBoxSetting>
      <BoxAutoSwitch
        deviceId={deviceId}
        orders={orders}
        setting="auto_box_weight"
        label={t('box_orders.auto_box_weight')}
        description={t('box_orders.auto_box_weight_help')}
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
