import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  CardList,
  CardListContent,
  CardListItem,
} from '@/components/ui/CardList';
import { usePetLitterboxRules } from '@/hooks/queries/petQueries';
import { ruleChoice } from './litterboxRulesDraft';

/** The way to a pet's pee-or-poop rule, where some box judges by it. */
export const PetLitterboxRulesLink: React.FC<{ petId: number }> = ({
  petId,
}) => {
  const { t } = useTranslation();
  const { data } = usePetLitterboxRules(petId);
  if (!data || data.boxes.length === 0) return null;

  return (
    <CardList>
      <CardListItem to={`/settings/pets/${petId}/litterbox-rules`}>
        <CardListContent
          title={t('litterbox_rules.pet_title')}
          description={t(
            `litterbox_rules.rule_option_${ruleChoice(data.rules)}`,
          )}
        />
      </CardListItem>
    </CardList>
  );
};
