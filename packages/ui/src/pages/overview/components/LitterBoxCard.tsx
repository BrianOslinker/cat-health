import * as React from 'react';
import { useTranslation } from 'react-i18next';

import { usePetContext } from '@/hooks/context/usePetContext';
import { useLitterSummary } from '@/hooks/queries/petQueries';
import { useLitterDayColumns } from '../useLitterDayColumns';
import { useLitterWording } from '../useLitterWording';
import LitterBoxCardView, {
  type LitterBoxCardState,
} from './LitterBoxCardView';

interface LitterBoxCardProps {
  petId: number;
  isPending?: boolean;
}

/** A week and today. */
const CARD_DAYS = 8;

const LitterBoxCard: React.FC<LitterBoxCardProps> = ({
  petId,
  isPending = false,
}) => {
  const { t } = useTranslation();
  const { selectedPet } = usePetContext();
  const { data: summary, error } = useLitterSummary(petId);
  const wording = useLitterWording(selectedPet?.name ?? '');

  const toGrid = useLitterDayColumns(CARD_DAYS, 'brief');

  const cardState = (): LitterBoxCardState => {
    if (error) return { status: 'error' };
    if (isPending || !summary) return { status: 'loading' };
    return {
      status: 'data',
      verdict: wording.verdict(summary, 'brief'),
      warnings: wording.warnings(summary),
      lastVisits: {
        pee: {
          label: t('litter_box.row_pee'),
          elapsed: wording.elapsed(summary.last_pee),
          detail: wording.noneToday(summary),
        },
        poop: {
          label: t('litter_box.row_poop'),
          elapsed: wording.elapsed(summary.last_poop),
        },
      },
      grid: toGrid(summary),
    };
  };

  return (
    <LitterBoxCardView
      state={cardState()}
      labels={{
        title: t('litter_box.card_title'),
        details: t('litter_box.details'),
        openDetails: t('litter_box.open_details'),
        loading: t('litter_box.loading'),
        error: t('litter_box.error'),
        vetLine: t('litter_box.vet_line'),
        vetAction: t('litter_box.vet_action_brief'),
      }}
    />
  );
};

export default LitterBoxCard;
