import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useBoxOrders } from '@/hooks/queries/boxOrdersQueries';
import { useStayAwake } from '@/hooks/queries/stayAwakeQueries';
import { StayAwakeCard } from '../StayAwakeCard';
import { BoxPageRow } from './BoxPageRow';
import { BoxScaleRows } from './BoxScaleRows';
import { SetupFold } from './SetupFold';
import './SleepingBoxSetup.css';

/** Setting up a box that sleeps. Most of it has to wait until it is awake. */
export const SleepingBoxSetup: React.FC<{ deviceId: number }> = ({
  deviceId,
}) => {
  const { t } = useTranslation();
  const { data: stayAwake } = useStayAwake(deviceId);
  const { data: orders } = useBoxOrders(deviceId);
  const webPage = stayAwake?.webPage ?? null;
  const pageAt = (path: string) => webPage && new URL(path, webPage).href;
  const isOpen = stayAwake !== undefined && stayAwake.state !== 'off';

  return (
    <>
      <SetupFold title={t('devices.litterbox_page.setup')} open={isOpen}>
        <div className="sleeping-box-setup">
          <StayAwakeCard deviceId={deviceId} />
          {!webPage && <p>{t('box_setup.needs_awake')}</p>}
          <div>
            {orders && (
              <BoxScaleRows
                deviceId={deviceId}
                orders={orders}
                disabled={!webPage}
              />
            )}
            <BoxPageRow
              label={t('devices.litterbox_page.calibration')}
              help={t('box_setup.calibration_help')}
              href={pageAt('/calibrate')}
            />
          </div>
        </div>
      </SetupFold>
      <SetupFold title={t('box_setup.advanced')}>
        <div className="sleeping-box-setup">
          {!webPage && <p>{t('box_setup.needs_awake')}</p>}
          <div>
            <BoxPageRow
              label={t('box_setup.diagnostics')}
              help={t('box_setup.diagnostics_help')}
              href={pageAt('/status')}
            />
            <BoxPageRow
              label={t('box_setup.all_settings')}
              help={t('box_setup.all_settings_help')}
              href={pageAt('/?all=1')}
            />
          </div>
        </div>
      </SetupFold>
    </>
  );
};
