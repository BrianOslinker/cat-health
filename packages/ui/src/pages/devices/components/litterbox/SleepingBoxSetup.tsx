import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useBoxOrders } from '@/hooks/queries/boxOrdersQueries';
import { useStayAwake } from '@/hooks/queries/stayAwakeQueries';
import { StayAwakeCard } from '../StayAwakeCard';
import { BoxSettingRow } from './BoxSettingRow';
import { SetupFold } from './SetupFold';
import { SleepingBoxSetting } from './SleepingBoxSetting';
import { useSettingText } from './useSettingText';
import './SleepingBoxSetup.css';

interface BoxPageRowProps {
  label: string;
  help: string;
  /** Null while the box sleeps, and its pages with it. */
  href: string | null;
}

/** One of the pages the box serves itself. */
const BoxPageRow: React.FC<BoxPageRowProps> = ({ label, help, href }) => {
  const { t } = useTranslation();
  const open = t('box_setup.open');
  return (
    <BoxSettingRow label={label} value={help}>
      {href === null ? (
        <Button type="button" variant="outline" disabled>
          {open}
        </Button>
      ) : (
        <a
          className="button outline md"
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label={`${open}: ${label}`}
        >
          {open}
          <ExternalLink size={16} aria-hidden="true" />
        </a>
      )}
    </BoxSettingRow>
  );
};

/** Setting up a box that sleeps. Most of it has to wait until it is awake. */
export const SleepingBoxSetup: React.FC<{ deviceId: number }> = ({
  deviceId,
}) => {
  const { t } = useTranslation();
  const settingText = useSettingText();
  const { data: stayAwake } = useStayAwake(deviceId);
  const { data: orders } = useBoxOrders(deviceId);
  const webPage = stayAwake?.webPage ?? null;
  const pageAt = (path: string) => webPage && new URL(path, webPage).href;
  const isOpen = stayAwake !== undefined && stayAwake.state !== 'off';

  const weight = () => {
    if (!orders) return null;
    const { live, current } = orders;
    const kg = live ? live.kg : current.scale_kg;
    const text = settingText({
      type: { kind: 'number', step: 0.01, unit: 'kg' },
      value: kg,
    });
    return live || kg === null
      ? text
      : t('box_setup.at_check_in', { weight: text });
  };

  return (
    <>
      <SetupFold title={t('devices.litterbox_page.setup')} open={isOpen}>
        <div className="sleeping-box-setup">
          <StayAwakeCard deviceId={deviceId} />
          {!webPage && <p>{t('box_setup.needs_awake')}</p>}
          <div>
            {orders && (
              <>
                <BoxSettingRow
                  label={t('box_setup.on_the_scale')}
                  value={weight()}
                />
                <SleepingBoxSetting
                  deviceId={deviceId}
                  orders={orders}
                  setting="box_g"
                  label={t('devices.litterbox_page.empty_box')}
                  value={orders.current.box_g}
                  explanation={t('box_setup.box_explanation')}
                  disabled={!webPage}
                />
                <SleepingBoxSetting
                  deviceId={deviceId}
                  orders={orders}
                  setting="lid_g"
                  label={t('devices.litterbox_page.lid')}
                  value={orders.current.lid_g}
                  explanation={t('box_setup.lid_explanation')}
                  disabled={!webPage}
                />
              </>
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
