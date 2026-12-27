import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import type { GetPetResponseDTO, PetLitterboxRulesDTO } from 'shared';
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
  usePetLitterboxRules,
  usePets,
  usePreviewPetLitterboxRules,
  useRescorePetLitterboxVisits,
  useSavePetLitterboxRules,
} from '@/hooks/queries/petQueries';
import { useBackNavigation } from '@/hooks/useBackNavigation';
import { LitterboxRulesForm } from './components/LitterboxRulesForm';
import {
  petValues,
  readPetDraft,
  type RuleChoice,
} from './components/litterboxRulesDraft';
import { useLitterboxRulesDraft } from './components/useLitterboxRulesDraft';

const RULE_CHOICES: RuleChoice[] = ['wobble', 'duration', 'duration_sway'];

interface PetRulesFormProps {
  pet: GetPetResponseDTO;
  saved: PetLitterboxRulesDTO;
  pets: GetPetResponseDTO[];
  onLeave: () => void;
}

const PetRulesForm: React.FC<PetRulesFormProps> = ({
  pet,
  saved,
  pets,
  onLeave,
}) => {
  const { t } = useTranslation();
  const save = useSavePetLitterboxRules(pet.id);
  const preview = usePreviewPetLitterboxRules(pet.id);
  const rescore = useRescorePetLitterboxVisits(pet.id);
  const form = useLitterboxRulesDraft(petValues(saved.rules));
  const { rule } = form.draft.values;
  const ruleName = `${React.useId()}-rule`;

  /** What an empty time stands for: a number only where every box agrees. */
  const inherited = (field: 'min_still_s' | 'min_still_with_waste_s') => {
    const [first, ...others] = new Set(saved.boxes.map((box) => box[field]));
    return first !== undefined && others.length === 0
      ? String(first)
      : t('litterbox_rules.box_value');
  };

  return (
    <LitterboxRulesForm
      form={form}
      read={readPetDraft(form.draft, saved)}
      save={save}
      preview={preview}
      rescore={rescore}
      rescoreLabel={t('litterbox_rules.rescore_pet_label', { name: pet.name })}
      pets={pets}
      onLeave={onLeave}
    >
      {({ number, isSaving }) => (
        <>
          <p className="rules-note">
            {t('litterbox_rules.pet_note', { name: pet.name })}
          </p>

          <section role="radiogroup" aria-label={t('litterbox_rules.judge_by')}>
            <SectionHeader size="compact">
              {t('litterbox_rules.judge_by')}
            </SectionHeader>
            <CardList>
              {RULE_CHOICES.map((choice) => (
                <CardListItem
                  key={choice}
                  radio={{
                    name: ruleName,
                    value: choice,
                    checked: choice === rule,
                    disabled: isSaving,
                    onChange: () => {
                      form.patch({ rule: choice });
                      /* The field leaves with the rule, and its text too. */
                      if (choice === 'wobble') {
                        form.markUnreadable('longest_pee_s', false);
                      }
                    },
                  }}
                >
                  <CardListContent
                    title={t(`litterbox_rules.rule_option_${choice}`)}
                    description={t(`litterbox_rules.rule_help_${choice}`)}
                  />
                </CardListItem>
              ))}
            </CardList>
            {rule === 'duration_sway' && (
              <p className="rules-choice-note">
                {t('litterbox_rules.sway_note')}
              </p>
            )}
          </section>

          <section aria-label={t('litterbox_rules.times')}>
            <SectionHeader
              size="compact"
              subtitle={t('litterbox_rules.times_help')}
            >
              {t('litterbox_rules.times')}
            </SectionHeader>
            <ResponsiveTileGrid>
              {rule !== 'wobble' &&
                number(
                  'longest_pee_s',
                  t('litterbox_rules.longest_pee_label'),
                  's',
                )}
              {number(
                'min_still_s',
                t('litterbox_rules.min_still_label'),
                's',
                inherited('min_still_s'),
              )}
              {number(
                'min_still_with_waste_s',
                t('litterbox_rules.min_still_with_waste_label'),
                's',
                inherited('min_still_with_waste_s'),
              )}
            </ResponsiveTileGrid>
          </section>
        </>
      )}
    </LitterboxRulesForm>
  );
};

const PetLitterboxRulesPage: React.FC = () => {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const petId = parseInt(id || '0', 10);
  const rules = usePetLitterboxRules(petId);
  const pets = usePets();
  const pet = pets.data?.find((candidate) => candidate.id === petId);
  const back = useBackNavigation({
    to: `/settings/pets/${petId}`,
    label: pet?.name ?? t('navigation.settings'),
  });

  return (
    <SettingsFormPage
      title={t('litterbox_rules.pet_title')}
      back={{ to: back.to, label: back.label, onNavigate: back.go }}
      isLoading={rules.isLoading || pets.isLoading}
      loadingMessage={t('common.loading')}
    >
      {rules.data && pets.data && pet ? (
        <PetRulesForm
          key={petId}
          pet={pet}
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

export default PetLitterboxRulesPage;
