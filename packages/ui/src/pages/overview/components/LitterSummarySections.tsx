import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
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
import LitterBoxList, { LitterBoxListRow } from './LitterBoxList';
import LitterDayGrid from './LitterDayGrid';
import LitterLastVisits from './LitterLastVisits';
import LitterVerdictBlock from './LitterVerdictBlock';
import LitterVetNotice from './LitterVetNotice';
import LitterWarning from './LitterWarning';
import PeeAmountChart from './PeeAmountChart';
import './LitterSummarySections.css';

const PAGE_DAYS = 14;
/** The amount scale grows by this much, so its ticks stay round. */
const SCALE_STEP_ML = 40;
const VET_ANCHOR = 'vet';
const DAY_MS = 86_400_000;

type Wording = ReturnType<typeof useLitterWording>;

/** What a pet's litter box visits say, and how far to trust it. */
const LitterSummarySections: React.FC<{ pet: GetPetResponseDTO }> = ({
  pet,
}) => {
  const { t } = useTranslation();
  const { hash } = useLocation();
  const { data: summary, error } = useLitterSummary(pet.id);
  const wording = useLitterWording(pet.name);
  const vetRef = React.useRef<HTMLElement>(null);
  const isVetAsked = hash === `#${VET_ANCHOR}`;
  const isVetDue =
    summary !== undefined &&
    (summary.long_pee_gap !== null ||
      wording.smallPeeWarning(summary) !== null);
  const isSettled = summary !== undefined || error !== null;

  React.useEffect(() => {
    if (isSettled && isVetAsked) {
      vetRef.current?.scrollIntoView({ block: 'center' });
    }
  }, [isVetAsked, isSettled]);

  return (
    <div className="litter-summary-sections">
      <Card isLoading={!isSettled}>
        {summary ? (
          <Standing summary={summary} wording={wording} />
        ) : (
          <p className="litter-summary-note">
            {error ? t('litter_box.error') : t('litter_box.loading')}
          </p>
        )}
      </Card>
      <div className="litter-summary-column">
        <LitterVetNotice
          id={VET_ANCHOR}
          ref={vetRef}
          isOpen={isVetAsked || isVetDue}
          brief={{
            question: t('litter_box.vet_line'),
            action: t('litter_box.vet_action_brief'),
          }}
          full={{
            question: t('litter_box.vet_question'),
            action: t('litter_box.vet_action'),
            detail: t('litter_box.vet_detail'),
          }}
        />
        {summary && <DaysCard summary={summary} wording={wording} />}
      </div>
      {summary && (
        <AmountCard summary={summary} wording={wording} petName={pet.name} />
      )}
      <FountainNote />
    </div>
  );
};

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
  const hasBoxes = summary.boxes.length > 0;

  return (
    <>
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
        {hasBoxes && summary.long_pee_gap && !compared.isQuiet && (
          <p className="litter-summary-note">{compared.text}</p>
        )}
        {hasBoxes && compared.isQuiet && (
          <Fold title={compared.title} isQuiet>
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
        {!verdict && today && <p className="litter-summary-today">{today}</p>}
      </div>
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
      <LitterBoxList
        boxes={summary.boxes.map((box) => ({
          key: box.device_id,
          name: box.name,
          detail: wording.boxDetail(box),
          status: wording.boxStatus(box),
        }))}
      >
        <UnassignedRow summary={summary} wording={wording} />
      </LitterBoxList>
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
  const { days, boxes_changed_on } = summary;
  /* A change today has nothing after it to compare. */
  const hasBreak = days
    .slice(0, -1)
    .some((day) => day.date === boxes_changed_on);

  return (
    <section>
      <SectionHeader size="compact">{t('litter_box.days_title')}</SectionHeader>
      <Card>
        <LitterDayGrid {...toGrid(summary)} />
        {hasBreak && boxes_changed_on !== null && (
          <p className="litter-summary-note">
            {t('litter_box.days_break', {
              date: wording.formatDay(boxes_changed_on),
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
  const { days, boxes_changed_on } = summary;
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
              breakPosition={
                boxes_changed_on !== null && boxes_changed_on >= first
                  ? positionOf(
                      fromZonedTime(
                        `${boxes_changed_on}T00:00:00`,
                        timezone,
                      ).getTime(),
                    )
                  : null
              }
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
                boxesChanged: t('litter_box.legend_boxes_changed'),
              }}
            />
          </div>
        )}
        <p className="litter-summary-note">{t('litter_box.amount_note')}</p>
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
