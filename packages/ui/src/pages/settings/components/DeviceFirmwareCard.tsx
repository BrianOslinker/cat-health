import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEVICE_SIGNAL_KEYS,
  type DeviceFirmwareFileDTO,
  type DeviceFirmwareSendDTO,
} from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { FormCard, FormCardBody, FormCardHead } from '@/components/ui/form';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useDevice } from '@/hooks/queries/deviceQueries';
import {
  FIRMWARE_POLL_MS,
  isUpdateWaiting,
  useCancelDeviceFirmwareSend,
  useDeviceFirmware,
  useSendDeviceFirmware,
  useUploadDeviceFirmware,
} from '@/hooks/queries/firmwareQueries';
import { useDueTime } from '@/hooks/useDueTime';
import { deviceInactiveReason } from '@/lib/deviceMonitoring';
import './DeviceFirmwareCard.css';

const MEGABYTE = 1024 * 1024;

/** The build machine's wall clock, to the minute and never converted. */
const buildTime = (builtAt: string) => builtAt.slice(0, 16).replace('T', ' ');

/**
 * When the box will collect a waiting update. A sleeping box names the time it
 * is due; one that is online and names none is awake.
 */
function useCollectSentence(deviceId: number, waiting: boolean) {
  const { t } = useTranslation();
  const { data: device, refetch } = useDevice(deviceId, true, {
    refetchInterval: waiting ? FIRMWARE_POLL_MS : false,
  });
  const sleep = device?.signals?.find(
    (signal) => signal.key === DEVICE_SIGNAL_KEYS.SLEEP,
  );
  const due = useDueTime(sleep?.value);

  const online =
    device?.status === 'online' && deviceInactiveReason(device) === null;
  const sentence = () => {
    if (!online || due?.overdue) return t('device_firmware.collect_next');
    if (due) return t('device_firmware.collect_at', { time: due.time });
    return t('device_firmware.collect_soon');
  };
  return { collect: sentence(), refresh: refetch };
}

function useResultWords() {
  const { t } = useTranslation();
  return ({ state, reason }: DeviceFirmwareSendDTO): string => {
    if (state === 'cancelled') return t('device_firmware.result.cancelled');
    if (!reason) return t(`device_firmware.result.${state}`);
    return t(`device_firmware.result.${state}_reason`, {
      reason: t(`device_firmware.reason.${reason}`),
    });
  };
}

