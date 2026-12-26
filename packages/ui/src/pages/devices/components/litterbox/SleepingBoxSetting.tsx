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
import { useChangeBoxSettings } from '@/hooks/queries/boxOrdersQueries';
import { BoxSettingRow } from './BoxSettingRow';
import { NumberEdit } from './NumberEdit';
import { useSettingText } from './useSettingText';
import { isWaiting, useWaitText } from './useWaitText';

const unitOf = (setting: BoxSettingKey) =>
  setting === 'box_g' || setting === 'lid_g' ? 'g' : 'kg';

interface SleepingBoxSettingProps {
  deviceId: number;
  orders: BoxOrdersDTO;
  setting: BoxSettingKey;
  label: string;
  value: number | null;
  explanation?: string;
  /** Said when there is nothing to say about a change. */
  hint?: string;
  disabled?: boolean;
  /** Says a number its own way. */
  textOf?: (number: number | null) => string;
  /** Shows it without a way to type another. */
  readOnly?: boolean;
  /** Another way to set it, next to typing it. */
  children?: React.ReactNode;
}

/** One number a sleeping box keeps, and what it will become. */
export const SleepingBoxSetting: React.FC<SleepingBoxSettingProps> = ({
  deviceId,
  orders,
  setting,
  label,
  value,
  explanation,
  hint,
  disabled,
  textOf: ownText,
  readOnly = false,
  children,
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
    unit: isDays ? undefined : unitOf(setting),
  };
  const textOf = (number: number | null) => {
    if (ownText) return ownText(number);
    return isDays && number !== null
      ? t('devices.litterbox_page.every_days', { count: number })
      : settingText({ type, value: number });
  };

  const order = orders.settings;
  const asked = order?.values[setting];
  const waits = asked !== undefined && isWaiting(order?.state);

  const note = () => {
    if (!order || asked === undefined) return hint;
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
      {!readOnly && (
        <NumberEdit
          setting={{ type, value: waits ? asked : value }}
          label={label}
          explanation={explanation}
          disabled={disabled}
          isSaving={change.isPending}
          failure={failure}
          onOpen={() => change.reset()}
          onSave={(next, close) =>
            change.mutate({ [setting]: next }, { onSuccess: close })
          }
        />
      )}
      {children}
    </BoxSettingRow>
  );
};
