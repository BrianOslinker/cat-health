import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useBoxOrders } from '@/hooks/queries/boxOrdersQueries';
import { BoxPageRow } from './BoxPageRow';
import { BoxScaleRows } from './BoxScaleRows';
import { SetupFold } from './SetupFold';
import './SleepingBoxSetup.css';

/** Setting up a box that is always connected over MQTT. */
export const ConnectedBoxSetup: React.FC<{ deviceId: number }> = ({
  deviceId,
}) => {
  const { t } = useTranslation();
  const { data: orders } = useBoxOrders(deviceId);
  if (!orders) return null;
  const { webPage, hasCalibrationPage } = orders;

  return (
    <SetupFold title={t('devices.litterbox_page.setup')}>
      <div className="sleeping-box-setup">
        {!webPage && <p>{t('box_setup.needs_online')}</p>}
        <div>
          <BoxScaleRows
            deviceId={deviceId}
            orders={orders}
            disabled={!webPage}
          />
          {hasCalibrationPage && (
            <BoxPageRow
              label={t('devices.litterbox_page.calibration')}
              help={t('box_setup.calibration_help')}
              href={webPage && new URL('/calibrate', webPage).href}
            />
          )}
          <BoxPageRow
            label={t('box_setup.own_page')}
            help={t('box_setup.own_page_help')}
            href={webPage}
          />
        </div>
      </div>
    </SetupFold>
  );
};
