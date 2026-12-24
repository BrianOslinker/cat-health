import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { BoxClean, BoxOrdersDTO } from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Fold } from '@/components/ui/Fold';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import {
  useBoxOrders,
  useOrderBoxClean,
} from '@/hooks/queries/boxOrdersQueries';
import type { TranslationKey } from '@/lib/translationKey';
import { isWaiting, useWaitText } from './useWaitText';
import './BoxCommand.css';
import './CleanCorrections.css';

const WORDS = {
  scoop: {
    label: 'devices.litterbox_page.scoop_missed',
    question: 'devices.litterbox_page.scoop_question',
    explanation: 'box_orders.scoop_explanation',
    confirm: 'devices.litterbox_page.scoop_confirm',
  },
  deep_clean: {
    label: 'devices.litterbox_page.deep_clean_missed',
    question: 'devices.litterbox_page.deep_clean_question',
    explanation: 'devices.litterbox_page.deep_clean_explanation',
    confirm: 'devices.litterbox_page.deep_clean_confirm',
  },
} as const satisfies Record<BoxClean, Record<string, TranslationKey>>;

interface MissedCleanProps {
  deviceId: number;
  orders: BoxOrdersDTO;
  what: BoxClean;
  /** Why there is nothing to tell the box. */
  blockedBy?: string;
}

/** One kind of clean to tell a sleeping box about, and what came of it. */
const MissedClean: React.FC<MissedCleanProps> = ({
  deviceId,
  orders,
  what,
  blockedBy,
}) => {
  const { t } = useTranslation();
  const { formatDateTime } = useFormatters();
  const waitText = useWaitText();
  const tell = useOrderBoxClean(deviceId);
  const [isAsking, setIsAsking] = React.useState(false);

  const order = orders.clean?.what === what ? orders.clean : null;
  const waits = isWaiting(order?.state);
  const words = WORDS[what];

  const status = () => {
    if (tell.error) {
      return apiErrorMessage(tell.error, t('box_orders.save_error'));
    }
    switch (order?.state) {
      case undefined:
        return blockedBy;
      case 'waiting':
      case 'not_taken':
        return waitText(orders, order.state);
      case 'applied':
        return t('box_orders.clean_applied', {
          time: formatDateTime(new Date(order.at)),
        });
      case 'changed':
        return t('box_orders.clean_changed');
      case 'refused':
        return t('box_orders.clean_refused');
    }
  };

  return (
    <div className="box-command">
      {waits ? (
        <Button
          type="button"
          variant="outline"
          disabled={tell.isPending}
          onClick={() => tell.mutate(null)}
        >
          {t('box_orders.take_back_clean', { clean: t(words.label) })}
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          // The box is told of one clean at a time.
          disabled={
            tell.isPending ||
            blockedBy !== undefined ||
            isWaiting(orders.clean?.state)
          }
          onClick={() => setIsAsking(true)}
        >
          {t(words.label)}
        </Button>
      )}
      <p role="status">{status()}</p>
      <ConfirmDialog
        open={isAsking}
        title={t(words.question)}
        description={t(words.explanation)}
        confirmLabel={t(words.confirm)}
        onConfirm={() => {
          setIsAsking(false);
          tell.mutate(what);
        }}
        onCancel={() => setIsAsking(false)}
      />
    </div>
  );
};

/** Tells a box that sleeps about a clean it did not notice. */
export const MissedCleans: React.FC<{ deviceId: number }> = ({ deviceId }) => {
  const { t } = useTranslation();
  const { data: orders } = useBoxOrders(deviceId);
  if (!orders) return null;

  return (
    <Fold title={t('devices.litterbox_page.corrections')} isQuiet>
      <div className="clean-corrections">
        <p>{t('devices.litterbox_page.corrections_text')}</p>
        <MissedClean
          deviceId={deviceId}
          orders={orders}
          what="scoop"
          blockedBy={
            orders.isAtZero
              ? t('devices.litterbox_page.already_zero')
              : undefined
          }
        />
        <MissedClean deviceId={deviceId} orders={orders} what="deep_clean" />
      </div>
    </Fold>
  );
};
