import React from 'react';
import { useTranslation } from 'react-i18next';
import { usePetFoodTrends } from '@/hooks/queries/petQueries';
import { usePetServing } from '@/hooks/queries/usePetServing';
import FoodIntakeCardView, {
  type FoodIntakeCardState,
} from './FoodIntakeCardView';
import FoodServingCard from './FoodServingCard';
import FoodServingNote from './FoodServingNote';

interface FoodIntakeCardProps {
  petId: number;
  isPending?: boolean;
}

const DAYS = 7;

const FoodIntakeCard: React.FC<FoodIntakeCardProps> = ({
  petId,
  isPending = false,
}) => {
  const { t } = useTranslation();
  const {
    data: foodData,
    isLoading: isQueryLoading,
    error,
  } = usePetFoodTrends(petId, DAYS);
  const { serving, isLosingFast } = usePetServing(petId);
  const isLoading = isQueryLoading || isPending;

  /* A cat with none ever recorded has only the amount to feed her to show. */
  if (!isPending && foodData?.length === 0) {
    if (!serving) return null;
    return <FoodServingCard serving={serving} isLosingFast={isLosingFast} />;
  }

  let state: FoodIntakeCardState;
  if (isLoading) {
    state = { status: 'loading' };
  } else if (error || !foodData) {
    state = { status: 'empty' };
  } else {
    const todayData = foodData[foodData.length - 1];
    state = {
      status: 'data',
      todayValue: todayData.tracked ? Math.round(todayData.amount) : null,
      series: foodData.map((day) => ({
        value: day.amount,
        tracked: day.tracked,
        lowerBound: day.lowerBound,
        upperBound: day.upperBound,
      })),
    };
  }

  return (
    <FoodIntakeCardView
      state={state}
      unit="kcal"
      emptyLabel={t('overview.no_activity')}
      footer={
        serving && (
          <FoodServingNote
            serving={serving}
            isLosingFast={isLosingFast}
            withAmount
          />
        )
      }
    />
  );
};

export default FoodIntakeCard;
