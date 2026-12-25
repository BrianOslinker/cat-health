import * as React from 'react';
import { Card, CardContent } from '@/components/ui/Card';
import { SectionHeader } from '@/components/ui/SectionHeader';

interface SettingsSectionProps {
  title: string;
  children: React.ReactNode;
}

/** One card of a box's settings, under its heading. */
export const SettingsSection: React.FC<SettingsSectionProps> = ({
  title,
  children,
}) => (
  <section>
    <SectionHeader size="compact">{title}</SectionHeader>
    <Card>
      <CardContent>{children}</CardContent>
    </Card>
  </section>
);
