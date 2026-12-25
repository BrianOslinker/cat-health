import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsSection } from './SettingsSection';
import './CatWeightsSection.css';

interface CatWeightsSectionProps {
  /** A row for each cat. */
  children: React.ReactNode;
  /** The way to correct a weight, for when the box has one wrong. */
  correction?: React.ReactNode;
}

/** The cats a box tells apart by weight, which it keeps up to date itself. */
export const CatWeightsSection: React.FC<CatWeightsSectionProps> = ({
  children,
  correction,
}) => {
  const { t } = useTranslation();
  return (
    <SettingsSection title={t('devices.litterbox_page.cat_weights')}>
      {children}
      <div className="cat-weights-section">
        <p>{t('devices.litterbox_page.cat_weight_explanation')}</p>
        {correction}
      </div>
    </SettingsSection>
  );
};
