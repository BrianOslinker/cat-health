import * as React from 'react';
import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { LitterboxIcon } from '@/components/icons/LitterboxIcon';
import { Card } from '@/components/ui/Card';
import type { LitterVerdict, LitterWarningWords } from '../useLitterWording';
import CardDetailsLink from './CardDetailsLink';
import LitterDayGrid, { type LitterDayGridProps } from './LitterDayGrid';
import LitterLastVisits, {
  type LitterLastVisitsProps,
} from './LitterLastVisits';
import LitterVerdictBlock from './LitterVerdictBlock';
import LitterWarning from './LitterWarning';
import OverviewCardHeader from './OverviewCardHeader';
import './LitterBoxCard.css';

export type LitterBoxCardState =
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'data';
      verdict: LitterVerdict | null;
      warnings: LitterWarningWords[];
      lastVisits: Pick<LitterLastVisitsProps, 'pee' | 'poop'>;
      grid: Omit<LitterDayGridProps, 'className'>;
    };

export interface LitterBoxCardViewProps {
  state: LitterBoxCardState;
  labels: {
    title: string;
    details: string;
    openDetails: string;
    loading: string;
    error: string;
    vetLine: string;
    vetAction: string;
  };
}

const DETAILS_PATH = '/overview/litterbox';

/** The vet line stands in every state: it matters most when the app knows least. */
const LitterBoxCardView: React.FC<LitterBoxCardViewProps> = ({
  state,
  labels,
}) => (
  <Card className="litter-box-card" isLoading={state.status === 'loading'}>
    <OverviewCardHeader icon={<LitterboxIcon />} title={labels.title}>
      <CardDetailsLink to={DETAILS_PATH} aria-label={labels.openDetails}>
        {labels.details}
      </CardDetailsLink>
    </OverviewCardHeader>
    {state.status === 'loading' && (
      <p className="litter-box-card-note">{labels.loading}</p>
    )}
    {state.status === 'error' && (
      <p className="litter-box-card-note">{labels.error}</p>
    )}
    {state.status === 'data' && (
      <div className="litter-box-card-body">
        <div className="litter-box-card-part">
          {state.verdict && (
            <LitterVerdictBlock
              heading={state.verdict.title}
              level={3}
              text={state.verdict.text}
              isOutside={state.verdict.isOutside}
            />
          )}
          {state.warnings.map((warning) => (
            <LitterWarning key={warning.lines.join()} {...warning} />
          ))}
        </div>
        <div className="litter-box-card-part">
          <LitterLastVisits {...state.lastVisits} />
          <LitterDayGrid {...state.grid} />
        </div>
      </div>
    )}
    <Link className="litter-box-card-vet" to={`${DETAILS_PATH}#vet`}>
      <span>
        {labels.vetLine} <strong>{labels.vetAction}</strong>
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </Link>
  </Card>
);

export default LitterBoxCardView;
