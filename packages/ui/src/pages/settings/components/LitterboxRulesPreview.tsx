import * as React from 'react';
import {
  LabelValueRows,
  type LabelValueRow,
} from '@/components/ui/LabelValueRows';
import './LitterboxRulesPreview.css';

interface LitterboxRulesPreviewProps extends React.ComponentProps<'div'> {
  /** One line each, already worded. */
  summary: readonly string[];
  rows: readonly LabelValueRow[];
  /** Stands for the rows left out. */
  more?: string;
}

/** What a preview of the rules came to: the totals, then one visit a line. */
const LitterboxRulesPreview = React.forwardRef<
  HTMLDivElement,
  LitterboxRulesPreviewProps
>(({ summary, rows, more, ...props }, ref) => (
  <div className="litterbox-rules-preview" ref={ref} {...props}>
    <div className="preview-summary" role="status">
      {summary.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
    <LabelValueRows rows={rows} />
    {more ? <p className="preview-more">{more}</p> : null}
  </div>
));

LitterboxRulesPreview.displayName = 'LitterboxRulesPreview';

export { LitterboxRulesPreview, type LitterboxRulesPreviewProps };
