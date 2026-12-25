import * as React from 'react';
import type { IntakeKind } from 'shared';

import { Card, CardContent } from '@/components/ui/Card';
import { ReadoutGrid, type Readout } from '@/components/ui/ReadoutGrid';
import { cn } from '@/lib/utils';

import './DietaryNeedsSummary.css';

/** A readout in words, so it can be spoken as well as drawn. */
interface CardReadout extends Readout {
  label: string;
  value: string;
}

interface DietaryNeedsCard {
  kind: IntakeKind;
  icon: React.ReactNode;
  title: string;
  /** The leading number ("52") or band ("178–256") as text, or the words for having none. */
  range: string;
  /** What the range is in ("kcal a day"); null when there is no band. */
  unit: string | null;
  /** What the leading number is of, under it. */
  detail?: string;
  readouts: readonly CardReadout[];
  /** A warning above the numbers. */
  warning?: string;
  /** What pressing the card does, which its accessible name ends with. */
  openLabel: string;
}

interface DietaryNeedsSummaryProps {
  cards: readonly DietaryNeedsCard[];
  /** Opens the band's editor. */
  onOpen: (kind: DietaryNeedsCard['kind']) => void;
}

/** What the card says, then what pressing it does: a button's name hides its contents. */
function accessibleName(card: DietaryNeedsCard): string {
  const { title, range, unit, detail, warning, readouts, openLabel } = card;
  const lead = `${title}: ${unit === null ? range : `${range} ${unit}`}`;
  const rest = readouts.map(({ label, value }) => `${label}: ${value}`);
  return [lead, warning, detail, ...rest, openLabel]
    .filter((part) => part !== undefined)
    .join('. ');
}

/** A pet's bands on the Health hub: one card a band, each the button that opens its editor. */
const DietaryNeedsSummary: React.FC<DietaryNeedsSummaryProps> = ({
  cards,
  onOpen,
}) => (
  <div className="dietary-needs-summary">
    {cards.map((card) => (
      <button
        key={card.kind}
        type="button"
        className={cn('dietary-needs-card', card.kind)}
        aria-label={accessibleName(card)}
        onClick={() => onOpen(card.kind)}
      >
        <Card>
          <CardContent>
            <div className="dietary-needs-card-body">
              <div className="dietary-needs-card-head">
                <span className="dietary-needs-card-icon">{card.icon}</span>
                {card.title}
              </div>
              {card.warning !== undefined && (
                <p className="dietary-needs-card-warning">{card.warning}</p>
              )}
              <div className="dietary-needs-card-range">
                <span className="dietary-needs-card-numbers">{card.range}</span>
                {card.unit !== null && (
                  <span className="dietary-needs-card-unit">{card.unit}</span>
                )}
                {card.detail !== undefined && (
                  <span className="dietary-needs-card-detail">
                    {card.detail}
                  </span>
                )}
              </div>
              <ReadoutGrid columns={2} readouts={card.readouts} />
            </div>
          </CardContent>
        </Card>
      </button>
    ))}
  </div>
);

export {
  DietaryNeedsSummary,
  type DietaryNeedsSummaryProps,
  type DietaryNeedsCard,
  type CardReadout,
};
