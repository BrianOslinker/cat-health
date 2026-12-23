import * as React from 'react';
import { Navigate, useLocation, useParams } from 'react-router';
import { deviceSettingsPath } from '@/lib/deviceDetailsTabs';

/** Sends a device's former settings address to its Settings tab. */
const DeviceSettingsRedirect: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const { state } = useLocation();
  return <Navigate to={deviceSettingsPath(id)} state={state} replace />;
};

export default DeviceSettingsRedirect;
