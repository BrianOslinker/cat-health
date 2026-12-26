import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { fromZonedTime } from 'date-fns-tz';
import type { GetPetResponseDTO, LitterSummaryResponseDTO } from 'shared';

import EventDetailsModal from '@/components/events/EventDetailsModal';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Fold } from '@/components/ui/Fold';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useEvent } from '@/hooks/queries/eventQueries';
import { useLitterSummary } from '@/hooks/queries/petQueries';
import { useLitterDayColumns } from '../useLitterDayColumns';
import { useLitterWording } from '../useLitterWording';
import DailyAmountFold from './DailyAmountFold';
import FountainNote from './FountainNote';
import LitterBoxList, {
  LitterBoxListRow,
  LitterBoxStatusPill,
} from './LitterBoxList';
import LitterDayGrid from './LitterDayGrid';
import LitterLastVisits from './LitterLastVisits';
import LitterVerdictBlock from './LitterVerdictBlock';
import LitterWarning from './LitterWarning';
import PeeAmountChart from './PeeAmountChart';
import './LitterSummarySections.css';

const PAGE_DAYS = 14;
/** The amount scale grows by this much, so its ticks stay round. */
const SCALE_STEP_ML = 40;
const DAY_MS = 86_400_000;

type Wording = ReturnType<typeof useLitterWording>;

/** What a pet's litter box visits say, and how far to trust it. */
const LitterSummarySections: React.FC<{ pet: GetPetResponseDTO }> = ({
  pet,
}) => {
  const { t } = useTranslation();
  const { data: summary, error } = useLitterSummary(pet.id);
  const wording = useLitterWording(pet.name);

  return (
    <div className="litter-summary-sections">
      <Card isLoading={!summary && !error}>
        {summary ? (
          <Standing summary={summary} wording={wording} />
        ) : (
          <>
            <p className="litter-summary-note">
              {error ? t('litter_box.error') : t('litter_box.loading')}
            </p>
            {/* It matters most when the app knows least. */}
            <div className="litter-summary-folds">
              <VetFold />
            </div>
          </>
        )}
      </Card>
      {summary && <DaysCard summary={summary} wording={wording} />}
      {summary && (
        <AmountCard summary={summary} wording={wording} petName={pet.name} />
      )}
      <FountainNote />
    </div>
  );
};

/** The signs that cannot wait, which no litter box can see. */
function VetFold({ isOpen = false }: { isOpen?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="litter-summary-vet">
      <Fold title={t('litter_box.vet_title')} open={isOpen} isQuiet>
        <p>
          {t('litter_box.vet_question')}{' '}
          <strong>{t('litter_box.vet_action')}</strong>
        </p>
        <p className="litter-summary-note">{t('litter_box.vet_detail')}</p>
      </Fold>
    </div>
  );
}

interface SectionProps {
  summary: LitterSummaryResponseDTO;
  wording: Wording;
}

function Standing({ summary, wording }: SectionProps) {
  const { t } = useTranslation();
  const verdict = wording.verdict(summary);
  const compared = wording.comparison(summary);
  const small = wording.smallPeeWarning(summary);
  const today = wording.today(summary);
  const { boxes, long_pee_gap } = summary;
  const hasBoxes = boxes.length > 0;
  const boxesStatus = wording.boxesStatus(boxes);
  const isRateLeftOut = hasBoxes && long_pee_gap !== null && !compared.isQuiet;

  return (
    <>
      {(verdict || small) && (
        <div className="litter-summary-verdict">
          {verdict && (
            <LitterVerdictBlock
              heading={verdict.title}
              level={2}
              text={verdict.text}
              today={today}
              isOutside={verdict.isOutside}
            />
          )}
          {small && <LitterWarning {...small} />}
          {isRateLeftOut && (
            <p className="litter-summary-note">{compared.text}</p>
          )}
        </div>
      )}
      <LitterLastVisits
        pee={{
          label: t('litter_box.last_pee'),
          elapsed: wording.elapsed(summary.last_pee),
          detail: wording.at(summary.last_pee),
        }}
        poop={{
          label: t('litter_box.last_poop'),
          elapsed: wording.elapsed(summary.last_poop),
          detail: wording.at(summary.last_poop),
        }}
      />
      {!verdict && today && <p className="litter-summary-today">{today}</p>}
      <UnassignedRow summary={summary} wording={wording} />
      <div className="litter-summary-folds">
        {/* Not for a small pee: the warning above says the same. */}
        <VetFold isOpen={long_pee_gap !== null} />
        {hasBoxes && compared.isQuiet && (
          <Fold
            title={compared.title}
            status={t('litter_box.learning_progress', {
              done: summary.good_days,
              needed: summary.compare_after_days,
            })}
            isQuiet
          >
            <p className="litter-summary-note">{compared.text}</p>
            {summary.first_estimate_on !== null && (
              <p className="litter-summary-note">
                {t('litter_box.learning_due', {
                  date: wording.formatDay(summary.first_estimate_on),
                })}
              </p>
            )}
          </Fold>
        )}
        {hasBoxes && (
          <Fold
            title={t('litter_box.boxes_title', { count: boxes.length })}
            status={<LitterBoxStatusPill {...boxesStatus} />}
            open={!boxesStatus.isFine}
            isQuiet
          >
            <LitterBoxList
              boxes={boxes.map((box) => ({
                key: box.device_id,
                name: box.name,
                detail: wording.boxDetail(box),
                status: wording.boxStatus(box),
              }))}
            />
          </Fold>
        )}
      </div>
    </>
  );
}

