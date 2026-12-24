import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { GetDeviceResponseDTO } from 'shared';
import { DeviceSettingsForm } from '@/components/devices/controls/DeviceSettingsForm';
import {
  CardList,
  CardListContent,
  CardListItem,
} from '@/components/ui/CardList';
import { useProviders } from '@/hooks/queries/deviceQueries';
import { deviceConfigSettings, hasCamera } from '@/lib/deviceDetailsTabs';
import { isMonitoringDevice } from '@/lib/deviceMonitoring';
import { DeviceFirmwareCard } from '@/pages/settings/components/DeviceFirmwareCard';
import { DeviceGeneralForm } from './DeviceGeneralForm';
import FeederSettingsTab from './FeederSettingsTab';
import { LitterboxSetup } from './litterbox/LitterboxSetup';
import { StayAwakeCard } from './StayAwakeCard';
import './DeviceSettingsTab.css';

interface DeviceSettingsTabProps {
  device: GetDeviceResponseDTO;
  onDirtyChange: (dirty: boolean) => void;
  onAddCamera: () => void;
}

/**
 * The device with the settings it last reported. It reports none while it
 * reconnects, as it does after each save, and edits must outlive that.
 */
function useLastReported(device: GetDeviceResponseDTO): GetDeviceResponseDTO {
  const [controls, setControls] = React.useState(device.controls);
  const reports = deviceConfigSettings(device).length > 0;
  if (reports && device.controls !== controls) setControls(device.controls);
  return React.useMemo(
    () => (reports || !controls ? device : { ...device, controls }),
    [controls, device, reports],
  );
}

/** Everything that can be set about a device, in one place. */
const DeviceSettingsTab: React.FC<DeviceSettingsTabProps> = ({
  device,
  onDirtyChange,
  onAddCamera,
}) => {
  const { t } = useTranslation();
  const { data: providers = [] } = useProviders();
  const [generalDirty, setGeneralDirty] = React.useState(false);
  const [ownDirty, setOwnDirty] = React.useState(false);
  const reported = useLastReported(device);
  const ownSettings = React.useMemo(
    () => deviceConfigSettings(reported),
    [reported],
  );

  const isDirty = generalDirty || ownDirty;
  React.useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  const capabilities =
    device.type === 'litterbox'
      ? providers.find(({ name }) => name === device.provider)?.capabilities
      : undefined;

  const own = () => {
    if (device.type === 'feeder') {
      return (
        <FeederSettingsTab device={reported} onDirtyChange={setOwnDirty} />
      );
    }
    if (ownSettings.length === 0) return null;
    return (
      <DeviceSettingsForm
        deviceId={device.id}
        settings={ownSettings}
        onDirtyChange={setOwnDirty}
        accountId={device.provider_account_id}
      />
    );
  };

  return (
    <div className="device-settings-tab">
      <DeviceGeneralForm device={device} onDirtyChange={setGeneralDirty} />
      {capabilities?.supports_visit_rules && (
        <CardList>
          <CardListItem to={`/settings/devices/${device.id}/litterbox-rules`}>
            <CardListContent title={t('litterbox_rules.title')} />
          </CardListItem>
        </CardList>
      )}
      {own()}
      {device.provider === 'esphome' && device.type === 'litterbox' && (
        <LitterboxSetup device={device} />
      )}
      {capabilities?.supports_stay_awake && (
        <StayAwakeCard deviceId={device.id} />
      )}
      {capabilities?.supports_firmware && (
        <DeviceFirmwareCard deviceId={device.id} />
      )}
      {isMonitoringDevice(device) && !hasCamera(device) && (
        <CardList>
          <CardListItem onClick={onAddCamera}>
            <CardListContent
              title={t('camera_link.add')}
              description={t('camera_link.add_help')}
            />
          </CardListItem>
        </CardList>
      )}
    </div>
  );
};

export default DeviceSettingsTab;
