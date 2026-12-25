import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { usePetContext } from '@/hooks/context/usePetContext';
import {
  usePetWeighIns,
  usePetWeightTrends,
  useWeightStatuses,
} from '@/hooks/queries/petQueries';
import {
  AppHeader,
  AppHeaderBar,
  AppHeaderRow,
} from '@/components/ui/AppHeader';
import PetSelector from '@/components/navigation/PetSelector';
import { Button } from '@/components/ui/Button';
import { Card, CardContent } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SegmentedControl } from '@/components/ui/SegmentedControl';

import WeighInList from './components/WeighInList';
import WeightGoalSheet from './components/WeightGoalSheet';
import WeightGoalStatus from './components/WeightGoalStatus';
import WeightHistoryChart from './components/WeightHistoryChart';
import WeightLossNotes from './components/WeightLossNotes';
import WeightReading from './components/WeightReading';
import { useWeightWording } from './components/useWeightWording';
import { boxesOf } from './components/weighInModel';
import './WeightDetails.css';

const RANGES = [30, 90, 'all'] as const;
type Range = (typeof RANGES)[number];

/** A pet's weight: against the goal, over time, and each weigh-in. */
const WeightDetails: React.FC = () => {
  const { t } = useTranslation();
  const { selectedPet } = usePetContext();
  const [range, setRange] = React.useState<Range>(30);
  const [isGoalOpen, setGoalOpen] = React.useState(false);
  const { formatWeight, timeReading, trendReading, goalReading } =
    useWeightWording();
  const petId = selectedPet?.id ?? 0;
  const days = range === 'all' ? undefined : range;
  const { data, isError, isPlaceholderData } = usePetWeighIns(petId, days);
  const weighIns = data?.weighIns;
  /* The Overview card's days, so both say the same trend. */
  const { data: trends } = usePetWeightTrends(petId, 15);
  const { data: statuses, isError: isStatusError } = useWeightStatuses();
  const status = statuses?.find((candidate) => candidate.pet_id === petId);

  if (!selectedPet) {
    return (
      <div className="page-weight-details">
        <Card>
          <CardContent empty>{t('common.no_pets_found')}</CardContent>
        </Card>
      </div>
    );
  }

  const goal = status && goalReading(status, status.latest !== null);
  const weighInsThatDay =
    weighIns?.filter(({ date }) => date === status?.latest?.date).length ?? 0;

  const history = () => {
    if (!data || !weighIns) {
      return (
        <p className="weight-details-note" aria-busy={!isError}>
          {isError ? t('weight_page.error') : ' '}
        </p>
      );
    }
    if (weighIns.length === 0) {
      return <p className="weight-details-note">{t('weight_page.empty')}</p>;
    }
    return (
      <WeightHistoryChart
        weighIns={weighIns}
        days={data.days}
        now={data.fetchedAt}
        goalG={status?.goal_g ?? null}
      />
    );
  };

  const severalBoxes =
    boxesOf(weighIns ?? []).filter((box) => box.tone !== null).length > 1;

  return (
    <div className="page-weight-details">
      <AppHeader className="weight-details-header">
        <AppHeaderBar
          back={{ to: '/', label: t('navigation.overview') }}
          title={t('weight_page.title')}
        />
        <AppHeaderRow>
          <PetSelector variant="mobile" />
        </AppHeaderRow>
      </AppHeader>

      {!status && (
        <Card>
          <CardContent>
            <p className="weight-details-note" aria-busy={!isStatusError}>
              {isStatusError ? t('weight_page.status_error') : ' '}
            </p>
          </CardContent>
        </Card>
      )}
      {status && (
        <>
          <Card>
            <CardContent className="weight-details-summary">
              {status.latest && (
                <WeightReading
                  weight={formatWeight(status.latest.weight_g)}
                  trend={trends ? trendReading(trends, status) : null}
                  time={timeReading(status.latest, weighInsThatDay)}
                />
              )}
              {/* A loss has its own notes below, so only the goal is said here. */}
              {goal?.bar && (
                <WeightGoalStatus
                  alert={null}
                  {...goal}
                  edit={{
                    label: t('weight_page.change_goal'),
                    onClick: () => setGoalOpen(true),
                  }}
                />
              )}
              {!goal?.bar && (
                <Button
                  className="weight-details-goal-button"
                  variant="neutral"
                  onClick={() => setGoalOpen(true)}
                >
                  {status.goal_g === null
                    ? t('weight_goal.set_goal')
                    : t('weight_page.change_goal')}
                </Button>
              )}
            </CardContent>
          </Card>
          <WeightLossNotes key={petId} status={status} />
          <WeightGoalSheet
            key={`goal-${petId}`}
            open={isGoalOpen}
            onClose={() => setGoalOpen(false)}
            status={status}
          />
        </>
      )}

      <section>
        <SectionHeader size="compact">{t('weight_page.history')}</SectionHeader>
        <Card>
          <CardContent aria-busy={isPlaceholderData}>
            <SegmentedControl
              aria-label={t('weight_page.range')}
              options={RANGES.map((value) => ({
                value: String(value),
                label:
                  value === 'all'
                    ? t('weight_page.all')
                    : t('weight_page.days', { count: value }),
              }))}
              value={String(range)}
              onValueChange={(value) => {
                const chosen = RANGES.find((each) => String(each) === value);
                if (chosen) setRange(chosen);
              }}
            />
            {history()}
          </CardContent>
        </Card>
      </section>

      {weighIns && weighIns.length > 0 && (
        <section>
          <SectionHeader size="compact">
            {t('weight_page.weigh_ins')}
          </SectionHeader>
          <Card>
            <CardContent>
              {severalBoxes && (
                <p className="weight-details-note">
                  {t('weight_page.boxes_differ')}
                </p>
              )}
              <WeighInList key={`${petId}-${range}`} weighIns={weighIns} />
            </CardContent>
          </Card>
        </section>
      )}
    </div>
  );
};

export default WeightDetails;
