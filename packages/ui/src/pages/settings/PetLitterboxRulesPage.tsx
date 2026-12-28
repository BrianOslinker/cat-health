import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import {
  closeSquatLimits,
  SHORTEST_SWAY_SQUAT_S,
  type GetPetResponseDTO,
  type PetLitterboxRulesDTO,
} from 'shared';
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
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useBackNavigation } from '@/hooks/useBackNavigation';
import { LitterboxRulesForm } from './components/LitterboxRulesForm';
import {
  hiddenFields,
  petValues,
  readPetDraft,
  type RuleChoice,
} from './components/litterboxRulesDraft';
import { useLitterboxRulesDraft } from './components/useLitterboxRulesDraft';

const RULE_CHOICES: RuleChoice[] = [
  'wobble',
  'duration',
  'duration_before',
  'duration_sway',
];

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
  const { formatNumber } = useFormatters();
  const save = useSavePetLitterboxRules(pet.id);
  const preview = usePreviewPetLitterboxRules(pet.id);
  const rescore = useRescorePetLitterboxVisits(pet.id);
  const form = useLitterboxRulesDraft(petValues(saved.rules));
  const { rule, longest_pee_s, close_call_s } = form.draft.values;
  const read = readPetDraft(form.draft, saved);
  const ruleName = `${React.useId()}-rule`;

  /* Any longer one never decides beside sway. Once shown the field stays until
     another method is chosen, so it cannot vanish while someone types in it. */
  const peeMattersBesideSway =
    rule === 'duration_sway' &&
    (read.errors.has('longest_pee_s') ||
      Number(longest_pee_s) < SHORTEST_SWAY_SQUAT_S);
  const [keepsPee, setKeepsPee] = React.useState(peeMattersBesideSway);
  if (peeMattersBesideSway && !keepsPee) setKeepsPee(true);
  const showsPee =
    rule === 'duration' ||
    rule === 'duration_before' ||
    (rule === 'duration_sway' && (keepsPee || peeMattersBesideSway));

  const peeHelp = () => {
    if (rule === 'duration') return t('litterbox_rules.longest_pee_help');
    if (rule === 'duration_before') {
      return t('litterbox_rules.longest_pee_help_before');
    }
    if (rule === 'duration_sway') {
      return t('litterbox_rules.longest_pee_help_sway');
    }
    return undefined;
  };

  /** What the longest pee and the close call come to, once both can be used. */
  const closeCallHelp = () => {
    const pee = Number(longest_pee_s);
    const closeCall = Number(close_call_s);
    const isUnusable =
      read.errors.get('longest_pee_s')?.kind === 'range' ||
      read.errors.has('close_call_s') ||
      /* No error of its own while another field is out of range. */
      closeCall >= pee;
    if (isUnusable) return undefined;
    const { from, to } = closeSquatLimits({
      with_time_before: true,
      longest_pee_s: pee,
      close_call_s: closeCall,
    });
    return t('litterbox_rules.close_call_help', {
      from: formatNumber(from),
      to: formatNumber(to),
    });
  };

  /** What an empty time stands for: a number only where every box agrees. */
  const inherited = (field: 'min_still_s' | 'min_still_with_waste_s') => {
    const [first, ...others] = new Set(saved.boxes.map((box) => box[field]));
    return first !== undefined && others.length === 0
      ? String(first)
      : t('litterbox_rules.standard_time');
  };

  return (
    <LitterboxRulesForm
      form={form}
      read={read}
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

          <section role="radiogroup" aria-label={t('litterbox_rules.method')}>
            <SectionHeader size="compact">
              {t('litterbox_rules.method')}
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
                      setKeepsPee(false);
                      /* A field leaves with the rule, and its text too. */
                      for (const field of hiddenFields(choice)) {
                        form.markUnreadable(field, false);
                      }
                    },
                  }}
                >
                  <CardListContent
                    className="rules-choice"
                    title={t(`litterbox_rules.rule_option_${choice}`)}
                    description={t(`litterbox_rules.rule_help_${choice}`)}
                  />
                </CardListItem>
              ))}
            </CardList>
            {rule !== 'wobble' && (
              <p className="rules-choice-note">
                {t('litterbox_rules.close_call_note', {
                  mark: t('overview.please_check'),
                })}
              </p>
            )}
          </section>

          {showsPee && (
            <ResponsiveTileGrid>
              {number('longest_pee_s', 's', {
                help: peeHelp(),
              })}
              {rule === 'duration_before' && (
                <>
                  {number('close_call_s', 's', { help: closeCallHelp() })}
                  {number('long_before_s', 's', {
                    help: t('litterbox_rules.long_before_help'),
                  })}
                </>
              )}
            </ResponsiveTileGrid>
          )}

          <section aria-label={t('litterbox_rules.squat')}>
            <SectionHeader size="compact">
              {t('litterbox_rules.squat')}
            </SectionHeader>
            <ResponsiveTileGrid>
              {number('min_still_s', 's', {
                placeholder: inherited('min_still_s'),
              })}
              {number('min_still_with_waste_s', 's', {
                placeholder: inherited('min_still_with_waste_s'),
              })}
            </ResponsiveTileGrid>
            <p className="rules-choice-note">
              {t('litterbox_rules.squat_note')}
            </p>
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
