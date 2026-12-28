import { useTranslation } from 'react-i18next';
import {
  differenceInDays,
  differenceInHours,
  differenceInMinutes,
} from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import type { LitterBoxStateDTO, LitterSummaryResponseDTO } from 'shared';

import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useLongPeeGapTitle } from '@/hooks/useLongPeeGapTitle';
import { formatCalendarDate, parseCalendarDate } from '@/lib/utils';
import type { TranslationKey } from '@/lib/translationKey';

export interface LitterVerdict {
  title: string;
  text: string;
  /** Outside her own range, so worth a look at the cat. */
  isOutside: boolean;
  /** Nothing to report yet, so it is no verdict. */
  isQuiet?: boolean;
}

/** Something to act on: what is wrong, a line each, and what to do. */
export interface LitterWarningWords {
  lines: string[];
  advice?: string;
}

const COMPARED = {
  usual: {
    title: 'litter_box.usual_title',
    full: 'litter_box.compared_usual',
    brief: 'litter_box.compared_usual_brief',
  },
  fewer: {
    title: 'litter_box.fewer_title',
    full: 'litter_box.compared_fewer',
    brief: 'litter_box.compared_fewer_brief',
  },
  more: {
    title: 'litter_box.more_title',
    full: 'litter_box.compared_more',
    brief: 'litter_box.compared_more_brief',
  },
} as const satisfies Record<
  string,
  { title: TranslationKey; full: TranslationKey; brief: TranslationKey }
>;

const ADVICE = {
  fewer: {
    full: 'litter_box.fewer_advice',
    brief: 'litter_box.fewer_advice_brief',
  },
  more: {
    full: 'litter_box.more_advice',
    brief: 'litter_box.more_advice_brief',
  },
} as const satisfies Record<
  string,
  { full: TranslationKey; brief: TranslationKey }
>;

/** The card is brief; the page has room for the full days and the longer advice. */
type Length = 'full' | 'brief';

/** Past this a weekday alone could mean two dates. */
const WEEKDAY_NAMES_DAYS = 6;
/** Hours are told apart this long: 25 and 47 without a pee are not alike. */
const HOURS_SHOWN = 48;
/** How far back a visit without a cat is worth a mention. */
const UNASSIGNED_DAYS = 8;
/** How far back a visit that left next to nothing is worth a mention. */
const SMALL_PEE_HOURS = 48;