function UnassignedRow({ summary, wording }: SectionProps) {
  const { t } = useTranslation();
  const [openedId, setOpenedId] = React.useState<number | null>(null);
  const { data: opened } = useEvent(openedId ?? 0, openedId !== null);
  const latest = summary.unassigned.at(0);

  return (
    <>
      {latest && (
        <ul className="litter-box-list">
          <LitterBoxListRow
            name={t('litter_box.unassigned', {
              count: summary.unassigned.length,
            })}
            detail={t('litter_box.unassigned_detail', {
              time: wording.formatMoment(latest.timestamp),
              box: latest.device_name ?? t('litter_box.unassigned_unknown_box'),
            })}
            action={
              <Button
                variant="outline"
                size="lg"
                onClick={() => setOpenedId(latest.event_id)}
              >
                {t('litter_box.choose_cat')}
              </Button>
            }
          />
        </ul>
      )}
      <EventDetailsModal
        isOpen={openedId !== null && opened !== undefined}
        event={openedId === null ? null : (opened ?? null)}
        onClose={() => setOpenedId(null)}
      />
    </>
  );
}

function DaysCard({ summary, wording }: SectionProps) {
  const { t } = useTranslation();
  const toGrid = useLitterDayColumns(PAGE_DAYS);
  const grid = toGrid(summary);
  const changed = grid.columns.find((column) => column.boxesChanged);

  return (
    <section>
      <SectionHeader size="compact">{t('litter_box.days_title')}</SectionHeader>
      <Card>
        <LitterDayGrid {...grid} />
        {changed && (
          <p className="litter-summary-note">
            {t('litter_box.days_break', {
              date: wording.formatDay(changed.key),
            })}
          </p>
        )}
      </Card>
    </section>
  );
}

function AmountCard({
  summary,
  wording,
  petName,
}: SectionProps & { petName: string }) {
  const { t } = useTranslation();
  const { formatNumber, timezone } = useFormatters();
  const { days } = summary;
  const first = days[0].date;
  const start = fromZonedTime(`${first}T00:00:00`, timezone).getTime();
  const span = days.length * DAY_MS;
  const positionOf = (time: number) =>
    Math.min(1, Math.max(0, (time - start) / span));
  const measured = summary.pees.flatMap(({ timestamp, ml, counted }) =>
    ml === null
      ? []
      : [
          {
            key: timestamp,
            position: positionOf(new Date(timestamp).getTime()),
            ml,
            uncertain: !counted,
          },
        ],
  );
  const amounts = measured.flatMap((point) =>
    point.uncertain ? [] : [point.ml],
  );
  const largest = Math.max(SCALE_STEP_ML, ...amounts);

  return (
    <section>
      <SectionHeader size="compact">
        {t('litter_box.amount_title')}
      </SectionHeader>
      <Card>
        {measured.length === 0 ? (
          <p className="litter-summary-note">{t('litter_box.amount_empty')}</p>
        ) : (
          <div>
            <p className="litter-summary-note">{t('litter_box.amount_unit')}</p>
            <PeeAmountChart
              points={measured}
              maxMl={Math.ceil(largest / SCALE_STEP_ML) * SCALE_STEP_ML}
              startLabel={wording.formatDay(first)}
              endLabel={t('litter_box.today')}
              spoken={[
                ...(amounts.length === 0
                  ? []
                  : [
                      t('litter_box.amount_spoken', {
                        count: amounts.length,
                        from: wording.formatDay(first),
                        min: formatNumber(Math.round(Math.min(...amounts))),
                        max: formatNumber(Math.round(Math.max(...amounts))),
                      }),
                    ]),
                ...(amounts.length === measured.length
                  ? []
                  : [
                      t('litter_box.amount_spoken_small', {
                        count: measured.length - amounts.length,
                      }),
                    ]),
              ].join(' ')}
              legend={{
                pee: t('litter_box.legend_pee'),
                uncertain: t('litter_box.legend_uncertain'),
              }}
            />
          </div>
        )}
        {summary.pees.some(({ ml }) => ml === null) && (
          <p className="litter-summary-note">{t('litter_box.amount_note')}</p>
        )}
        {summary.amount && (
          <DailyAmountFold
            amount={summary.amount}
            petName={petName}
            formatDay={wording.formatDay}
          />
        )}
      </Card>
    </section>
  );
}

export default LitterSummarySections;
