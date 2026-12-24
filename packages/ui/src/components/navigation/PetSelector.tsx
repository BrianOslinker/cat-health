import React from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { cn } from '@/lib/utils';
import { Cat, Plus, TriangleAlert } from 'lucide-react';
import { Spinner } from '@/components/ui/Spinner';

import { usePetContext } from '@/hooks/context/usePetContext';
import {
  useLitterSummaries,
  useWeightStatuses,
} from '@/hooks/queries/petQueries';
import { useLongPeeGapTitle } from '@/hooks/useLongPeeGapTitle';
import { Button } from '../ui/Button';

import Avatar from '@/components/ui/Avatar';

import './PetSelector.css';

interface PetSelectorProps {
  variant?: 'desktop' | 'mobile';
}

const PetSelector: React.FC<PetSelectorProps> = ({ variant = 'desktop' }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pets, isLoading, error, selectedPet, setSelectedPet } =
    usePetContext();
  const { data: weightStatuses } = useWeightStatuses();
  const litterSummaries = useLitterSummaries(pets.map((pet) => pet.id));
  const longPeeGapTitle = useLongPeeGapTitle();

  /** Most urgent first, for the pet at `index`. */
  const warningsOf = (petId: number, index: number): string => {
    const gap = litterSummaries[index]?.long_pee_gap;
    const hasWeightAlert = weightStatuses?.some(
      (status) => status.pet_id === petId && status.alert !== null,
    );
    return [
      ...(gap ? [longPeeGapTitle(gap)] : []),
      ...(hasWeightAlert ? [t('weight_goal.alert_title')] : []),
    ].join('. ');
  };

  if (isLoading) {
    return (
      <div
        className={cn('pet-selector', variant)}
        role="status"
        aria-label={t('common.loading_pets')}
      >
        <div className="loading">
          <Spinner size={20} />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={cn('pet-selector', variant)}>
        <div className="error">{t('common.error_loading_pets')}</div>
      </div>
    );
  }

  if (pets.length === 0) {
    return (
      <ul className={cn('pet-selector', variant)}>
        <Button
          variant="ghost"
          className="item item--add"
          onClick={() => navigate('/settings/pets/new')}
          title={t('settings.add_pet')}
        >
          <div className="add-item-icon">
            <Plus size={20} />
          </div>
          <label>{t('settings.add_pet')}</label>
        </Button>
      </ul>
    );
  }

  return (
    <ul className={cn('pet-selector', variant)}>
      {pets.map((pet, index) => {
        const warnings = warningsOf(pet.id, index);
        return (
          <Button
            key={pet.id}
            variant="ghost"
            className={cn('item', selectedPet?.id === pet.id && 'active')}
            onClick={() => setSelectedPet(pet)}
            title={warnings ? `${pet.name}: ${warnings}` : pet.name}
          >
            <Avatar
              src={pet.avatar_url}
              alt={pet.name}
              size="sm"
              fallbackIcon={<Cat size={20} />}
              className="pet-selector-avatar"
            />
            <label>{pet.name}</label>
            {warnings && (
              <span className="pet-selector-alert">
                <TriangleAlert size={12} aria-hidden />
                <span className="sr-only">{warnings}</span>
              </span>
            )}
          </Button>
        );
      })}
    </ul>
  );
};

export default PetSelector;
