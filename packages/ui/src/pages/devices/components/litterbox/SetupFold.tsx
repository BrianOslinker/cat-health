import * as React from 'react';
import { Card, CardContent } from '@/components/ui/Card';
import { Fold } from '@/components/ui/Fold';

interface SetupFoldProps {
  title: string;
  /** Opens it while something in it is under way. */
  open?: boolean;
  children: React.ReactNode;
}

/** What is only needed when a box is set up or its scale is off. */
export const SetupFold: React.FC<SetupFoldProps> = ({
  title,
  open,
  children,
}) => {
  return (
    <Card>
      <CardContent noPadding>
        <Fold title={title} open={open}>
          {children}
        </Fold>
      </CardContent>
    </Card>
  );
};
