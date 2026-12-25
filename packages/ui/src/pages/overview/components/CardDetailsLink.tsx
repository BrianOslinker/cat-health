import * as React from 'react';
import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { CardAction } from '@/components/ui/Card';
import { cn } from '@/lib/utils';
import './CardDetailsLink.css';

type CardDetailsLinkProps = React.ComponentProps<typeof Link>;

/** Opens a card's own page, from anywhere on the card. */
const CardDetailsLink = React.forwardRef<
  HTMLAnchorElement,
  CardDetailsLinkProps
>(({ className, children, ...props }, ref) => (
  <CardAction>
    <Link className={cn('card-details-link', className)} ref={ref} {...props}>
      {children}
      <ChevronRight size={18} aria-hidden="true" />
    </Link>
  </CardAction>
));

CardDetailsLink.displayName = 'CardDetailsLink';

export { type CardDetailsLinkProps };
export default CardDetailsLink;
