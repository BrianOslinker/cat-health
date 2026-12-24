import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { foodTitle, type PetServing } from '@/lib/petServing';

import './FoodServingNote.css';

interface FoodServingNoteProps {
  serving: PetServing;
  isLosingFast: boolean;
  /** Leads with the grams, for a card whose headline is something else. */
  withAmount?: boolean;
}

/** What a day's grams are of and where they come from, or the way to what is missing. */
const FoodServingNote: React.FC<FoodServingNoteProps> = ({
  serving,
  isLosingFast,
  withAmount = false,
}) => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();

  if (serving.kind === 'choose_food') {
    return (
      <div className="food-serving-note">
        <Link to="/health">{t('serving.choose_food')}</Link>
      </div>
    );
  }
  const food = foodTitle(serving.food);
  if (serving.kind === 'no_calories') {
    return (
      <div className="food-serving-note">
        <Link to={`/settings/foods/${serving.food.id}`}>
          {t('serving.add_calories', { food })}
        </Link>
      </div>
    );
  }

  const { target, lower, upper } = serving.grams;
  return (
    <div className="food-serving-note">
      <p>
        {withAmount && (
          <>
            <strong>
              {t('serving.grams_a_day', { grams: formatNumber(target) })}
            </strong>
            {' · '}
          </>
        )}
        {food}
      </p>
      <p className="food-serving-note-range">
        {t('serving.range_and_kcal', {
          range: `${formatNumber(lower)}–${formatNumber(upper)}`,
          kcal: formatNumber(serving.kcal),
        })}
      </p>
      {isLosingFast && (
        <p className="food-serving-note-warning">{t('serving.losing_fast')}</p>
      )}
    </div>
  );
};

export default FoodServingNote;
