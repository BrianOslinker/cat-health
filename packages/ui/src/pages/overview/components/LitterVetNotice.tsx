import * as React from 'react';
import { ChevronDown, CircleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import './LitterVetNotice.css';

interface Words {
  question: string;
  action: string;
}

interface LitterVetNoticeProps extends React.ComponentProps<'aside'> {
  /** What it says folded: never less than when to call, and that it is now. */
  brief: Words;
  full: Words & { detail: string };
  /** Opens by itself when this turns true. */
  isOpen: boolean;
}

/** The signs that cannot wait, which no litter box can see. */
const LitterVetNotice = React.forwardRef<HTMLElement, LitterVetNoticeProps>(
  ({ brief, full, isOpen, className, ...props }, ref) => (
    <aside className={cn('litter-vet-notice', className)} ref={ref} {...props}>
      <details open={isOpen}>
        <summary>
          <span className="litter-vet-brief">
            {brief.question} <strong>{brief.action}</strong>
          </span>
          <span className="litter-vet-question">
            <CircleAlert size={22} aria-hidden="true" />
            {full.question}
          </span>
          <ChevronDown
            className="litter-vet-chevron"
            size={20}
            aria-hidden="true"
          />
        </summary>
        <div className="litter-vet-body">
          <p className="litter-vet-action">{full.action}</p>
          <p>{full.detail}</p>
        </div>
      </details>
    </aside>
  ),
);

LitterVetNotice.displayName = 'LitterVetNotice';

export { type LitterVetNoticeProps };
export default LitterVetNotice;
