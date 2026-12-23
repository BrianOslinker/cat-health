import * as React from 'react';
import { CircleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import './LitterVetNotice.css';

interface LitterVetNoticeProps extends React.ComponentProps<'aside'> {
  question: string;
  action: string;
  detail: string;
}

/** The signs that cannot wait, which no litter box can see. */
const LitterVetNotice = React.forwardRef<HTMLElement, LitterVetNoticeProps>(
  ({ question, action, detail, className, ...props }, ref) => (
    <aside className={cn('litter-vet-notice', className)} ref={ref} {...props}>
      <CircleAlert size={22} aria-hidden="true" />
      <div>
        <p className="litter-vet-question">{question}</p>
        <p className="litter-vet-action">{action}</p>
        <p>{detail}</p>
      </div>
    </aside>
  ),
);

LitterVetNotice.displayName = 'LitterVetNotice';

export { type LitterVetNoticeProps };
export default LitterVetNotice;
