import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { UNSTEADY_SCALE_MOVEMENTS } from 'shared';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import {
  useScaleRepair,
  useSetScaleRepaired,
} from '@/hooks/queries/scaleRepairQueries';

interface ScaleRepairProps {
  deviceId: number;
  scaleUnsteady: boolean;
}

/** The warning of an unsteady scale, or, for a while after a repair, that it was cleared. */
export const ScaleRepair: React.FC<ScaleRepairProps> = ({
  deviceId,
  scaleUnsteady,
}) => {
  const { t } = useTranslation();
  const { formatTime } = useFormatters();
  const { data: repair } = useScaleRepair(deviceId);
  const setRepaired = useSetScaleRepaired(deviceId);
  const [isAsking, setIsAsking] = React.useState(false);

  const failure = setRepaired.isError && (
    <Callout message={t('devices.litterbox_page.scale_repaired_failed')} />
  );

  if (scaleUnsteady) {
    return (
      <>
        <Callout
          tone="warning"
          actions={
            <Button
              type="button"
              variant="outline"
              disabled={setRepaired.isPending}
              onClick={() => setIsAsking(true)}
            >
              {t('devices.litterbox_page.scale_repaired')}
            </Button>
          }
        >
          {t('devices.litterbox_page.scale_unsteady')}
        </Callout>
        {failure}
        <ConfirmDialog
          open={isAsking}
          title={t('devices.litterbox_page.scale_repaired_question')}
          description={t('devices.litterbox_page.scale_repaired_explanation', {
            movements: UNSTEADY_SCALE_MOVEMENTS,
          })}
          confirmLabel={t('devices.litterbox_page.scale_repaired_confirm')}
          onConfirm={() => {
            setIsAsking(false);
            setRepaired.mutate(true);
          }}
          onCancel={() => setIsAsking(false)}
        />
      </>
    );
  }

  if (!repair?.repaired_at) return null;
  return (
    <>
      <Callout
        tone="info"
        actions={
          <Button
            type="button"
            variant="outline"
            disabled={setRepaired.isPending}
            onClick={() => setRepaired.mutate(false)}
          >
            {t('devices.litterbox_page.scale_repaired_undo')}
          </Button>
        }
      >
        {t('devices.litterbox_page.scale_repaired_at', {
          time: formatTime(new Date(repair.repaired_at)),
        })}
      </Callout>
      {failure}
    </>
  );
};
