import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { ChevronRight, Scale } from 'lucide-react';
import { fromZonedTime } from 'date-fns-tz';
import type { GetPetResponseDTO, LitterSummaryResponseDTO } from 'shared';

import EventDetailsModal from '@/components/events/EventDetailsModal';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { ReadoutGrid } from '@/components/ui/ReadoutGrid';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useEvent } from '@/hooks/queries/eventQueries';
import {
  useLitterSummary,
  useWeightStatuses,
} from '@/hooks/queries/petQueries';
import { useLitterDayColumns } from '../useLitterDayColumns';
import { useLitterWording } from '../useLitterWording';
import FountainNote from './FountainNote';
import LitterBoxList, { LitterBoxListRow } from './LitterBoxList';
import LitterDayGrid from './LitterDayGrid';
import LitterLastVisits from './LitterLastVisits';
import LitterVerdictBlock from './LitterVerdictBlock';
import LitterVetNotice from './LitterVetNotice';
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
  const isSettled = summary !== undefined || error !== null;

  React.useEffect(() => {
    if (isSettled && hash === `#${VET_ANCHOR}`) {
      vetRef.current?.scrollIntoView({ block: 'center' });
    }
  }, [hash, isSettled]);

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
          question={t('litter_box.vet_question')}
          action={t('litter_box.vet_action')}
          detail={t('litter_box.vet_detail')}
        />
        <WeightLink petId={pet.id} />
      </div>
      {summary && <DaysCard summary={summary} wording={wording} />}
      {summary && <AmountCard summary={summary} wording={wording} />}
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

  return (
    <>
      <div className="litter-summary-verdict">
        <LitterVerdictBlock
          heading={verdict.title}
          level={2}
          text={verdict.text}
          today={wording.today(summary)}
          isOutside={verdict.isOutside}
        />
        {summary.boxes.length > 0 && summary.long_pee_gap && (
          <p className="litter-summary-note">{compared.text}</p>
        )}
        {summary.first_estimate_on !== null && (
          <p className="litter-summary-note">
            {t('litter_box.learning_due', {
              date: wording.formatDay(summary.first_estimate_on),
            })}
          </p>
        )}
      </div>
      <LitterLastVisits
        pee={{
          label: t('litter_box.last_pee'),
          elapsed: wording.elapsed(summary.last_pee),
          at: wording.at(summary.last_pee),
        }}
        poop={{
          label: t('litter_box.last_poop'),
          elapsed: wording.elapsed(summary.last_poop),
          at: wording.at(summary.last_poop),
        }}
      />
      <LitterBoxList
        boxes={summary.boxes.map((box) => ({
          key: box.device_id,
          name: box.name,
          detail: wording.boxDetail(box),
          working: box.working,
          status: box.working
            ? t('litter_box.box_status_working')
            : t('litter_box.box_status_offline'),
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

function WeightLink({ petId }: { petId: number }) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const { data: statuses } = useWeightStatuses();
  const latest = statuses?.find((status) => status.pet_id === petId)?.latest;

  return (
    <Link className="litter-summary-weight" to="/">
      <Scale size={20} aria-hidden="true" />
      <span>
        <strong>
          {latest
            ? t('litter_box.weight_link', {
                weight: t('weight_goal.kilograms', {
                  weight: formatNumber(latest.weight_g / 1000, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  }),
                }),
              })
            : t('litter_box.weight_link_empty')}
        </strong>
        <small>{t('litter_box.weight_link_detail')}</small>
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </Link>
  );
}

function DaysCard({ summary, wording }: SectionProps) {
  const { t } = useTranslation();
  const { formatNumber } = useFormatters();
  const toGrid = useLitterDayColumns(PAGE_DAYS);
  const { totals, days, boxes_changed_on } = summary;
  const today = days.at(-1)?.date;
  const fullDays = days.filter(
    (day) =>
      day.tracked &&
      day.date !== today &&
      (boxes_changed_on === null || day.date > boxes_changed_on),
  );
  const first = fullDays.at(0);
  const last = fullDays.at(-1);
  const hasBreak = days.some((day) => day.date === boxes_changed_on);

  return (
    <Card>
      <CardTitle role="heading" aria-level={2}>
        {t('litter_box.days_title')}
      </CardTitle>
      <LitterDayGrid {...toGrid(summary)} />
      {totals.days > 0 && (
        <ReadoutGrid
          readouts={[
            {
              key: 'pees',
              label: t('litter_box.total_pees'),
              value: formatNumber(totals.pees),
            },
            {
              key: 'poops',
              label: t('litter_box.total_poops'),
              value: formatNumber(totals.poops),
            },
            {
              key: 'no-poop',
              label: t('litter_box.total_no_poop_days'),
              value: formatNumber(totals.no_poop_days),
            },
          ]}
        />
      )}
      <p className="litter-summary-note">
        {totals.days > 0 && first && last
          ? t('litter_box.totals_range', {
              count: totals.days,
              from: wording.formatDay(first.date),
              to: wording.formatDay(last.date),
            })
          : boxes_changed_on === today
            ? t('litter_box.totals_start')
            : t('litter_box.totals_none')}{' '}
        {hasBreak && totals.days > 0 && t('litter_box.totals_break')}
      </p>
    </Card>
  );
}

function AmountCard({ summary, wording }: SectionProps) {
  const { t } = useTranslation();
  const { formatNumber, timezone } = useFormatters();
  const { days, totals, boxes_changed_on } = summary;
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
    <Card>
      <CardTitle role="heading" aria-level={2}>
        {t('litter_box.amount_title')}
      </CardTitle>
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
      {totals.typical_ml !== null && (
        <ReadoutGrid
          columns={1}
          readouts={[
            {
              key: 'typical',
              label: t('litter_box.typical_size'),
              value: t('litter_box.about_ml', {
                ml: formatNumber(totals.typical_ml),
              }),
            },
          ]}
        />
      )}
      <p className="litter-summary-note">{t('litter_box.amount_note')}</p>
    </Card>
  );
}

export default LitterSummarySections;
