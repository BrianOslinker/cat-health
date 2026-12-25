import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { BoxOrdersDTO } from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useChangeBoxSettings } from '@/hooks/queries/boxOrdersQueries';
import { CatWeightForm, useCatWeightDraft, type BoxCat } from './CatWeightForm';
import { CatWeightsSection } from './CatWeightsSection';
import { SleepingBoxSetting } from './SleepingBoxSetting';
import { useCatWeightText } from './useCatWeightText';

interface CatWeightChangeProps {
  deviceId: number;
  cats: readonly [BoxCat, ...BoxCat[]];
  label: string;
  question: string;
  quiet?: boolean;
}

const CatWeightChange: React.FC<CatWeightChangeProps> = ({
  deviceId,
  cats,
  label,
  question,
  quiet = false,
}) => {
  const { t } = useTranslation();
  const change = useChangeBoxSettings(deviceId);
  const [isOpen, setIsOpen] = React.useState(false);
  const draft = useCatWeightDraft(cats);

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
        title={question}
        confirmLabel={
          draft.isFarOff
            ? t('devices.litterbox_page.save_anyway')
            : t('common.save')
        }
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
  const cats = orders.cats.map(({ key, name, kg }) => ({ id: key, name, kg }));
  const [first, ...others] = cats.filter(({ kg }) => kg !== null);

  return (
    <CatWeightsSection
      correction={
        first && (
          <CatWeightChange
            quiet
            deviceId={deviceId}
            cats={[first, ...others]}
            label={t('devices.litterbox_page.correct_weight')}
            question={t('devices.litterbox_page.correct_weight')}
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
              label={t('devices.litterbox_page.set_starting_weight')}
              question={t('devices.litterbox_page.set_cat_weight', {
                cat: cat.name,
              })}
            />
          )}
        </SleepingBoxSetting>
      ))}
    </CatWeightsSection>
  );
};
