import * as React from 'react';
import { Link } from 'react-router';
import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Toilet,
  TriangleAlert,
} from 'lucide-react';
import { Card, CardAction, CardHeader, CardTitle } from '@/components/ui/Card';
import type { LitterTrust, LitterVerdict } from '../useLitterWording';
import LitterDayGrid, { type LitterDayGridProps } from './LitterDayGrid';
import LitterLastVisits, {
  type LitterLastVisitsProps,
} from './LitterLastVisits';
import LitterVerdictBlock from './LitterVerdictBlock';
import './LitterBoxCard.css';

export type LitterBoxCardState =
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'data';
      verdict: LitterVerdict;
      today: string | null;
      trust: LitterTrust | null;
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
    <CardHeader>
      <Toilet aria-hidden="true" />
      <CardTitle role="heading" aria-level={2}>
        {labels.title}
      </CardTitle>
      <CardAction>
        <Link
          className="litter-box-card-details"
          to={DETAILS_PATH}
          aria-label={labels.openDetails}
        >
          {labels.details}
          <ChevronRight size={18} aria-hidden="true" />
        </Link>
      </CardAction>
    </CardHeader>
    {state.status === 'loading' && (
      <p className="litter-box-card-note">{labels.loading}</p>
    )}
    {state.status === 'error' && (
      <p className="litter-box-card-note">{labels.error}</p>
    )}
    {state.status === 'data' && (
      <div className="litter-box-card-body">
        <div>
          <LitterVerdictBlock
            heading={state.verdict.title}
            level={3}
            text={state.verdict.text}
            today={state.today}
            isOutside={state.verdict.isOutside}
          />
          {state.trust && <TrustLine {...state.trust} />}
        </div>
        <div>
          <LitterLastVisits {...state.lastVisits} />
          <LitterDayGrid {...state.grid} />
        </div>
      </div>
    )}
    <Link className="litter-box-card-vet" to={`${DETAILS_PATH}#vet`}>
      <CircleAlert size={18} aria-hidden="true" />
      <span>
        {labels.vetLine} <strong>{labels.vetAction}</strong>
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </Link>
  </Card>
);

function TrustLine({ lines, isWorking }: LitterTrust) {
  return (
    <div
      className={
        isWorking ? 'litter-box-card-trust' : 'litter-box-card-trust warning'
      }
    >
      {isWorking ? (
        <CircleCheck size={18} aria-hidden="true" />
      ) : (
        <TriangleAlert size={18} aria-hidden="true" />
      )}
      <div>
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </div>
  );
}

export default LitterBoxCardView;
