import * as React from 'react';
import { Card } from './Card';
import './FoldCard.css';

/** Folds that belong together, a line between them. */
const FoldCard: React.FC<React.PropsWithChildren> = ({ children }) => (
  <Card className="fold-card">{children}</Card>
);

export { FoldCard };
