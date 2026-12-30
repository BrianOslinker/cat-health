import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { BoxOrdersDTO } from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { Switch } from '@/components/ui/Switch';
import { useChangeBoxSettings } from '@/hooks/queries/boxOrdersQueries';
import { BoxSettingRow } from './BoxSettingRow';
import { isWaiting } from './useWaitText';

type AutoSetting = 'auto_box_weight' | 'auto_full_litter';

interface BoxAutoSwitchProps {
  deviceId: number;
  orders: BoxOrdersDTO;
  setting: AutoSetting;
  label: string;
  description: string;
  disabled?: boolean;
}

/** Toggles an automatic weight update on a box whose firmware supports it. */
export const BoxAutoSwitch: React.FC<BoxAutoSwitchProps> = ({
  deviceId,
  orders,
  setting,
  label,
  description,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const change = useChangeBoxSettings(deviceId);
  const descId = React.useId();

  const current = orders.current[setting];
  if (current === null) return null;

  const coming = isWaiting(orders.settings?.state)
    ? orders.settings?.values[setting]
    : undefined;
  const shown = coming ?? current;
  const checked = change.isPending
    ? (change.variables[setting] ?? shown)
    : shown;

  const failure = change.error
    ? apiErrorMessage(change.error, t('box_orders.save_error'))
    : undefined;

  return (
    <BoxSettingRow
      label={label}
      value={<span id={descId}>{description}</span>}
      failure={failure}
    >
      <Switch
        checked={checked}
        disabled={disabled || change.isPending}
        aria-label={label}
        aria-describedby={descId}
        onCheckedChange={(on) => change.mutate({ [setting]: on })}
      />
    </BoxSettingRow>
  );
};
