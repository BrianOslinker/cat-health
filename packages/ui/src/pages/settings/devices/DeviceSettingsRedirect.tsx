import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation, useParams } from 'react-router';
import { deviceSettingsPath } from '@/lib/deviceDetailsTabs';
import { backState } from '@/lib/navigationBack';

/** Sends a device's former settings address to its Settings tab. */
const DeviceSettingsRedirect: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const { t } = useTranslation();
  const { key, state } = useLocation();
  /* Opened directly there is no page to go back to, so Back is told where. */
  const back =
    key === 'default'
      ? backState('/settings/devices', t('navigation.devices'))
      : state;
  return <Navigate to={deviceSettingsPath(id)} state={back} replace />;
};

export default DeviceSettingsRedirect;
