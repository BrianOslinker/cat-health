import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import './Fold.css';

interface FoldProps {
  title: string;
  /** How things stand inside, readable without opening it. */
  status?: React.ReactNode;
  /** Opens by itself when this turns true. */
  open?: boolean;
  /** For a footnote to the card it stands in, rather than a heading of its own. */
  isQuiet?: boolean;
  children: React.ReactNode;
}

/** A section folded to its heading, for what is only sometimes wanted. */
const Fold: React.FC<FoldProps> = ({
  title,
  status,
  open,
  isQuiet = false,
  children,
}) => (
  <details className={cn('fold', isQuiet && 'fold--quiet')} open={open}>
    <summary>
      <h2>{title}</h2>
      {status && <span className="fold-status">{status}</span>}
      <ChevronDown className="fold-chevron" aria-hidden="true" />
    </summary>
    <div className="fold-body">{children}</div>
  </details>
);

export { Fold, type FoldProps };
