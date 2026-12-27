import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useParams } from 'react-router';
import type { GetPetResponseDTO, LitterboxRulesDTO } from 'shared';
import { ControlTile } from '@/components/devices/controls/ControlTile';
import { ResponsiveTileGrid } from '@/components/layout/ResponsiveTileGrid';
import { Button } from '@/components/ui/Button';
import {
  CardList,
  CardListContent,
  CardListItem,
} from '@/components/ui/CardList';
import { EmptyState } from '@/components/ui/PageState';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SettingsFormPage } from '@/components/ui/SettingsFormPage';
import {
  useDevice,
  useLitterboxRules,
  usePreviewLitterboxRules,
  useRescoreLitterboxVisits,
  useSaveLitterboxRules,
} from '@/hooks/queries/deviceQueries';
import { usePets } from '@/hooks/queries/petQueries';
import { useBackNavigation } from '@/hooks/useBackNavigation';
import { deviceSettingsPath } from '@/lib/deviceDetailsTabs';
import { popBackState } from '@/lib/navigationBack';
import { offerablePets } from '@/lib/pets';
import { LitterboxRulesForm } from './components/LitterboxRulesForm';
import {
  boxValues,
  readBoxDraft,
  ruleChoice,
} from './components/litterboxRulesDraft';
import { useLitterboxRulesDraft } from './components/useLitterboxRulesDraft';

interface BoxRulesFormProps {
  deviceId: number;
  saved: LitterboxRulesDTO;
  pets: GetPetResponseDTO[];
  onLeave: () => void;
}

const BoxRulesForm: React.FC<BoxRulesFormProps> = ({
  deviceId,
  saved,
  pets,
  onLeave,
}) => {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const save = useSaveLitterboxRules(deviceId);
  const preview = usePreviewLitterboxRules(deviceId);
  const rescore = useRescoreLitterboxVisits(deviceId);
  const form = useLitterboxRulesDraft(boxValues(saved.box));
  const { values } = form.draft;
  const read = readBoxDraft(form.draft, saved.pets);

  /* A closed profile is listed too while its rules stand in the way of a save. */
  const clashing = [...read.errors.values()].flatMap((error) =>
    error.kind === 'clashes_with_pet' ? [error.pet_id] : [],
  );
  const petRows = offerablePets(pets, clashing).flatMap((pet) => {
    const rules = saved.pets.find(({ pet_id }) => pet_id === pet.id);
    return rules ? [{ ...pet, choice: ruleChoice(rules) }] : [];
  });

  return (
    <LitterboxRulesForm
      form={form}
      read={read}
      save={save}
      preview={preview}
      rescore={rescore}
      rescoreLabel={t('litterbox_rules.rescore_label')}
      pets={pets}
      onLeave={onLeave}
    >
      {({ number, isSaving }) => (
        <>
          <p className="rules-note">{t('litterbox_rules.note')}</p>

          <section aria-label={t('litterbox_rules.this_box')}>
            <SectionHeader
              size="compact"
              subtitle={t('litterbox_rules.this_box_help')}
            >
              {t('litterbox_rules.this_box')}
            </SectionHeader>
            <ResponsiveTileGrid>
              {number('wobble_threshold_g', 'g')}
              {number('merge_gap_s', 's')}
              {number('max_movement_g', 'g', {
                placeholder: t('litterbox_rules.max_movement_placeholder'),
              })}
              <ControlTile
                label={t('litterbox_rules.cat_weight_label')}
                type={{
                  kind: 'enum',
                  options: [
                    {
                      value: 'steadiest',
                      label: t('litterbox_rules.cat_weight_option_steadiest'),
                    },
                    {
                      value: 'average',
                      label: t('litterbox_rules.cat_weight_option_average'),
                    },
                  ],
                }}
                value={values.cat_weight_method}
                disabled={isSaving}
                onChange={(value) =>
                  form.patch({
                    cat_weight_method:
                      value === 'average' ? 'average' : 'steadiest',
                  })
                }
              />
            </ResponsiveTileGrid>
          </section>

          <section aria-label={t('litterbox_rules.standard_times')}>
            <SectionHeader size="compact">
              {t('litterbox_rules.standard_times')}
            </SectionHeader>
            <ResponsiveTileGrid>
              {number('min_still_s', 's')}
              {number('min_still_with_waste_s', 's')}
            </ResponsiveTileGrid>
            <p className="rules-choice-note">
              {t('litterbox_rules.squat_note_box')}
            </p>
          </section>

          {petRows.length > 0 && (
            <section aria-label={t('litterbox_rules.each_cat')}>
              <SectionHeader
                size="compact"
                subtitle={t('litterbox_rules.each_cat_help')}
              >
                {t('litterbox_rules.each_cat')}
              </SectionHeader>
              <CardList>
                {petRows.map(({ id, name, choice }) => (
                  <CardListItem
                    key={id}
                    to={`/settings/pets/${id}/litterbox-rules`}
                    state={popBackState(pathname, t('litterbox_rules.title'))}
                  >
                    <CardListContent
                      title={name}
                      description={t(`litterbox_rules.rule_option_${choice}`)}
                    />
                  </CardListItem>
                ))}
              </CardList>
            </section>
          )}
        </>
      )}
    </LitterboxRulesForm>
  );
};

const LitterboxRulesPage: React.FC = () => {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const deviceId = parseInt(id || '0', 10);
  const { data: device } = useDevice(deviceId, !!id, {
    refetchInterval: false,
  });
  const back = useBackNavigation({
    to: deviceSettingsPath(deviceId),
    label: device?.name ?? t('settings.devices'),
  });
  const rules = useLitterboxRules(deviceId);
  const pets = usePets();

  return (
    <SettingsFormPage
      title={t('litterbox_rules.title')}
      back={{ to: back.to, label: back.label, onNavigate: back.go }}
      isLoading={rules.isLoading || pets.isLoading}
      loadingMessage={t('common.loading')}
    >
      {rules.data && pets.data ? (
        <BoxRulesForm
          deviceId={deviceId}
          saved={rules.data}
          pets={pets.data}
          onLeave={back.go}
        />
      ) : (
        <EmptyState tone="error">
          <p>{t('litterbox_rules.load_error')}</p>
          <Button onClick={back.go}>{t('settings.back')}</Button>
        </EmptyState>
      )}
    </SettingsFormPage>
  );
};

export default LitterboxRulesPage;
