import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { BoxOrdersDTO } from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useChangeBoxSettings } from '@/hooks/queries/boxOrdersQueries';
import { CatWeightForm } from './CatWeightForm';
import { CatWeightsSection } from './CatWeightsSection';
import { SleepingBoxSetting } from './SleepingBoxSetting';
import { useCatWeightDraft, type BoxCat } from './useCatWeightDraft';
import { useCatWeightText } from './useCatWeightText';
import { isWaiting } from './useWaitText';

interface CatWeightChangeProps {
  deviceId: number;
  cats: readonly [BoxCat, ...BoxCat[]];
  boxCats: readonly BoxCat[];
  label: string;
  quiet?: boolean;
}

const CatWeightChange: React.FC<CatWeightChangeProps> = ({
  deviceId,
  cats,
  boxCats,
  label,
  quiet = false,
}) => {
  const { t } = useTranslation();
  const change = useChangeBoxSettings(deviceId);
  const [isOpen, setIsOpen] = React.useState(false);
  const draft = useCatWeightDraft(cats, boxCats);

  const save = () => {
    const kg = draft.number.take();
    if (kg === null) return;
    change.mutate(
      { [draft.cat.id]: kg },
      { onSuccess: () => setIsOpen(false) },
    );
  };

  return (
    <>
      <Button
        type="button"
        variant={quiet ? 'ghost' : 'outline'}
        onClick={() => {
          change.reset();
          draft.start();
          setIsOpen(true);
        }}
      >
        {label}
      </Button>
      <ConfirmDialog
        open={isOpen}
        title={draft.title}
        confirmLabel={draft.confirmLabel}
        isConfirming={change.isPending}
        onConfirm={save}
        onCancel={() => setIsOpen(false)}
      >
        <CatWeightForm
          draft={draft}
          failure={
            change.error
              ? apiErrorMessage(change.error, t('box_orders.save_error'))
              : undefined
          }
        />
      </ConfirmDialog>
    </>
  );
};

/** What a sleeping box takes each cat to weigh, as of its last check-in. */
export const SleepingCatWeights: React.FC<{
  deviceId: number;
  orders: BoxOrdersDTO;
}> = ({ deviceId, orders }) => {
  const { t } = useTranslation();
  const weightText = useCatWeightText();
  if (orders.cats.length === 0) return null;
  const waiting = isWaiting(orders.settings?.state)
    ? orders.settings?.values
    : undefined;
  const cats = orders.cats.map(({ key, name, kg }) => ({
    id: key,
    name,
    kg,
    waiting: waiting?.[key],
  }));
  const [first, ...others] = cats.filter(({ kg }) => kg !== null);

  return (
    <CatWeightsSection
      correction={
        first && (
          <CatWeightChange
            quiet
            deviceId={deviceId}
            cats={[first, ...others]}
            boxCats={cats}
            label={t('devices.litterbox_page.correct_weight')}
          />
        )
      }
    >
      {cats.map((cat) => (
        <SleepingBoxSetting
          key={cat.id}
          deviceId={deviceId}
          orders={orders}
          setting={cat.id}
          label={cat.name}
          value={cat.kg}
          textOf={weightText}
          readOnly
          hint={
            cat.kg === null
              ? t('devices.litterbox_page.no_weight_help')
              : undefined
          }
        >
          {cat.kg === null && (
            <CatWeightChange
              deviceId={deviceId}
              cats={[cat]}
              boxCats={cats}
              label={t('devices.litterbox_page.set_starting_weight')}
            />
          )}
        </SleepingBoxSetting>
      ))}
    </CatWeightsSection>
  );
};
