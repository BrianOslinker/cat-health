import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { SettingControl } from 'shared';
import { useApplyDeviceSettings } from '@/hooks/queries/deviceQueries';
import { deviceWriteErrorMessage } from '@/lib/deviceControlErrors';
import { NumberEdit } from './NumberEdit';

interface BoxNumberEditProps {
  deviceId: number;
  setting: SettingControl;
  label: string;
  disabled: boolean;
}

/** Changes a number a connected box keeps, once the box confirms it. */
export const BoxNumberEdit: React.FC<BoxNumberEditProps> = ({
  deviceId,
  setting,
  label,
  disabled,
}) => {
  const { t } = useTranslation();
  const apply = useApplyDeviceSettings(deviceId);

  return (
    <NumberEdit
      setting={setting}
      label={label}
      disabled={disabled}
      isSaving={apply.isPending}
      failure={
        apply.isError
          ? deviceWriteErrorMessage(
              apply.error,
              t,
              t('devices.controls.save_failed'),
            )
          : undefined
      }
      onOpen={() => apply.reset()}
      onSave={(value, close) =>
        apply.mutate({ [setting.key]: value }, { onSuccess: close })
      }
    />
  );
};
