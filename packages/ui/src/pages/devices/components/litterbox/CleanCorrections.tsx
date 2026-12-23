import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { ActionControl } from 'shared';
import { FoldCard } from '@/components/ui/FoldCard';
import { type DeviceEntities, readingNamed } from '@/lib/deviceEntities';
import { BoxCommand } from './BoxCommand';
import {
  isCleanCorrection,
  RESET_DEEP_CLEAN,
  RESET_SCOOP,
} from './litterboxActions';
import './CleanCorrections.css';

interface CleanCorrectionsProps {
  deviceId: number;
  actions: readonly ActionControl[];
  readings: DeviceEntities;
  offline: boolean;
  /** A visit or a scale fault: what the scale reads now is not the empty box. */
  isUnsettled: boolean;
}

/** Tells the box about a clean it did not notice. */
export const CleanCorrections: React.FC<CleanCorrectionsProps> = ({
  deviceId,
  actions,
  readings,
  offline,
  isUnsettled,
}) => {
  const { t } = useTranslation();
  if (!actions.some(isCleanCorrection)) return null;

  const scoop = actions.find(RESET_SCOOP);
  const deepClean = actions.find(RESET_DEEP_CLEAN);
  const waste = readingNamed(readings, 'Waste Weight');
  const visits = readingNamed(readings, 'Visits since clean');
  const isAtZero =
    typeof waste === 'number' && Math.round(waste) === 0 && visits === 0;
  const due = readingNamed(readings, 'Deep Clean Due');

  return (
    <FoldCard title={t('devices.litterbox_page.corrections')}>
      <div className="clean-corrections">
        <p>{t('devices.litterbox_page.corrections_text')}</p>
        {scoop && (
          <BoxCommand
            deviceId={deviceId}
            action={scoop}
            label={t('devices.litterbox_page.scoop_missed')}
            current={
              isAtZero ? t('devices.litterbox_page.already_zero') : undefined
            }
            question={t('devices.litterbox_page.scoop_question')}
            explanation={t('devices.litterbox_page.scoop_explanation')}
            confirmLabel={t('devices.litterbox_page.scoop_confirm')}
            disabled={offline || isUnsettled || isAtZero}
            proof={{ reading: waste, isDone: () => isAtZero }}
          />
        )}
        {deepClean && (
          <BoxCommand
            deviceId={deviceId}
            action={deepClean}
            label={t('devices.litterbox_page.deep_clean_missed')}
            question={t('devices.litterbox_page.deep_clean_question')}
            explanation={t('devices.litterbox_page.deep_clean_explanation')}
            confirmLabel={t('devices.litterbox_page.deep_clean_confirm')}
            disabled={offline}
            proof={{ reading: due, isDone: (before) => due !== before }}
          />
        )}
      </div>
    </FoldCard>
  );
};
