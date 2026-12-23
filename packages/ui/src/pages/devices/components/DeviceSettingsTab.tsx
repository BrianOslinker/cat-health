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
import { deviceConfigSettings } from '@/lib/deviceDetailsTabs';
import { DeviceFirmwareCard } from '@/pages/settings/components/DeviceFirmwareCard';
import { DeviceGeneralForm } from './DeviceGeneralForm';
import FeederSettingsTab from './FeederSettingsTab';
import './DeviceSettingsTab.css';

interface DeviceSettingsTabProps {
  device: GetDeviceResponseDTO;
  onDirtyChange: (dirty: boolean) => void;
}

/** Everything that can be set about a device, in one place. */
const DeviceSettingsTab: React.FC<DeviceSettingsTabProps> = ({
  device,
  onDirtyChange,
}) => {
  const { t } = useTranslation();
  const { data: providers = [] } = useProviders();
  const [generalDirty, setGeneralDirty] = React.useState(false);
  const [ownDirty, setOwnDirty] = React.useState(false);
  const ownSettings = React.useMemo(
    () => deviceConfigSettings(device),
    [device],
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
      return <FeederSettingsTab device={device} onDirtyChange={setOwnDirty} />;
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
      {capabilities?.supports_firmware && (
        <DeviceFirmwareCard deviceId={device.id} />
      )}
    </div>
  );
};

export default DeviceSettingsTab;
