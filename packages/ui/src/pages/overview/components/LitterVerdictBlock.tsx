import * as React from 'react';
import { TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import './LitterVerdictBlock.css';

interface LitterVerdictBlockProps extends React.ComponentProps<'div'> {
  heading: string;
  text: string;
  isOutside: boolean;
}

/** What the counts say, in a line, and what that rests on. */
const LitterVerdictBlock = React.forwardRef<
  HTMLDivElement,
  LitterVerdictBlockProps
>(({ heading, text, isOutside, className, ...props }, ref) => (
  <div className={cn('litter-verdict-block', className)} ref={ref} {...props}>
    <p className="litter-verdict-title">
      {isOutside && <TriangleAlert size={20} aria-hidden="true" />}
      {heading}
    </p>
    <p className="litter-verdict-text">{text}</p>
  </div>
));

LitterVerdictBlock.displayName = 'LitterVerdictBlock';

export { type LitterVerdictBlockProps };
export default LitterVerdictBlock;
