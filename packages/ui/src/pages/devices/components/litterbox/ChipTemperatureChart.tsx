import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { BatteryHistoryDays } from 'shared';
import { TimeLineChart } from '@/components/charts/TimeLineChart';
import { TimeLineReader } from '@/components/charts/TimeLineLayers';
import type { TimePoint } from '@/components/charts/timePath';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useBatteryHistory } from '@/hooks/queries/batteryQueries';
import { DEFAULT_HISTORY_DAYS } from '../historyDays';
import { HistoryRange } from '../HistoryRange';
import { temperatureTicks } from '../temperatureTicks';
import { useHistorySpan } from '../useHistorySpan';
import './ChipTemperatureChart.css';

/**
 * How warm a battery box's chip was over time. Left out for a box, or a server,
 * that gives no temperature.
 */
export const ChipTemperatureChart: React.FC<{ deviceId: number }> = ({
  deviceId,
}) => {
  const { t } = useTranslation();
  const { formatDateTime, formatNumber } = useFormatters();
  const spanOf = useHistorySpan();
  const [days, setDays] =
    React.useState<BatteryHistoryDays>(DEFAULT_HISTORY_DAYS);
  const [readAt, setReadAt] = React.useState<number | null>(null);
  const { data } = useBatteryHistory(deviceId, days);

  const temperatures = (data?.points ?? []).flatMap(
    ({ at, chipTempC }): TimePoint[] =>
      chipTempC == null ? [] : [{ at: Date.parse(at), value: chipTempC }],
  );
  if (!data || temperatures.length === 0) {
    // A shorter range can be empty, and the way back to a longer one must stay.
    return days === DEFAULT_HISTORY_DAYS ? null : (
      <div className="chip-temperature-chart">
        <HistoryRange days={days} onDaysChange={setDays} spanMs={0} />
      </div>
    );
  }

  const degrees = (value: number, digits = 1) =>
    t('battery_history.degrees', {
      value: formatNumber(value, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }),
    });
  // Boxes sent none at first, which would leave most of the chart empty.
  const { from, now, edge, spoken } = spanOf({
    from: new Date(temperatures[0].at).toISOString(),
    to: data.to,
  });
  const read = temperatures.find(({ at }) => at === readAt);
  const reading = read
    ? t('battery_history.temperature_point', {
        time: formatDateTime(new Date(read.at)),
        temperature: degrees(read.value),
      })
    : t('battery_history.hint');

  return (
    <div className="chip-temperature-chart">
      <p>{t('battery_history.temperature_text')}</p>
      <HistoryRange days={days} onDaysChange={setDays} spanMs={now - from} />
      <p>{reading}</p>
      <TimeLineChart
        points={temperatures}
        from={from}
        to={now}
        ticks={temperatureTicks(temperatures.map(({ value }) => value)).map(
          (value) => ({ value, label: degrees(value, 0) }),
        )}
        gapMs={data.gapMs}
        spoken={spoken(t('battery_history.temperature'), temperatures, degrees)}
      >
        <TimeLineReader
          at={readAt}
          onRead={setReadAt}
          label={t('battery_history.temperature_reading')}
          valueText={reading}
        />
      </TimeLineChart>
      <div className="chip-temperature-chart-axis" aria-hidden="true">
        <span>{edge(from)}</span>
        <span>{edge(now)}</span>
      </div>
    </div>
  );
};
