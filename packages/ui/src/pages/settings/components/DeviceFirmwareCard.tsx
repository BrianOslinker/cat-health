import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  boxKind,
  DEVICE_SIGNAL_KEYS,
  type DeviceFirmwareFileDTO,
  type DeviceFirmwareSendDTO,
} from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  FormCard,
  FormCardBody,
  FormCardHead,
  FormField,
  Input,
} from '@/components/ui/form';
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

/** What a version is called: its file's name, without what every file ends in. */
const versionName = (fileName: string) =>
  fileName.replace(/\.bin$/i, '').replace(/\.ota$/i, '');

/** The file under a name of its own, as the server keeps no other label. */
const named = (file: File, name: string) =>
  new File([file], `${name.trim() || versionName(file.name)}.bin`);

const newestOf = (files: readonly DeviceFirmwareFileDTO[]) =>
  files.reduce<DeviceFirmwareFileDTO | undefined>(
    (newest, file) =>
      newest && newest.uploadedAt >= file.uploadedAt ? newest : file,
    undefined,
  );

/** The build machine's wall clock, to the minute and never converted. */
const buildTime = (builtAt: string) => builtAt.slice(0, 16).replace('T', ' ');

/**
 * When the box will collect a waiting update. One that stays connected waits
 * until it is idle. A sleeping box names the time it is due; one that is online
 * and names none is awake.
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
    if (boxKind(device) === 'connected') {
      return t('device_firmware.collect_idle');
    }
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
  const [naming, setNaming] = React.useState<File | null>(null);
  const [name, setName] = React.useState('');
  const nameId = React.useId();

  const busy = upload.isPending || send.isPending || cancel.isPending;

  const status = React.useRef<HTMLDivElement>(null);
  const uploadButton = React.useRef<HTMLButtonElement>(null);
  const failureNote = React.useRef<HTMLDivElement>(null);
  const sendButton = React.useRef<HTMLButtonElement | null>(null);
  const focusNext = React.useRef<React.RefObject<HTMLElement | null>>(null);
  // An action disables or removes the button that had focus. It moves on once
  // the action is over and the dialog is closed.
  React.useEffect(() => {
    if (busy || confirming || naming || !focusNext.current) return;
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
    setName(versionName(file.name));
    setNaming(file);
  };

  const confirmUpload = () => {
    if (!naming) return;
    setNaming(null);
    upload.mutate(named(naming, name), {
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

  const files = firmware?.files ?? [];
  /** A version by its name, or by its build once its file is gone. */
  const nameOf = (build: string) => {
    const file = files.find((candidate) => candidate.build === build);
    return file ? versionName(file.fileName) : build;
  };
  /** The running version, when no file here says what it is. */
  const runningLine = () => {
    if (!firmware || files.some(({ role }) => role === 'running')) return null;
    if (!firmware.running) return t('device_firmware.running_unknown');
    return t('device_firmware.running_no_file', { build: firmware.running });
  };

  const sendLine = (sent: DeviceFirmwareSendDTO) =>
    t('device_firmware.send_line', {
      name: nameOf(sent.build),
      result: resultWords(sent),
    });
  const sendTime = (sent: DeviceFirmwareSendDTO) =>
    formatDateTime(new Date(sent.finishedAt ?? sent.sentAt));

  const fileDetails = ({
    build,
    builtAt,
    size: bytes,
  }: DeviceFirmwareFileDTO) => {
    const size = formatNumber(bytes / MEGABYTE, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    if (!builtAt)
      return t('device_firmware.file_details_no_date', { build, size });
    return t('device_firmware.file_details', {
      build,
      built: buildTime(builtAt),
      size,
    });
  };

  const sends = firmware?.sends ?? [];
  const latest = sends.at(0);
  const hasGoneBack = sends.some(({ state }) => state === 'went_back');
  const uploadedFile = newestOf(upload.data?.files ?? []);

  return (
    <FormCard className="device-firmware-card">
      <FormCardHead title={t('device_firmware.title')} />
      <FormCardBody>
        <p className="device-firmware-card-help">
          {t('device_firmware.help')}{' '}
          {firmware && !hasGoneBack ? t('device_firmware.undo_untried') : null}
        </p>

        {/* Always there, so that what appears in it is read out. */}
        <div
          ref={status}
          tabIndex={-1}
          role="status"
          className="device-firmware-card-latest"
        >
          {uploadedFile ? (
            <p>
              {t('device_firmware.uploaded', {
                name: versionName(uploadedFile.fileName),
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

        {firmware ? (
          <section>
            <h3>{t('device_firmware.versions')}</h3>
            <p>{runningLine()}</p>
            <ul>
              {files.map((file) => (
                <li key={file.id}>
                  <div className="device-firmware-card-file">
                    <span className="device-firmware-card-role">
                      {t(`device_firmware.role.${file.role}`)}
                    </span>
                    <strong>{versionName(file.fileName)}</strong>
                    <span className="device-firmware-card-detail">
                      {fileDetails(file)}
                    </span>
                  </div>
                  {file.role === 'running' ? null : (
                    <Button
                      type="button"
                      variant="neutral"
                      className="device-firmware-card-action"
                      disabled={busy}
                      aria-label={t('device_firmware.send_aria', {
                        name: versionName(file.fileName),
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
          </section>
        ) : null}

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
      </FormCardBody>

      <ConfirmDialog
        open={confirming !== null}
        title={t('device_firmware.confirm_title')}
        description={t('device_firmware.confirm_body', {
          name: confirming ? versionName(confirming.fileName) : '',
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
      <ConfirmDialog
        open={naming !== null}
        title={t('device_firmware.name_title')}
        confirmLabel={t('device_firmware.name_confirm')}
        onConfirm={confirmUpload}
        onCancel={() => {
          focusNext.current = uploadButton;
          setNaming(null);
        }}
      >
        <FormField
          label={t('device_firmware.name_label')}
          hint={t('device_firmware.name_hint')}
          htmlFor={nameId}
        >
          <Input
            id={nameId}
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
      </ConfirmDialog>
    </FormCard>
  );
};
