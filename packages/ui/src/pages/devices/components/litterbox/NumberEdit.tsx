import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { SettingControl } from 'shared';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { BoxNumberField } from './BoxNumberField';
import { useBoxNumber } from './useBoxNumber';

interface NumberEditProps {
  setting: Pick<SettingControl, 'type' | 'value'>;
  label: string;
  explanation?: string;
  disabled?: boolean;
  isSaving: boolean;
  /** Why the last save failed. */
  failure?: string;
  onOpen: () => void;
  /** Calls `close` once the number is taken. */
  onSave: (value: number, close: () => void) => void;
}

/** A button that asks for one of a box's numbers. */
export const NumberEdit: React.FC<NumberEditProps> = ({
  setting,
  label,
  explanation,
  disabled,
  isSaving,
  failure,
  onOpen,
  onSave,
}) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = React.useState(false);
  const number = useBoxNumber(setting);

  const save = () => {
    const value = number.take();
    if (value !== null) onSave(value, () => setIsOpen(false));
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={() => {
          onOpen();
          number.start();
          setIsOpen(true);
        }}
      >
        {t('common.edit')}
      </Button>
      <ConfirmDialog
        open={isOpen}
        title={label}
        description={explanation}
        confirmLabel={t('common.save')}
        isConfirming={isSaving}
        onConfirm={save}
        onCancel={() => setIsOpen(false)}
      >
        <BoxNumberField label={label} number={number} failure={failure} />
      </ConfirmDialog>
    </>
  );
};
