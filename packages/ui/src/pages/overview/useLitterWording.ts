import { useTranslation } from 'react-i18next';
import {
  differenceInDays,
  differenceInHours,
  differenceInMinutes,
} from 'date-fns';
import type { LitterBoxStateDTO, LitterSummaryResponseDTO } from 'shared';

import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { formatCalendarDate, parseCalendarDate } from '@/lib/utils';
import type { TranslationKey } from '@/lib/translationKey';

export interface LitterVerdict {
  title: string;
  text: string;
  /** Outside her own range, so worth a look at the cat. */
  isOutside: boolean;
}

export interface LitterTrust {
  lines: string[];
  isWorking: boolean;
}

const COMPARED_TITLES = {
  usual: 'litter_box.usual_title',
  fewer: 'litter_box.fewer_title',
  more: 'litter_box.more_title',
} as const satisfies Record<string, TranslationKey>;

/** How far back a visit that left next to nothing is worth a mention. */
const SMALL_PEE_HOURS = 48;

/** The words the litter box card and its page share. */
export function useLitterWording(petName: string) {
  const { t } = useTranslation();
  const { formatTime, formatDateTime, formatDayMonth, timezone } =
    useFormatters();

  const formatDay = (date: string) =>
    formatDayMonth(parseCalendarDate(date, timezone));

  /** The time alone for today, with its date for any other day. */
  const formatMoment = (timestamp: string) => {
    const at = new Date(timestamp);
    const isToday =
      formatCalendarDate(at, timezone) ===
      formatCalendarDate(new Date(), timezone);
    return isToday ? formatTime(at) : formatDateTime(at);
  };

  const elapsed = (timestamp: string | null) => {
    if (timestamp === null) return t('litter_box.none_recorded');
    const at = new Date(timestamp);
    const now = new Date();
    const hours = differenceInHours(now, at);
    if (hours < 1) {
      const count = Math.max(0, differenceInMinutes(now, at));
      return t('litter_box.ago_minutes', { count });
    }
    if (hours < 24) return t('litter_box.ago_hours', { count: hours });
    return t('litter_box.ago_days', { count: differenceInDays(now, at) });
  };

  /** The counts alone; what to do about them is the verdict's to say. */
  const comparison = (summary: LitterSummaryResponseDTO): LitterVerdict => {
    const { verdict, recent_pees, usual_pees } = summary;
    if (verdict === 'learning') {
      return {
        title: t('litter_box.learning_title'),
        text: t('litter_box.learning_text', {
          pet: petName,
          done: summary.good_days,
          needed: summary.early_after_days,
        }),
        isOutside: false,
      };
    }
    if (verdict === 'gap' || recent_pees === null || usual_pees === null) {
      return {
        title: t('litter_box.gap_title'),
        text: t('litter_box.gap_text'),
        isOutside: false,
      };
    }
    const isEarly = summary.good_days < summary.firm_after_days;
    const isOutside = verdict !== 'usual';
    const range = isEarly
      ? t('litter_box.early_range', {
          ...usual_pees,
          days: summary.firm_after_days,
        })
      : t('litter_box.usual_range', { ...usual_pees, pet: petName });
    return {
      title:
        isEarly && !isOutside
          ? t('litter_box.early_title')
          : t(COMPARED_TITLES[verdict]),
      text: [t('litter_box.recent', { count: recent_pees }), range].join(' '),
      isOutside,
    };
  };

  const smallPees = ({ small_pees }: LitterSummaryResponseDTO) => {
    const now = new Date();
    const count = small_pees.filter(
      (timestamp) => differenceInHours(now, timestamp) < SMALL_PEE_HOURS,
    ).length;
    return count === 0 ? [] : [t('litter_box.small_pees', { count })];
  };

  const longGap = (
    { hours }: { hours: number | null },
    isIncomplete: boolean,
  ): LitterVerdict => ({
    title:
      hours === null
        ? t('litter_box.never_title')
        : t('litter_box.long_gap_title', { count: Math.floor(hours / 24) }),
    text: [
      ...(isIncomplete ? [t('litter_box.long_gap_incomplete')] : []),
      t('litter_box.long_gap_advice', { pet: petName }),
    ].join(' '),
    isOutside: true,
  });

  const verdict = (summary: LitterSummaryResponseDTO): LitterVerdict => {
    const main = mainVerdict(summary);
    return { ...main, text: [main.text, ...smallPees(summary)].join(' ') };
  };

  /**
   * A long time without a pee outranks everything, a dark box included. Then
   * a count that is off, then a missed part of today.
   */
  const mainVerdict = (summary: LitterSummaryResponseDTO): LitterVerdict => {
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
    const compared = comparison(summary);
    if (summary.verdict === 'fewer' || summary.verdict === 'more') {
      const advice = t(`litter_box.${summary.verdict}_advice`, {
        pet: petName,
      });
      return { ...compared, text: `${compared.text} ${advice}` };
    }
    if (!summary.today_incomplete) return compared;
    const today = summary.days.at(-1);
    return {
      title: t('litter_box.incomplete_title'),
      text: today?.pees
        ? t('litter_box.incomplete_some')
        : t('litter_box.incomplete_none'),
      isOutside: false,
    };
  };

  const trust = (summary: LitterSummaryResponseDTO): LitterTrust | null => {
    const { boxes } = summary;
    if (boxes.length === 0) return null;
    const offline = boxes.filter((box) => !box.working);
    if (offline.length > 0) {
      return {
        lines: offline.map(({ name, last_seen }) =>
          last_seen
            ? t('litter_box.box_offline', {
                name,
                time: formatMoment(last_seen),
              })
            : t('litter_box.box_offline_unknown', { name }),
        ),
        isWorking: false,
      };
    }
    if (summary.today_incomplete) {
      return { lines: [t('litter_box.boxes_partly')], isWorking: false };
    }
    return { lines: [allWorking(boxes.length)], isWorking: true };
  };

  const allWorking = (count: number) => {
    if (count === 1) return t('litter_box.box_working');
    if (count === 2) return t('litter_box.boxes_working_both');
    return t('litter_box.boxes_working_all', { count });
  };

  const boxDetail = (box: LitterBoxStateDTO) => {
    if (box.last_seen === null) return t('litter_box.box_never');
    const time = formatMoment(box.last_seen);
    if (!box.working) return t('litter_box.box_no_contact', { time });
    return box.sleeps
      ? t('litter_box.box_checked_in', { time })
      : t('litter_box.box_always_on');
  };

  return {
    verdict,
    comparison,
    trust,
    boxDetail,
    elapsed,
    formatDay,
    formatMoment,
  };
}
