import * as React from 'react';
import { CardHeader, CardTitle } from '@/components/ui/Card';
import { cn } from '@/lib/utils';
import './OverviewCardHeader.css';

interface OverviewCardHeaderProps extends Omit<
  React.ComponentProps<'div'>,
  'title'
> {
  icon: React.ReactNode;
  title: string;
}

/** What an Overview card is about; its children stand at the far end. */
const OverviewCardHeader = React.forwardRef<
  HTMLDivElement,
  OverviewCardHeaderProps
>(({ icon, title, className, children, ...props }, ref) => (
  <CardHeader
    className={cn('overview-card-header', className)}
    ref={ref}
    {...props}
  >
    <span className="overview-card-header-icon" aria-hidden="true">
      {icon}
    </span>
    <CardTitle
      className="overview-card-header-title"
      role="heading"
      aria-level={2}
    >
      {title}
    </CardTitle>
    {children}
  </CardHeader>
));

OverviewCardHeader.displayName = 'OverviewCardHeader';

export { type OverviewCardHeaderProps };
export default OverviewCardHeader;
