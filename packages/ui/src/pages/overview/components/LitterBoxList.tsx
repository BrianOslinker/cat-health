import * as React from 'react';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { StatusPill } from '@/components/ui/StatusPill';
import { cn } from '@/lib/utils';
import './LitterBoxList.css';

export interface LitterBoxRow {
  key: number;
  name: string;
  detail: string;
  status: { label: string; isFine: boolean };
}

interface LitterBoxListProps extends React.ComponentProps<'ul'> {
  boxes: readonly LitterBoxRow[];
  /** A last row that is not a box: visits still to be sorted out. */
  children?: React.ReactNode;
}

/** Whether each box can be trusted, a row apiece. */
const LitterBoxList = React.forwardRef<HTMLUListElement, LitterBoxListProps>(
  ({ boxes, children, className, ...props }, ref) => (
    <ul className={cn('litter-box-list', className)} ref={ref} {...props}>
      {boxes.map((box) => (
        <LitterBoxListRow
          key={box.key}
          name={box.name}
          detail={box.detail}
          action={
            <StatusPill variant={box.status.isFine ? 'neutral' : 'warn'}>
              {box.status.isFine ? (
                <CircleCheck size={14} aria-hidden="true" />
              ) : (
                <TriangleAlert size={14} aria-hidden="true" />
              )}
              {box.status.label}
            </StatusPill>
          }
        />
      ))}
      {children}
    </ul>
  ),
);

LitterBoxList.displayName = 'LitterBoxList';

interface LitterBoxListRowProps {
  name: string;
  detail: string;
  action: React.ReactNode;
}

function LitterBoxListRow({ name, detail, action }: LitterBoxListRowProps) {
  return (
    <li>
      <div>
        <strong>{name}</strong>
        <span>{detail}</span>
      </div>
      {action}
    </li>
  );
}

export { LitterBoxListRow, type LitterBoxListProps };
export default LitterBoxList;
