import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Sparkles } from 'lucide-react';
import type { EventAttributionSourceDTO } from 'shared';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Callout';
import './EventWhoBand.css';

interface EventWhoBandProps {
  /** What named the cat, or null when that is settled. */
  source: EventAttributionSourceDTO | null;
  /** What else about the visit to check before confirming it. */
  hint?: string;
  disabled: boolean;
  onConfirm: () => void;
}

/** What a person is asked to check, and one tap to say it is right. */
const EventWhoBand: React.FC<EventWhoBandProps> = ({
  source,
  hint,
  disabled,
  onConfirm,
}) => {
  const { t } = useTranslation();
  const confirmLabel = t('event_details.looks_right');
  return (
    <Callout
      className="event-who-band"
      tone="info"
      icon={
        <span className="event-who-band-glyph">
          <Sparkles size={18} />
        </span>
      }
    >
      <span className="event-who-band-row">
        <span>
          {source && t(`event_details.band_matched_${source}`)}
          {source && hint && <br />}
          {hint}
        </span>
        <Button
          type="button"
          variant="primary"
          icon
          title={confirmLabel}
          aria-label={confirmLabel}
          disabled={disabled}
          onClick={onConfirm}
        >
          <Check size={18} aria-hidden />
        </Button>
      </span>
    </Callout>
  );
};

export default EventWhoBand;
