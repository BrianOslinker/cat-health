import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  BOX_SETTING_LIMITS,
  type BoxOrdersDTO,
  type BoxSettingKey,
  type ControlValueType,
} from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { Button } from '@/components/ui/Button';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import {
  useBoxOrders,
  useChangeBoxSettings,
} from '@/hooks/queries/boxOrdersQueries';
import { BoxSettingRow } from './BoxSettingRow';
import { NumberEdit } from './NumberEdit';
import { SettingsSection } from './SettingsSection';
import { useSettingText } from './useSettingText';
import { isWaiting, useWaitText } from './useWaitText';

interface SleepingBoxSettingProps {
  deviceId: number;
  orders: BoxOrdersDTO;
  setting: BoxSettingKey;
  label: string;
  value: number | null;
  explanation?: string;
}

/** One number a sleeping box keeps, and what it will become. */
const SleepingBoxSetting: React.FC<SleepingBoxSettingProps> = ({
  deviceId,
  orders,
  setting,
  label,
  value,
  explanation,
}) => {
  const { t } = useTranslation();
  const { formatDateTime } = useFormatters();
  const settingText = useSettingText();
  const waitText = useWaitText();
  const change = useChangeBoxSettings(deviceId);

  const isDays = setting === 'deep_clean_days';
  const type: ControlValueType = {
    kind: 'number',
    ...BOX_SETTING_LIMITS[setting],
    unit: isDays ? undefined : 'kg',
  };
  const textOf = (number: number | null) =>
    isDays && number !== null
      ? t('devices.litterbox_page.every_days', { count: number })
      : settingText({ type, value: number });

  const order = orders.settings;
  const asked = order?.values[setting];
  const waits = asked !== undefined && isWaiting(order?.state);

  const note = () => {
    if (!order || asked === undefined) return undefined;
    if (order.state === 'applied') {
      return t('box_orders.applied', {
        time: formatDateTime(new Date(order.at)),
      });
    }
    if (!waits) return t('box_orders.refused', { value: textOf(asked) });
    return `${t('box_orders.changing', { value: textOf(asked) })} ${waitText(orders, order.state)}`;
  };
  const failure = change.error
    ? apiErrorMessage(change.error, t('box_orders.save_error'))
    : undefined;

  return (
    <BoxSettingRow
      label={label}
      value={textOf(value)}
      note={note()}
      failure={change.variables?.[setting] === null ? failure : undefined}
    >
      {waits && (
        <Button
          type="button"
          variant="outline"
          disabled={change.isPending}
          onClick={() => change.mutate({ [setting]: null })}
        >
          {t('box_orders.take_back')}
        </Button>
      )}
      <NumberEdit
        setting={{ type, value: waits ? asked : value }}
        label={label}
        explanation={explanation}
        isSaving={change.isPending}
        failure={failure}
        onOpen={() => change.reset()}
        onSave={(next, close) =>
          change.mutate({ [setting]: next }, { onSuccess: close })
        }
      />
    </BoxSettingRow>
  );
};

/** What can be set on a box that sleeps, which hears of it when it wakes. */
export const SleepingBoxSettings: React.FC<{ deviceId: number }> = ({
  deviceId,
}) => {
  const { t } = useTranslation();
  const { data: orders } = useBoxOrders(deviceId);
  if (!orders) return null;
  const common = { deviceId, orders };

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
        />
      </SettingsSection>
      {orders.cats.length > 0 && (
        <SettingsSection title={t('devices.litterbox_page.cat_weights')}>
          {orders.cats.map(({ key, name, kg }) => (
            <SleepingBoxSetting
              {...common}
              key={key}
              setting={key}
              label={name}
              value={kg}
              explanation={t('devices.litterbox_page.cat_weight_explanation')}
            />
          ))}
        </SettingsSection>
      )}
    </>
  );
};
