import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Droplet } from 'lucide-react';

import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useFountainSummary } from '@/hooks/queries/fountainQueries';
import './FountainNote.css';

/** The shared fountain in words; nothing at all in a house that has none. */
const FountainNote: React.FC = () => {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { data: fountain } = useFountainSummary();
  if (!fountain?.has_readings) return null;

  return (
    <Card className="fountain-note">
      <CardHeader>
        <Droplet size={20} aria-hidden="true" />
        <CardTitle role="heading" aria-level={2}>
          {t('litter_box.fountain_title')}
        </CardTitle>
      </CardHeader>
      <p>
        <strong>
          {fountain.yesterday_ml === null
            ? t('litter_box.fountain_missing')
            : t('litter_box.fountain_yesterday', {
                ml: formatNumber(fountain.yesterday_ml),
              })}
        </strong>{' '}
        {fountain.usual_ml !== null &&
          t('litter_box.fountain_usual', {
            ml: formatNumber(fountain.usual_ml),
          })}
      </p>
      <p className="fountain-note-limits">{t('litter_box.fountain_note')}</p>
    </Card>
  );
};

export default FountainNote;
