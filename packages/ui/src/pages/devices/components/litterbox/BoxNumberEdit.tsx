import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { SettingControl } from 'shared';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useApplyDeviceSettings } from '@/hooks/queries/deviceQueries';
import { deviceWriteErrorMessage } from '@/lib/deviceControlErrors';
import { BoxNumberField } from './BoxNumberField';
import { useBoxNumber } from './useBoxNumber';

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
  const [isOpen, setIsOpen] = React.useState(false);
  const number = useBoxNumber(setting);

  const save = () => {
    const value = number.take();
    if (value === null) return;
    apply.mutate(
      { [setting.key]: value },
      { onSuccess: () => setIsOpen(false) },
    );
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={() => {
          apply.reset();
          number.start();
          setIsOpen(true);
        }}
      >
        {t('common.edit')}
      </Button>
      <ConfirmDialog
        open={isOpen}
        title={label}
        confirmLabel={t('common.save')}
        isConfirming={apply.isPending}
        onConfirm={save}
        onCancel={() => setIsOpen(false)}
      >
        <BoxNumberField
          label={label}
          number={number}
          failure={
            apply.isError
              ? deviceWriteErrorMessage(
                  apply.error,
                  t,
                  t('devices.controls.save_failed'),
                )
              : undefined
          }
        />
      </ConfirmDialog>
    </>
  );
};
