import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { ActionControl, RunDeviceActionRequestDTO } from 'shared';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useRunDeviceAction } from '@/hooks/queries/deviceQueries';
import { deviceWriteErrorMessage } from '@/lib/deviceControlErrors';
import './BoxCommand.css';

/** The box waits up to 10 s for stillness before it acts or gives up. */
const ANSWER_WAIT_MS = 20_000;

type Phase =
  | { kind: 'idle' }
  | { kind: 'sending'; before: unknown }
  | { kind: 'sent' }
  | { kind: 'done' }
  | { kind: 'ignored' }
  | { kind: 'failed'; message: string };

interface BoxCommandProps {
  deviceId: number;
  action: ActionControl;
  label: string;
  /** What the command changes, as it stands. */
  current?: React.ReactNode;
  question: string;
  /** What it was asked for, to name in what came of it. */
  subject?: string;
  explanation?: string;
  confirmLabel: string;
  args?: RunDeviceActionRequestDTO;
  /** Whether the question may be answered yes; it stays open otherwise. */
  isReady?: () => boolean;
  onOpen?: () => void;
  /** What the box has to be told first; the command is not sent if it fails. */
  before?: () => Promise<unknown>;
  disabled: boolean;
  /** Draws the button as a link, for what is seldom needed. */
  quiet?: boolean;
  /**
   * The reading that shows the box did as asked, since it ignores a press while
   * it moves and says nothing. Without one, the command only reports being sent.
   */
  proof?: { reading: unknown; isDone: (before: unknown) => boolean };
  /** More of the question, such as a value to give. */
  children?: React.ReactNode;
}

/** One thing to ask of a box: a button, a question, and what came of it. */
export const BoxCommand: React.FC<BoxCommandProps> = ({
  deviceId,
  action,
  label,
  current,
  question,
  subject,
  explanation,
  confirmLabel,
  args = {},
  isReady = () => true,
  onOpen,
  before = () => Promise.resolve(),
  disabled,
  quiet = false,
  proof,
  children,
}) => {
  const { t } = useTranslation();
  const run = useRunDeviceAction(deviceId);
  const [isAsking, setIsAsking] = React.useState(false);
  const [phase, setPhase] = React.useState<Phase>({ kind: 'idle' });
  // Kept from when it was sent, since another may be picked before the answer is read.
  const [sentFor, setSentFor] = React.useState<string>();
  const isSending = phase.kind === 'sending';

  if (phase.kind === 'sending' && proof?.isDone(phase.before)) {
    setPhase({ kind: 'done' });
  }

  React.useEffect(() => {
    if (!isSending) return;
    const overdue = setTimeout(
      () => setPhase({ kind: 'ignored' }),
      ANSWER_WAIT_MS,
    );
    return () => clearTimeout(overdue);
  }, [isSending]);

  const send = () => {
    if (!isReady()) return;
    setIsAsking(false);
    setSentFor(subject);
    setPhase({ kind: 'sending', before: proof?.reading });
    before()
      .then(() => run.mutateAsync({ key: action.key, args }))
      .then(() => {
        if (!proof) setPhase({ kind: 'sent' });
      })
      .catch((error: unknown) =>
        setPhase({
          kind: 'failed',
          message: deviceWriteErrorMessage(
            error,
            t,
            t('devices.controls.run_failed'),
          ),
        }),
      );
  };

  const named = (outcome: string) =>
    sentFor ? `${sentFor}: ${outcome}` : outcome;

  const outcome = () => {
    switch (phase.kind) {
      case 'idle':
      case 'failed':
        return null;
      case 'sending':
        return named(t('devices.controls.pending'));
      case 'sent':
        return named(t('devices.litterbox_page.command_sent'));
      case 'done':
        return named(t('devices.litterbox_page.command_done'));
      case 'ignored':
        return (
          <Callout
            tone="warning"
            message={named(t('devices.litterbox_page.command_ignored'))}
          />
        );
    }
  };

  return (
    <div className="box-command">
      <Button
        type="button"
        variant={quiet ? 'ghost' : 'outline'}
        disabled={disabled || !action.available || isSending}
        onClick={() => {
          onOpen?.();
          setIsAsking(true);
        }}
      >
        {label}
      </Button>
      {current && <span className="box-command-current">{current}</span>}
      <div className="box-command-outcome" role="status">
        {outcome()}
      </div>
      {phase.kind === 'failed' && (
        <Callout tone="error" message={named(phase.message)} />
      )}
      <ConfirmDialog
        open={isAsking}
        title={question}
        description={explanation}
        confirmLabel={confirmLabel}
        onConfirm={send}
        onCancel={() => setIsAsking(false)}
      >
        {children}
      </ConfirmDialog>
    </div>
  );
};
