import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { WeighInDTO } from 'shared';

import { Button } from '@/components/ui/Button';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';

import { useWeighBoxes } from './useWeighBoxes';
import { useWeightWording } from './useWeightWording';
import { boxKey, boxColor, byDay } from './weighInModel';
import './WeighInList.css';

/** Days listed before asking for more. */
const PAGE_DAYS = 14;

/** Each weigh-in, newest first, with the box that took it. */
const WeighInList: React.FC<{ weighIns: readonly WeighInDTO[] }> = ({
  weighIns,
}) => {
  const { t } = useTranslation();
  const { formatTime } = useFormatters();
  const { formatWeight, formatDay } = useWeightWording();
  const [shown, setShown] = React.useState(PAGE_DAYS);
  const boxes = new Map(useWeighBoxes(weighIns).map((box) => [box.key, box]));
  const days = byDay(weighIns);

  return (
    <div className="weigh-in-list">
      {days.slice(0, shown).map(({ date, weighIns: day }) => (
        <section key={date}>
          <h3>{formatDay(date)}</h3>
          <ul>
            {day.map((weighIn) => {
              const box = boxes.get(boxKey(weighIn));
              return (
                <li key={`${weighIn.timestamp}-${boxKey(weighIn)}`}>
                  <span className="weigh-in-list-time">
                    {formatTime(new Date(weighIn.timestamp))}
                  </span>
                  <strong>{formatWeight(weighIn.weight_g)}</strong>
                  <span className="weigh-in-list-box">
                    {box && (
                      <span
                        className="weigh-in-list-swatch"
                        style={{ background: boxColor(box) }}
                        aria-hidden="true"
                      />
                    )}
                    {weighIn.device_name ?? t('weight_page.typed_in')}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {days.length > shown && (
        <Button
          variant="neutral"
          size="sm"
          onClick={() => setShown(shown + PAGE_DAYS)}
        >
          {t('weight_page.show_earlier')}
        </Button>
      )}
    </div>
  );
};

export default WeighInList;
