import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Drumstick } from 'lucide-react';

import { Card, CardContent } from '@/components/ui/Card';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import type { PetServing } from '@/lib/petServing';

import FoodServingNote from './FoodServingNote';
import './FoodServingCard.css';

interface FoodServingCardProps {
  serving: PetServing;
  isLosingFast: boolean;
}

/** The food card of a cat whose meals are not logged: how much to feed her a day. */
const FoodServingCard: React.FC<FoodServingCardProps> = ({
  serving,
  isLosingFast,
}) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();

  return (
    <Card className="food-serving-card">
      <CardContent>
        <Drumstick className="food-serving-card-icon" />
        <div className="food-serving-card-body">
          {serving.kind === 'grams' && (
            <span className="food-serving-card-amount">
              {t('serving.grams_a_day', {
                grams: formatNumber(serving.grams.target),
              })}
            </span>
          )}
          <FoodServingNote serving={serving} isLosingFast={isLosingFast} />
        </div>
      </CardContent>
    </Card>
  );
};

export default FoodServingCard;