export const DeviceFirmwareCard: React.FC<{ deviceId: number }> = ({
  deviceId,
}) => {
  const { t } = useTranslation();
  const { formatDateTime, formatNumber } = useFormatters();
  const resultWords = useResultWords();
  const { data: firmware, error: loadError } = useDeviceFirmware(deviceId);
  const upload = useUploadDeviceFirmware(deviceId);
  const send = useSendDeviceFirmware(deviceId);
  const cancel = useCancelDeviceFirmwareSend(deviceId);
  const waiting = isUpdateWaiting(firmware);
  const { collect, refresh } = useCollectSentence(deviceId, waiting);
  const picker = React.useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] =
    React.useState<DeviceFirmwareFileDTO | null>(null);

  const busy = upload.isPending || send.isPending || cancel.isPending;

  const status = React.useRef<HTMLDivElement>(null);
  const uploadButton = React.useRef<HTMLButtonElement>(null);
  const failureNote = React.useRef<HTMLDivElement>(null);
  const sendButton = React.useRef<HTMLButtonElement | null>(null);
  const focusNext = React.useRef<React.RefObject<HTMLElement | null>>(null);
  // An action disables or removes the button that had focus. It moves on once
  // the action is over and the dialog is closed.
  React.useEffect(() => {
    if (busy || confirming || !focusNext.current) return;
    focusNext.current.current?.focus();
    focusNext.current = null;
  });

  /** A new action takes the last one's message off the card. */
  const forget = () => {
    upload.reset();
    send.reset();
    cancel.reset();
  };

  const takeFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared so picking the same file again still fires a change.
    event.target.value = '';
    if (!file || busy) return;
    forget();
    upload.mutate(file, {
      onSettled: () => {
        focusNext.current = uploadButton;
      },
    });
  };

  const confirmSend = () => {
    if (!confirming) return;
    forget();
    send.mutate(confirming.id, {
      onSettled: (_, error) => {
        // Focusing the message also scrolls to it, far as it is from the list.
        focusNext.current = error ? failureNote : status;
        setConfirming(null);
      },
    });
  };

  const failure = (): string | null => {
    if (upload.error) {
      return apiErrorMessage(upload.error, t('device_firmware.upload_error'));
    }
    if (send.error) {
      return apiErrorMessage(send.error, t('device_firmware.send_error'));
    }
    if (cancel.error) {
      return apiErrorMessage(cancel.error, t('device_firmware.cancel_error'));
    }
    if (loadError && !firmware) return t('device_firmware.load_error');
    return null;
  };

  const running = firmware?.files.find((file) => file.running);
  const runningLine = () => {
    if (!firmware) return null;
    if (!firmware.running) return t('device_firmware.running_unknown');
    if (!running?.builtAt) {
      return t('device_firmware.running_no_date', { build: firmware.running });
    }
    return t('device_firmware.running', {
      build: firmware.running,
      built: buildTime(running.builtAt),
    });
  };

  const sendLine = (sent: DeviceFirmwareSendDTO) =>
    t('device_firmware.send_line', {
      build: sent.build,
      result: resultWords(sent),
    });
  const sendTime = (sent: DeviceFirmwareSendDTO) =>
    formatDateTime(new Date(sent.finishedAt ?? sent.sentAt));

  const fileDetails = ({ builtAt, size: bytes }: DeviceFirmwareFileDTO) => {
    const size = formatNumber(bytes / MEGABYTE, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    if (!builtAt) return t('device_firmware.file_details_no_date', { size });
    return t('device_firmware.file_details', {
      built: buildTime(builtAt),
      size,
    });
  };

  const [latest, ...earlier] = firmware?.sends ?? [];

  return (
    <FormCard className="device-firmware-card">
      <FormCardHead title={t('device_firmware.title')} />
      <FormCardBody>
        <p className="device-firmware-card-help">{t('device_firmware.help')}</p>
        <p>{runningLine()}</p>

        {/* Always there, so that what appears in it is read out. */}
        <div
          ref={status}
          tabIndex={-1}
          role="status"
          className="device-firmware-card-latest"
        >
          {upload.data ? (
            <p>
              {t('device_firmware.uploaded', {
                build: upload.data.files[0]?.build,
              })}
            </p>
          ) : null}
          {latest ? (
            <>
              <h3>{t('device_firmware.latest')}</h3>
              <p>{sendLine(latest)}</p>
              <p className="device-firmware-card-detail">{sendTime(latest)}</p>
              {latest.state === 'waiting' ? (
                <p>{latest.unseen ? t('device_firmware.unseen') : collect}</p>
              ) : null}
            </>
          ) : null}
        </div>
        {waiting ? (
          <Button
            type="button"
            variant="neutral"
            className="device-firmware-card-action"
            disabled={busy}
            onClick={() => {
              forget();
              cancel.mutate(undefined, {
                onSettled: (_, error) => {
                  focusNext.current = error ? failureNote : status;
                },
              });
            }}
          >
            {t('device_firmware.cancel_send')}
          </Button>
        ) : null}

        <Callout
          ref={failureNote}
          tabIndex={-1}
          tone="error"
          message={failure()}
        />

        <Button
          ref={uploadButton}
          type="button"
          className="device-firmware-card-action"
          disabled={busy}
          aria-busy={upload.isPending}
          onClick={() => picker.current?.click()}
        >
          {upload.isPending
            ? t('device_firmware.uploading')
            : t('device_firmware.upload')}
        </Button>
        <input
          ref={picker}
          type="file"
          accept=".bin"
          aria-label={t('device_firmware.file_label')}
          hidden
          onChange={takeFile}
        />

        {firmware ? (
          <section>
            <h3>{t('device_firmware.files')}</h3>
            {firmware.files.length === 0 ? (
              <p>{t('device_firmware.no_files')}</p>
            ) : (
              <ul>
                {firmware.files.map((file) => (
                  <li key={file.id}>
                    <div className="device-firmware-card-file">
                      <strong>{file.build}</strong>
                      <span className="device-firmware-card-detail">
                        {fileDetails(file)}
                      </span>
                      <span className="device-firmware-card-detail">
                        {file.fileName}
                      </span>
                    </div>
                    {file.running ? (
                      <span className="device-firmware-card-running">
                        {t('device_firmware.file_running')}
                      </span>
                    ) : (
                      <Button
                        type="button"
                        variant="neutral"
                        className="device-firmware-card-action"
                        disabled={busy}
                        aria-label={t('device_firmware.send_aria', {
                          build: file.build,
                        })}
                        onClick={(event) => {
                          sendButton.current = event.currentTarget;
                          // Nothing polls the box's state until a send waits.
                          void refresh();
                          setConfirming(file);
                        }}
                      >
                        {t('device_firmware.send')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {earlier.length > 0 ? (
          <section>
            <h3>{t('device_firmware.earlier')}</h3>
            <ul>
              {earlier.map((sent) => (
                <li key={sent.id}>
                  <div className="device-firmware-card-file">
                    <span>{sendLine(sent)}</span>
                    <span className="device-firmware-card-detail">
                      {sendTime(sent)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </FormCardBody>

      <ConfirmDialog
        open={confirming !== null}
        title={t('device_firmware.confirm_title')}
        description={t('device_firmware.confirm_body', {
          build: confirming?.build,
          collect,
        })}
        confirmLabel={t('device_firmware.send')}
        isConfirming={send.isPending}
        onConfirm={confirmSend}
        onCancel={() => {
          focusNext.current = sendButton;
          setConfirming(null);
        }}
      />
    </FormCard>
  );
};
