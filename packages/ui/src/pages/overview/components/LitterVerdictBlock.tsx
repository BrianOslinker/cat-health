import * as React from 'react';
import { TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import './LitterVerdictBlock.css';

interface LitterVerdictBlockProps extends React.ComponentProps<'div'> {
  heading: string;
  /** Where the heading sits under the page's own. */
  level: 2 | 3;
  text: string;
  /** Today's count, kept apart from the comparison; null without a box. */
  today?: string | null;
  isOutside: boolean;
  /** Sets the heading no larger than the text. */
  isQuiet?: boolean;
}

/** What the counts say, in a line, and what that rests on. */
const LitterVerdictBlock = React.forwardRef<
  HTMLDivElement,
  LitterVerdictBlockProps
>(
  (
    {
      heading,
      level,
      text,
      today,
      isOutside,
      isQuiet = false,
      className,
      ...props
    },
    ref,
  ) => (
    <div
      className={cn(
        'litter-verdict-block',
        isQuiet && 'litter-verdict-block--quiet',
        className,
      )}
      ref={ref}
      {...props}
    >
      <p className="litter-verdict-title" role="heading" aria-level={level}>
        {isOutside && <TriangleAlert size={20} aria-hidden="true" />}
        {heading}
      </p>
      <p className="litter-verdict-text">{text}</p>
      {today && <p className="litter-verdict-today">{today}</p>}
    </div>
  ),
);

LitterVerdictBlock.displayName = 'LitterVerdictBlock';

export { type LitterVerdictBlockProps };
export default LitterVerdictBlock;
