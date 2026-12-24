import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { usePetContext } from '@/hooks/context/usePetContext';
import {
  useLitterSummary,
  usePetLitterboxTrends,
} from '@/hooks/queries/petQueries';
import { useDateWindowNavigation } from '@/hooks/useDateWindowNavigation';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { DateNavigation } from '@/components/ui/DateNavigation';
import { SectionHeader } from '@/components/ui/SectionHeader';
import {
  AppHeader,
  AppHeaderBar,
  AppHeaderRow,
} from '@/components/ui/AppHeader';
import PetSelector from '@/components/navigation/PetSelector';
import { Card, CardContent } from '@/components/ui/Card';
import { LitterboxDotLegend, LitterboxTrendGrid } from '@/components/litterbox';
import LitterSummarySections from './components/LitterSummarySections';
import './LitterboxDetails.css';

const LitterboxDetails: React.FC = () => {
  const { t } = useTranslation();
  const { dateFnsLocale } = useFormatters();
  const { selectedPet } = usePetContext();
  const {
    dateRange,
    startTime,
    endTime,
    isCurrentWindow,
    goToPreviousWindow,
    goToNextWindow,
    resetToCurrentWindow,
  } = useDateWindowNavigation({ days: 30 });

  const { data, isLoading, isFetching, error } = usePetLitterboxTrends(
    selectedPet?.id ?? 0,
    { startTime, endTime },
    !!selectedPet,
  );

  const { data: summary } = useLitterSummary(selectedPet?.id ?? 0);
  const boxesChangedOn = summary?.boxes_changed_on ?? null;
  /* Only the summary counts the day a box joined as not fully recorded. */
  const missed = new Set(
    summary?.days.flatMap(({ date, tracked }) => (tracked ? [] : date)),
  );
  const days = (data?.days ?? []).map((day) =>
    missed.has(day.date) ? { ...day, tracked: false } : day,
  );

  const timelineRef = React.useRef<HTMLDivElement>(null);
  /* The newest day is the one to read first, and it stands last. */
  React.useLayoutEffect(() => {
    const timeline = timelineRef.current;
    if (timeline) timeline.scrollLeft = timeline.scrollWidth;
  }, [data]);

  if (!selectedPet) {
    return (
      <div className="page-litterbox-details">
        <Card>
          <CardContent empty>{t('common.no_pets_found')}</CardContent>
        </Card>
      </div>
    );
  }

  const rangeActions = (
    <DateNavigation
      date={dateRange.startDate}
      endDate={dateRange.endDate}
      onPrev={goToPreviousWindow}
      onNext={goToNextWindow}
      onReset={resetToCurrentWindow}
      isToday={isCurrentWindow}
    />
  );

  return (
    <div className="page-litterbox-details">
      <AppHeader className="litterbox-details-header">
        <AppHeaderBar
          back={{ to: '/', label: t('navigation.overview') }}
          title={t('litter_box.page_title')}
        />
        {/*
          A detail page, so it keeps its title bar — but the pet strip still
          rides along underneath, because the numbers on this page are one cat's
          and switching is how you compare them.
        */}
        <AppHeaderRow>
          <PetSelector variant="mobile" />
        </AppHeaderRow>
      </AppHeader>

      <LitterSummarySections pet={selectedPet} />

      <section>
        <SectionHeader size="compact" actions={rangeActions}>
          {t('litter_box.history_title')}
        </SectionHeader>
        <Card
          className="litterbox-details-timeline-card"
          isLoading={isFetching && !isLoading}
        >
          <CardContent>
            {error ? (
              <p className="litterbox-details-empty">
                {t('litterbox_details.error_loading')}
              </p>
            ) : (
              <>
                <div
                  className="litterbox-details-dot-timeline"
                  ref={timelineRef}
                >
                  <LitterboxTrendGrid
                    days={days}
                    boxesChangedOn={boxesChangedOn}
                    showColumnLabels
                    locale={dateFnsLocale}
                  />
                </div>
                <LitterboxDotLegend
                  days={days}
                  boxesChangedOn={boxesChangedOn}
                />
              </>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
};

export default LitterboxDetails;
