import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Scale } from 'lucide-react';
import type { GetEventListItemDTO } from 'shared';
import Timeline from '@/components/ui/Timeline';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import './ScaleMovementGroup.css';

interface ScaleMovementGroupProps {
  /** Newest first, as the list is. */
  events: readonly GetEventListItemDTO[];
  /** The rows it folds. */
  children: React.ReactNode;
}

/** Scale movements that follow each other, folded to one row. */
const ScaleMovementGroup: React.FC<ScaleMovementGroupProps> = ({
  events,
  children,
}) => {
  const { t } = useTranslation();
  const { formatEventTimeOfDay } = useFormatters();
  const [isOpen, setIsOpen] = React.useState(false);

  const timeOf = (event: GetEventListItemDTO | undefined) =>
    event &&
    formatEventTimeOfDay(new Date(event.timestamp), event.timestamp_precision);
  const from = timeOf(events.at(-1));
  const to = timeOf(events.at(0));

  return (
    <>
      {/* The button has no handler of its own: its click is the row's. */}
      <Timeline.Item
        className="scale-movement-group"
        onClick={() => setIsOpen((wasOpen) => !wasOpen)}
      >
        <Timeline.Icon>
          <Scale aria-hidden />
        </Timeline.Icon>
        <Timeline.Content>
          <Timeline.Header>
            <Timeline.Timestamp>
              {from === to ? to : t('events.time_range', { from, to })}
            </Timeline.Timestamp>
            <Timeline.TitleGroup>
              <button type="button" aria-expanded={isOpen}>
                <Timeline.Title>
                  {t('events.scale_movements', { count: events.length })}
                </Timeline.Title>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            </Timeline.TitleGroup>
          </Timeline.Header>
        </Timeline.Content>
      </Timeline.Item>
      {isOpen && children}
    </>
  );
};

export default ScaleMovementGroup;
