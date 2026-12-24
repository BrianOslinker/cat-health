import * as React from 'react';
import { TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { LitterWarningWords } from '../useLitterWording';
import './LitterWarning.css';

type LitterWarningProps = LitterWarningWords & React.ComponentProps<'div'>;

/** Something to act on, set apart from the readings. */
const LitterWarning = React.forwardRef<HTMLDivElement, LitterWarningProps>(
  ({ lines, advice, className, ...props }, ref) => (
    <div className={cn('litter-warning', className)} ref={ref} {...props}>
      <TriangleAlert size={18} aria-hidden="true" />
      <div>
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {advice && <p className="litter-warning-advice">{advice}</p>}
      </div>
    </div>
  ),
);

LitterWarning.displayName = 'LitterWarning';

export { type LitterWarningProps };
export default LitterWarning;
