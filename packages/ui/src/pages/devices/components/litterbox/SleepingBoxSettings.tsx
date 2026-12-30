import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { BOX_SETTING_LIMITS, type BoxOrdersDTO } from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  useBoxOrders,
  useChangeBoxSettings,
} from '@/hooks/queries/boxOrdersQueries';
import { BoxAutoSwitch } from './BoxAutoSwitch';
import { SettingsSection } from './SettingsSection';
import { SleepingBoxSetting } from './SleepingBoxSetting';
import { SleepingCatWeights } from './SleepingCatWeights';
import { useSettingText } from './useSettingText';

const FULL = BOX_SETTING_LIMITS.litter_full_kg;

/** Takes the litter in the box now as full. Only a box that is there can say. */
const WeighFull: React.FC<{ deviceId: number; orders: BoxOrdersDTO }> = ({
  deviceId,
  orders,
}) => {
  const { t } = useTranslation();
  const settingText = useSettingText();
  const change = useChangeBoxSettings(deviceId);
  const [isAsking, setIsAsking] = React.useState(false);

  const litterKg = orders.live?.litter_kg ?? null;
  const canWeigh = litterKg !== null && litterKg >= FULL.min;
  const litter = settingText({
    type: { kind: 'number', step: FULL.step, unit: 'kg' },
    value: litterKg,
  });
  const failure = change.error
    ? apiErrorMessage(change.error, t('box_orders.save_error'))
    : undefined;

  const save = () => {
    if (!canWeigh) return;
    // To the step the box keeps it in.
    const kg = Math.round(litterKg / FULL.step) / Math.round(1 / FULL.step);
    change.mutate(
      { litter_full_kg: kg },
      { onSuccess: () => setIsAsking(false) },
    );
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={!canWeigh}
        onClick={() => {
          change.reset();
          setIsAsking(true);
        }}
      >
        {canWeigh
          ? t('devices.litterbox_page.use_current_litter', { weight: litter })
          : t('devices.litterbox_page.weigh_now')}
      </Button>
      <ConfirmDialog
        open={isAsking}
        title={t('devices.litterbox_page.set_full_litter_question')}
        description={
          failure ??
          (canWeigh
            ? t('box_setup.litter_now', { weight: litter })
            : t('box_setup.not_steady'))
        }
        confirmLabel={t('devices.litterbox_page.use_as_full')}
        isConfirming={change.isPending}
        isBlocked={!canWeigh}
        onConfirm={save}
        onCancel={() => setIsAsking(false)}
      />
    </>
  );
};

/** What can be set on a box on a broker. One that sleeps hears of it when it wakes. */
export const SleepingBoxSettings: React.FC<{ deviceId: number }> = ({
  deviceId,
}) => {
  const { t } = useTranslation();
  const { data: orders } = useBoxOrders(deviceId);
  if (!orders) return null;
  const common = { deviceId, orders };

  const weighHint = () => {
    if (!orders.live) {
      return orders.isAlwaysOn
        ? t('box_setup.weigh_needs_online')
        : t('box_setup.weigh_needs_awake');
    }
    if (orders.live.litter_kg === null) return t('box_setup.not_steady');
    return undefined;
  };

  return (
    <>
      <SettingsSection title={t('devices.litterbox_page.litter')}>
        <SleepingBoxSetting
          {...common}
          setting="deep_clean_days"
          label={t('devices.litterbox_page.deep_clean_reminder')}
          value={orders.current.deep_clean_days}
          explanation={t('box_orders.days_explanation')}
        />
        <SleepingBoxSetting
          {...common}
          setting="litter_full_kg"
          label={t('devices.litterbox_page.full_litter')}
          value={orders.current.litter_full_kg}
          hint={weighHint()}
        >
          <WeighFull {...common} />
        </SleepingBoxSetting>
        <BoxAutoSwitch
          {...common}
          setting="auto_full_litter"
          label={t('box_orders.auto_full_litter')}
          description={t('box_orders.auto_full_litter_help')}
        />
      </SettingsSection>
      <SleepingCatWeights {...common} />
    </>
  );
};
