import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { ActionControl, GetDeviceResponseDTO } from 'shared';
import { deviceEntities, readingNamed } from '@/lib/deviceEntities';
import { isOffline } from '@/lib/deviceSignalRanking';
import { catsIn } from '@/lib/litterboxEntityGroups';
import { BoxCommand } from './BoxCommand';
import { BoxSettingRow } from './BoxSettingRow';
import { CatWeightForm, useCatWeightDraft, type BoxCat } from './CatWeightForm';
import { CatWeightsSection } from './CatWeightsSection';
import { SET_CAT_WEIGHT } from './litterboxActions';
import { useCatWeightText } from './useCatWeightText';

interface CatWeightCommandProps {
  deviceId: number;
  disabled: boolean;
  action: ActionControl;
  cats: readonly [BoxCat, ...BoxCat[]];
  label: string;
  question: string;
  quiet?: boolean;
}

const CatWeightCommand: React.FC<CatWeightCommandProps> = ({
  cats,
  ...command
}) => {
  const { t } = useTranslation();
  const draft = useCatWeightDraft(cats);
  const { cat, number, kilos, isFarOff } = draft;

  return (
    <BoxCommand
      {...command}
      confirmLabel={
        isFarOff ? t('devices.litterbox_page.save_anyway') : t('common.save')
      }
      args={{ cat: Number(cat.id), weight: kilos }}
      onOpen={draft.start}
      isReady={() => number.take() !== null}
      proof={{
        reading: cat.kg,
        isDone: () => cat.kg !== null && Math.abs(cat.kg - kilos) < 0.005,
      }}
    >
      <CatWeightForm draft={draft} />
    </BoxCommand>
  );
};

/** What each cat weighs, by which a connected box tells them apart. */
export const CatWeightSettings: React.FC<{ device: GetDeviceResponseDTO }> = ({
  device,
}) => {
  const { t } = useTranslation();
  const weightText = useCatWeightText();
  const readings = deviceEntities(device);
  const action = device.controls?.actions.find(SET_CAT_WEIGHT);
  // The box numbers its cats from 1, in the order it lists them.
  const cats = catsIn(readings.entities ?? []).map((name, index): BoxCat => {
    const kg = readingNamed(readings, `${name} Weight`);
    return {
      id: String(index + 1),
      name,
      kg: typeof kg === 'number' ? kg : null,
    };
  });
  if (!action || cats.length === 0) return null;

  const command = {
    deviceId: device.id,
    disabled: isOffline(device.signals ?? []),
    action,
  };
  const [first, ...others] = cats.filter(({ kg }) => kg !== null);

  return (
    <CatWeightsSection
      correction={
        first && (
          <CatWeightCommand
            {...command}
            quiet
            cats={[first, ...others]}
            label={t('devices.litterbox_page.correct_weight')}
            question={t('devices.litterbox_page.correct_weight')}
          />
        )
      }
    >
      {cats.map((cat) => (
        <BoxSettingRow
          key={cat.id}
          label={cat.name}
          value={weightText(cat.kg)}
          note={
            cat.kg === null
              ? t('devices.litterbox_page.no_weight_help')
              : undefined
          }
        >
          {cat.kg === null && (
            <CatWeightCommand
              {...command}
              cats={[cat]}
              label={t('devices.litterbox_page.set_starting_weight')}
              question={t('devices.litterbox_page.set_cat_weight', {
                cat: cat.name,
              })}
            />
          )}
        </BoxSettingRow>
      ))}
    </CatWeightsSection>
  );
};
