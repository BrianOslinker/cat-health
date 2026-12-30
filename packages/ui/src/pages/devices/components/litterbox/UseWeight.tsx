import * as React from 'react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

export interface UseWeightProps {
  /** Names the weight, so that it is known before it is used. */
  label: string;
  question: string;
  explanation: string;
  confirmLabel: string;
  disabled?: boolean;
  isSaving: boolean;
  failure?: string;
  onOpen: () => void;
  onSave: (close: () => void) => void;
}

/** Takes a weight the box has measured as one it goes by. */
export const UseWeight: React.FC<UseWeightProps> = ({
  label,
  question,
  explanation,
  confirmLabel,
  disabled,
  isSaving,
  failure,
  onOpen,
  onSave,
}) => {
  const [isAsking, setIsAsking] = React.useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={() => {
          onOpen();
          setIsAsking(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog
        open={isAsking}
        title={question}
        description={failure ?? explanation}
        confirmLabel={confirmLabel}
        isConfirming={isSaving}
        onConfirm={() => onSave(() => setIsAsking(false))}
        onCancel={() => setIsAsking(false)}
      />
    </>
  );
};
