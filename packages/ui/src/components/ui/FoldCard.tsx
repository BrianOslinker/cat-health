import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { Card } from './Card';
import './FoldCard.css';

interface FoldCardProps {
  title: string;
  /** How things stand inside, readable without opening it. */
  status?: React.ReactNode;
  /** Opens by itself when this turns true. */
  open?: boolean;
  children: React.ReactNode;
}

/** A card folded to its heading, for what is only sometimes wanted. */
const FoldCard: React.FC<FoldCardProps> = ({
  title,
  status,
  open,
  children,
}) => (
  <Card className="fold-card">
    <details open={open}>
      <summary>
        <h2>{title}</h2>
        {status && <span className="fold-card-status">{status}</span>}
        <ChevronDown aria-hidden="true" />
      </summary>
      <div className="fold-card-body">{children}</div>
    </details>
  </Card>
);

export { FoldCard, type FoldCardProps };
