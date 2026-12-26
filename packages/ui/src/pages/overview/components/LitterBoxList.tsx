import * as React from 'react';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { StatusPill } from '@/components/ui/StatusPill';
import { cn } from '@/lib/utils';
import './LitterBoxList.css';

export interface LitterBoxRow {
  key: number;
  name: string;
  detail: string;
  status: LitterBoxStatus;
}

interface LitterBoxStatus {
  label: string;
  isFine: boolean;
}

interface LitterBoxListProps extends React.ComponentProps<'ul'> {
  boxes: readonly LitterBoxRow[];
}

/** Whether each box can be trusted, a row apiece. */
const LitterBoxList = React.forwardRef<HTMLUListElement, LitterBoxListProps>(
  ({ boxes, className, ...props }, ref) => (
    <ul className={cn('litter-box-list', className)} ref={ref} {...props}>
      {boxes.map((box) => (
        <LitterBoxListRow
          key={box.key}
          name={box.name}
          detail={box.detail}
          action={<LitterBoxStatusPill {...box.status} />}
        />
      ))}
    </ul>
  ),
);

LitterBoxList.displayName = 'LitterBoxList';

/** How one box stands, or all of them together. */
function LitterBoxStatusPill({ label, isFine }: LitterBoxStatus) {
  const Icon = isFine ? CircleCheck : TriangleAlert;
  return (
    <StatusPill variant={isFine ? 'neutral' : 'warn'}>
      <Icon size={14} aria-hidden="true" />
      {label}
    </StatusPill>
  );
}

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

export { LitterBoxListRow, LitterBoxStatusPill, type LitterBoxListProps };
export default LitterBoxList;
