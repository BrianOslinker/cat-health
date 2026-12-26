interface DurationFormatInstance {
  format(duration: { seconds?: number; minutes?: number }): string;
}

interface DurationFormatConstructor {
  new (locale: string, options?: { style?: string }): DurationFormatInstance;
}

function getDurationFormatCtor(): DurationFormatConstructor | undefined {
  const globalIntl = globalThis.Intl as typeof globalThis.Intl & {
    DurationFormat?: DurationFormatConstructor;
  };
  return globalIntl.DurationFormat;
}

const formatterCache = new Map<string, DurationFormatInstance>();

const getFormatter = (locale: string): DurationFormatInstance | undefined => {
  const DurationFormat = getDurationFormatCtor();
  if (!DurationFormat) return undefined;

  const cached = formatterCache.get(locale);
  if (cached) return cached;

  const formatter = new DurationFormat(locale, { style: 'narrow' });
  formatterCache.set(locale, formatter);
  return formatter;
};

/** A length of time as "2m 47s", or "55s" under a minute. */
export const formatDuration = (duration: number, locale: string): string => {
  const whole = Math.round(duration);
  const minutes = Math.floor(whole / 60);
  const seconds = whole % 60;
  if (minutes === 0) return `${seconds}s`;
  return (
    getFormatter(locale)?.format({ minutes, seconds }) ??
    `${minutes}m ${seconds}s`
  );
};
