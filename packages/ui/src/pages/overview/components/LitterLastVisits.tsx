import * as React from 'react';
import { Droplets } from 'lucide-react';
import PoopIcon from '@/components/icons/PoopIcon';
import { cn } from '@/lib/utils';
import './LitterLastVisits.css';

interface LastVisit {
  label: string;
  elapsed: string;
  /** A quieter line under it. */
  detail?: string;
}

interface LitterLastVisitsProps extends React.ComponentProps<'dl'> {
  pee: LastVisit;
  poop: LastVisit;
}

/** How long since each was last recorded. */
const LitterLastVisits = React.forwardRef<
  HTMLDListElement,
  LitterLastVisitsProps
>(({ pee, poop, className, ...props }, ref) => (
  <dl className={cn('litter-last-visits', className)} ref={ref} {...props}>
    {[
      { kind: 'pee', icon: <Droplets size={16} aria-hidden />, visit: pee },
      { kind: 'poop', icon: <PoopIcon size={16} aria-hidden />, visit: poop },
    ].map(({ kind, icon, visit }) => (
      <div key={kind}>
        <dt className={kind}>
          {icon}
          {visit.label}
        </dt>
        <dd>
          {visit.elapsed}
          {visit.detail && <small>{visit.detail}</small>}
        </dd>
      </div>
    ))}
  </dl>
));

LitterLastVisits.displayName = 'LitterLastVisits';

export { type LitterLastVisitsProps };
export default LitterLastVisits;
