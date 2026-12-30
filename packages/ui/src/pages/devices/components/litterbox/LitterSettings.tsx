import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { DEVICE_SIGNAL_KEYS, type GetDeviceResponseDTO } from 'shared';
import { isOffline } from '@/lib/deviceSignalRanking';
import { BoxCommand } from './BoxCommand';
import { BoxNumberEdit } from './BoxNumberEdit';
import { BoxSettingRow } from './BoxSettingRow';
import {
  DEEP_CLEAN_DAYS,
  FULL_LITTER,
  SET_FULL_LITTER,
} from './litterboxActions';
import { SettingsSection } from './SettingsSection';
import { useSettingText } from './useSettingText';

/** When to change a connected box's litter, and how much it holds. */
export const LitterSettings: React.FC<{ device: GetDeviceResponseDTO }> = ({
  device,
}) => {
  const { t } = useTranslation();
  const settingText = useSettingText();
  const { settings = [], actions = [] } = device.controls ?? {};
  const days = settings.find(DEEP_CLEAN_DAYS);
  const full = settings.find(FULL_LITTER);
  const weighFull = actions.find(SET_FULL_LITTER);
  if (!days && !full && !weighFull) return null;
  const common = {
    deviceId: device.id,
    disabled: isOffline(device.signals ?? []),
  };
  const litterNow = device.signals?.find(
    ({ key }) => key === DEVICE_SIGNAL_KEYS.LITTER_REMAINING,
  )?.value;
  const litter =
    full && litterNow?.kind === 'number' && litterNow.unit === 'kg'
      ? settingText({ type: full.type, value: litterNow.value })
      : null;
  const daysLabel = t('devices.litterbox_page.deep_clean_reminder');
  const fullLabel = t('devices.litterbox_page.full_litter');

  return (
    <SettingsSection title={t('devices.litterbox_page.litter')}>
      {days && (
        <BoxSettingRow
          label={daysLabel}
          value={
            typeof days.value === 'number'
              ? t('devices.litterbox_page.every_days', { count: days.value })
              : settingText(days)
          }
        >
          <BoxNumberEdit {...common} setting={days} label={daysLabel} />
        </BoxSettingRow>
      )}
      {(full || weighFull) && (
        <BoxSettingRow label={fullLabel} value={full && settingText(full)}>
          {full && (
            <BoxNumberEdit {...common} setting={full} label={fullLabel} />
          )}
          {weighFull && (
            <BoxCommand
              {...common}
              action={weighFull}
              label={
                litter
                  ? t('devices.litterbox_page.use_current_litter', {
                      weight: litter,
                    })
                  : t('devices.litterbox_page.weigh_now')
              }
              question={t('devices.litterbox_page.set_full_litter_question')}
              explanation={
                litter
                  ? t('box_setup.litter_now', { weight: litter })
                  : undefined
              }
              confirmLabel={t('devices.litterbox_page.use_as_full')}
            />
          )}
        </BoxSettingRow>
      )}
    </SettingsSection>
  );
};
