import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent } from '@/components/ui/Card';
import { Fold } from '@/components/ui/Fold';

interface SetupFoldProps {
  /** Opens it while something in it is under way. */
  open?: boolean;
  children: React.ReactNode;
}

/** What is only needed when a box is set up or its scale is off. */
export const SetupFold: React.FC<SetupFoldProps> = ({ open, children }) => {
  const { t } = useTranslation();
  return (
    <Card>
      <CardContent noPadding>
        <Fold title={t('devices.litterbox_page.setup')} open={open}>
          {children}
        </Fold>
      </CardContent>
    </Card>
  );
};
