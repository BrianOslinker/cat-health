import * as React from 'react';
import { cn } from '@/lib/utils';
import './LitterMark.css';

/**
 * What one mark stands for: `small` is a pee too small to count, `nothing` a
 * visit that left no pee or poop.
 */
export type LitterMarkKind = 'pee' | 'poop' | 'small' | 'nothing' | 'unknown';

interface LitterMarkProps extends React.ComponentProps<'i'> {
  kind: LitterMarkKind;
  /** A visit that calls for a look. */
  isRinged?: boolean;
}

/** One visit in a chart, or in the key to it. */
const LitterMark = React.forwardRef<HTMLElement, LitterMarkProps>(
  ({ kind, isRinged = false, className, ...props }, ref) => (
    <i
      className={cn('litter-mark', kind, { ringed: isRinged }, className)}
      ref={ref}
      {...props}
    />
  ),
);

LitterMark.displayName = 'LitterMark';

export { type LitterMarkProps };
export default LitterMark;
