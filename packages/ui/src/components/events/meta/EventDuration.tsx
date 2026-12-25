import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Timer } from 'lucide-react';
import Timeline from '@/components/ui/Timeline';
import { formatDuration } from '@/lib/formatDuration';

interface EventDurationProps {
  /** Duration in seconds */
  duration: number;
}

const EventDuration: React.FC<EventDurationProps> = ({ duration }) => {
  const { i18n } = useTranslation();
  return (
    <Timeline.MetaItem>
      <Timer />
      {formatDuration(duration, i18n.language)}
    </Timeline.MetaItem>
  );
};

export default EventDuration;
