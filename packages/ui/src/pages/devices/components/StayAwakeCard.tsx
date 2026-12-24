import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { StayAwakeDTO } from 'shared';
import { ExternalLink } from 'lucide-react';
import { apiErrorMessage } from '@/api/apiClient';
import { Callout } from '@/components/ui/Callout';
import {
  CardList,
  CardListContent,
  CardListItem,
} from '@/components/ui/CardList';
import { Switch } from '@/components/ui/Switch';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import {
  useSetStayAwake,
  useStayAwake,
} from '@/hooks/queries/stayAwakeQueries';
import './StayAwakeCard.css';

/** Keeps a sleeping box up for a while, and links to its web page while it is. */
export const StayAwakeCard: React.FC<{ deviceId: number }> = ({ deviceId }) => {
  const { t } = useTranslation();
  const { formatTime } = useFormatters();
  const { data, error: loadError } = useStayAwake(deviceId);
  const change = useSetStayAwake(deviceId);
  const titleId = React.useId();
  const statusId = React.useId();

  const status = ({ state, until, nextCheckIn, webPage }: StayAwakeDTO) => {
    if (state === 'awake' && until) {
      return t('stay_awake.awake_until', { time: formatTime(new Date(until)) });
    }
    if (state === 'waiting') {
      return nextCheckIn
        ? t('stay_awake.waiting_due', {
            time: formatTime(new Date(nextCheckIn)),
          })
        : t('stay_awake.waiting');
    }
    return webPage ? t('stay_awake.up_for_now') : t('stay_awake.help');
  };

  const failure = () => {
    if (change.error) {
      return apiErrorMessage(change.error, t('stay_awake.change_error'));
    }
    return loadError ? t('stay_awake.load_error') : null;
  };

  const isOn = change.isPending
    ? change.variables
    : data !== undefined && data.state !== 'off';

  return (
    <section className="stay-awake-card">
      <CardList variant="bare">
        <CardListItem
          trailing={
            <Switch
              checked={isOn}
              disabled={!data || change.isPending}
              aria-labelledby={titleId}
              aria-describedby={statusId}
              onCheckedChange={(on) => change.mutate(on)}
            />
          }
        >
          <CardListContent
            title={<span id={titleId}>{t('stay_awake.title')}</span>}
            description={
              <span id={statusId} role="status">
                {data ? status(data) : null}
              </span>
            }
          />
        </CardListItem>
        {data?.webPage ? (
          <CardListItem>
            <a href={data.webPage} target="_blank" rel="noreferrer">
              {t('stay_awake.open_page')}
              <ExternalLink size={16} aria-hidden="true" />
            </a>
          </CardListItem>
        ) : null}
      </CardList>
      <Callout tone="error" message={failure()} />
    </section>
  );
};