/** The words the litter box card and its page share. */
export function useLitterWording(petName: string) {
  const { t } = useTranslation();
  const longPeeGapTitle = useLongPeeGapTitle();
  const { formatTime, formatDayMonth, formatNumber, dateFnsLocale, timezone } =
    useFormatters();

  const formatPerDay = (count: number) =>
    formatNumber(count, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });

  const formatDay = (date: string) =>
    formatDayMonth(parseCalendarDate(date, timezone));

  /** The time, with its weekday this past week and its date before that. */
  const formatMoment = (timestamp: string) => {
    const at = new Date(timestamp);
    const now = new Date();
    if (
      formatCalendarDate(at, timezone) === formatCalendarDate(now, timezone)
    ) {
      return formatTime(at);
    }
    const day =
      differenceInDays(now, at) < WEEKDAY_NAMES_DAYS
        ? formatInTimeZone(at, timezone, 'EEE', { locale: dateFnsLocale })
        : formatDayMonth(at);
    return `${day} ${formatTime(at)}`;
  };

  const at = (timestamp: string | null) =>
    timestamp === null ? undefined : formatMoment(timestamp);

  const elapsed = (timestamp: string | null) => {
    if (timestamp === null) return t('litter_box.none_recorded');
    const at = new Date(timestamp);
    const now = new Date();
    const hours = differenceInHours(now, at);
    if (hours < 1) {
      const count = Math.max(0, differenceInMinutes(now, at));
      return t('litter_box.ago_minutes', { count });
    }
    if (hours < HOURS_SHOWN) return t('litter_box.ago_hours', { count: hours });
    return t('litter_box.ago_days', { count: differenceInDays(now, at) });
  };

  /** The rates alone; what to do about them is the verdict's to say. */
  const comparison = (
    summary: LitterSummaryResponseDTO,
    length: Length = 'full',
  ): LitterVerdict => {
    const { verdict, recent_pees, usual_pees_per_day } = summary;
    if (verdict === 'learning') {
      return {
        title: t('litter_box.learning_title', { pet: petName }),
        text: t('litter_box.learning_text', {
          pet: petName,
          needed: summary.compare_after_days,
        }),
        isOutside: false,
        isQuiet: true,
      };
    }
    if (
      verdict === 'gap' ||
      recent_pees === null ||
      usual_pees_per_day === null
    ) {
      return {
        title: t('litter_box.gap_title'),
        text: t('litter_box.gap_text'),
        isOutside: false,
      };
    }
    return {
      title: t(COMPARED[verdict].title),
      text: t(COMPARED[verdict][length], {
        recent: formatPerDay(recent_pees.per_day),
        days: recent_pees.days,
        weeks: Math.round(recent_pees.days / 7),
        before: formatPerDay(usual_pees_per_day),
      }),
      isOutside: verdict !== 'usual',
    };
  };

  const longGap = (
    gap: NonNullable<LitterSummaryResponseDTO['long_pee_gap']>,
    isIncomplete: boolean,
  ): LitterVerdict => ({
    title: longPeeGapTitle(gap),
    text: [
      ...(isIncomplete ? [t('litter_box.long_gap_incomplete')] : []),
      t('litter_box.long_gap_advice', { pet: petName }),
    ].join(' '),
    isOutside: true,
  });

  /** There is none while it is too soon to compare. */
  const verdict = (
    summary: LitterSummaryResponseDTO,
    length: Length = 'full',
  ): LitterVerdict | null => {
    const main = mainVerdict(summary, length);
    return main.isQuiet ? null : main;
  };

  /** The nearest the app comes to seeing a blocked cat. */
  const smallPeeWarning = ({
    small_pees,
    small_poops,
    repeated_strain,
  }: LitterSummaryResponseDTO): LitterWarningWords | null => {
    const now = new Date();
    const recent = (timestamps: string[]) =>
      timestamps.filter(
        (timestamp) => differenceInHours(now, timestamp) < SMALL_PEE_HOURS,
      ).length;
    const pees = recent(small_pees);
    const isRepeated = recent(repeated_strain) > 0;
    /* Said once: the repeated squats are the stronger sign. */
    const poops = isRepeated ? 0 : recent(small_poops);
    return pees + poops === 0 && !isRepeated
      ? null
      : {
          lines: [
            ...(isRepeated ? [t('litter_box.repeated_strain')] : []),
            ...(pees > 0 ? [t('litter_box.small_pees', { count: pees })] : []),
            ...(poops > 0
              ? [t('litter_box.small_poops', { count: poops })]
              : []),
          ],
          advice: t('litter_box.small_pees_advice', { pet: petName }),
        };
  };

  /** What the card must say whatever its verdict. */
  const warnings = (
    summary: LitterSummaryResponseDTO,
  ): LitterWarningWords[] => {
    const small = smallPeeWarning(summary);
    const trouble = boxTrouble(summary);
    return [
      ...(small ? [small] : []),
      ...(trouble.length > 0 ? [{ lines: trouble }] : []),
    ];
  };

  /**
   * A long time without a pee outranks everything, a dark box included. Then
   * a count that is off, then a missed part of today.
   */
  const mainVerdict = (
    summary: LitterSummaryResponseDTO,
    length: Length,
  ): LitterVerdict => {
    if (summary.boxes.length === 0) {
      return {
        title: t('litter_box.no_boxes_title'),
        text: t('litter_box.no_boxes_text'),
        isOutside: false,
      };
    }
    if (summary.long_pee_gap) {
      return longGap(summary.long_pee_gap, summary.today_incomplete);
    }
    const compared = comparison(summary, length);
    if (summary.verdict === 'fewer' || summary.verdict === 'more') {
      const advice = t(ADVICE[summary.verdict][length], { pet: petName });
      return { ...compared, text: `${compared.text} ${advice}` };
    }
    if (!summary.today_incomplete) return compared;
    const haveBoxesChanged =
      summary.boxes_changed_on === summary.days.at(-1)?.date;
    return {
      title: t('litter_box.incomplete_title'),
      text: [
        haveBoxesChanged
          ? t('litter_box.incomplete_boxes_changed')
          : t('litter_box.incomplete_text'),
        ...(length === 'full' && !compared.isQuiet ? [compared.text] : []),
      ].join(' '),
      isOutside: false,
    };
  };

  /** Today's own count, which the comparison leaves out. */
  const today = ({ boxes, days }: LitterSummaryResponseDTO): string | null =>
    boxes.length === 0
      ? null
      : t('litter_box.today_so_far', { count: days.at(-1)?.pees ?? 0 });

  /** A day without a pee so far, unless the last pee already says so. */
  const noneToday = ({
    days,
    last_pee,
  }: LitterSummaryResponseDTO): string | undefined =>
    last_pee === null || (days.at(-1)?.pees ?? 0) > 0
      ? undefined
      : t('litter_box.none_recorded_today');

  const boxTrouble = (summary: LitterSummaryResponseDTO): string[] => {
    const { boxes } = summary;
    if (boxes.length === 0) return [];
    const now = new Date();
    const unnamed = summary.unassigned.filter(
      ({ timestamp }) => differenceInDays(now, timestamp) < UNASSIGNED_DAYS,
    ).length;
    const missing =
      unnamed === 0
        ? []
        : [t('litter_box.unassigned_short', { count: unnamed })];
    const failing = boxes.filter((box) => !box.working);
    const lines = [
      ...failing.map(failure),
      ...boxes
        .filter(isUnsteady)
        .map(({ name }) => t('litter_box.box_scale_unsteady', { name })),
      ...missing,
    ];
    if (lines.length > 0) return lines;
    /* The verdict says so itself unless a count that is off took its place. */
    return summary.today_incomplete &&
      (summary.verdict === 'fewer' || summary.verdict === 'more')
      ? [t('litter_box.boxes_partly')]
      : [];
  };

  const isUnsteady = ({ working, scale_unsteady }: LitterBoxStateDTO) =>
    working && scale_unsteady;

  const failure = ({ name, last_seen, scale_fault }: LitterBoxStateDTO) => {
    if (scale_fault) return t('litter_box.box_scale_fault', { name });
    return last_seen
      ? t('litter_box.box_offline', { name, time: formatMoment(last_seen) })
      : t('litter_box.box_offline_unknown', { name });
  };

  const boxDetail = (box: LitterBoxStateDTO) => {
    if (box.scale_fault) return t('litter_box.box_scale_fault_detail');
    if (isUnsteady(box)) return t('litter_box.box_scale_unsteady_detail');
    if (box.last_seen === null) return t('litter_box.box_never');
    const time = formatMoment(box.last_seen);
    if (!box.working) return t('litter_box.box_no_contact', { time });
    return box.sleeps
      ? t('litter_box.box_checked_in', { time })
      : t('litter_box.box_always_on');
  };

  const working = { label: t('litter_box.box_status_working'), isFine: true };

  /** How the boxes stand together, however many there are. */
  const boxesStatus = (boxes: readonly LitterBoxStateDTO[]) => {
    const failing = boxes.filter((box) => !boxStatus(box).isFine);
    if (failing.length === 0) return working;
    const offline = failing.filter(
      (box) => !box.working && !box.scale_fault,
    ).length;
    const faults = failing.length - offline;
    return {
      label: [
        ...(offline > 0
          ? [t('litter_box.boxes_offline', { count: offline })]
          : []),
        ...(faults > 0
          ? [t('litter_box.boxes_faults', { count: faults })]
          : []),
      ].join(', '),
      isFine: false,
    };
  };

  const boxStatus = (box: LitterBoxStateDTO) => {
    if (isUnsteady(box)) {
      return {
        label: t('litter_box.box_status_scale_unsteady'),
        isFine: false,
      };
    }
    if (box.working) return working;
    return {
      label: box.scale_fault
        ? t('litter_box.box_status_scale_fault')
        : t('litter_box.box_status_offline'),
      isFine: false,
    };
  };

  return {
    today,
    noneToday,
    at,
    verdict,
    comparison,
    smallPeeWarning,
    warnings,
    boxDetail,
    boxStatus,
    boxesStatus,
    elapsed,
    formatDay,
    formatMoment,
  };
}
