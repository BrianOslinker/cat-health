import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import type { GetPetResponseDTO, LitterboxRulesDTO } from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { ControlTile } from '@/components/devices/controls/ControlTile';
import { ResponsiveTileGrid } from '@/components/layout/ResponsiveTileGrid';
import { Button } from '@/components/ui/Button';
import { DiscardUnsavedDialog } from '@/components/ui/DiscardUnsavedDialog';
import { EmptyState } from '@/components/ui/PageState';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { SettingsFormPage } from '@/components/ui/SettingsFormPage';
import { Switch } from '@/components/ui/Switch';
import { FormError, FormShell, FormTile } from '@/components/ui/form';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useUnsavedBlocker } from '@/hooks/form';
import {
  useDevice,
  useLitterboxRules,
  usePreviewLitterboxRules,
  useRescoreLitterboxVisits,
  useSaveLitterboxRules,
} from '@/hooks/queries/deviceQueries';
import { usePets } from '@/hooks/queries/petQueries';
import { useBackNavigation } from '@/hooks/useBackNavigation';
import { deviceSettingsPath } from '@/lib/deviceDetailsTabs';
import { causeLabelKey } from '@/lib/eventAttribution';
import { ELIMINATION_LABEL_KEYS } from '@/lib/eventLabels';
import { offerablePets } from '@/lib/pets';
import { LitterboxRulesPreview } from './components/LitterboxRulesPreview';
import {
  fieldKey,
  LITTERBOX_FIELD_LIMITS,
  readDraft,
  type BoxDraft,
  type LitterboxRuleField,
  type PetDraft,
} from './components/litterboxRulesDraft';
import { useLitterboxRulesDraft } from './components/useLitterboxRulesDraft';
import './LitterboxRulesPage.css';

const PREVIEW_ROWS = 50;

interface NumberTileProps {
  label: string;
  field: LitterboxRuleField;
  unit: 'g' | 's';
  value: string;
  placeholder?: string;
  error?: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onBadInput: (badInput: boolean) => void;
}

const NumberTile: React.FC<NumberTileProps> = ({
  label,
  field,
  unit,
  value,
  placeholder,
  error,
  disabled,
  onChange,
  onBadInput,
}) => (
  <ControlTile
    label={label}
    type={{
      kind: 'number',
      unit,
      min: LITTERBOX_FIELD_LIMITS[field].minimum,
      max: LITTERBOX_FIELD_LIMITS[field].maximum,
    }}
    value={value}
    placeholder={placeholder}
    error={error}
    disabled={disabled}
    onChange={(next) => onChange(String(next))}
    onBadInput={onBadInput}
  />
);

interface LitterboxRulesFormProps {
  deviceId: number;
  saved: LitterboxRulesDTO;
  pets: GetPetResponseDTO[];
  /** Leaves the page: Cancel, and a save that went through. */
  onLeave: () => void;
}

const LitterboxRulesForm: React.FC<LitterboxRulesFormProps> = ({
  deviceId,
  saved,
  pets,
  onLeave,
}) => {
  const { t } = useTranslation();
  const { formatDateTime, formatNumber } = useFormatters();
  const save = useSaveLitterboxRules(deviceId);
  const preview = usePreviewLitterboxRules(deviceId);
  const rescore = useRescoreLitterboxVisits(deviceId);
  const [alsoRescore, setAlsoRescore] = React.useState(false);
  const isMounted = React.useRef(true);
  React.useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);
  const formId = React.useId();
  const rescoreId = `${formId}-rescore`;

  const { draft, setDraft, isDirty, commit, revision } =
    useLitterboxRulesDraft(saved);
  const { blockerOpen, onConfirmLeave, onCancelLeave, markSaved } =
    useUnsavedBlocker(isDirty);

  const { rules, errors } = readDraft(draft, saved);
  const isSaving = save.isPending || rescore.isPending;

  /* A preview, answered or still on its way, is of the values it was sent. */
  const resetPreview = preview.reset;
  React.useEffect(() => resetPreview(), [revision, resetPreview]);

  const patchBox = (patch: Partial<BoxDraft>) => {
    setDraft((prev) => ({ ...prev, box: { ...prev.box, ...patch } }));
  };
  const patchPet = (petId: number, patch: Partial<PetDraft>) => {
    setDraft((prev) => ({
      ...prev,
      pets: prev.pets.map((pet) =>
        pet.pet_id === petId ? { ...pet, ...patch } : pet,
      ),
    }));
  };

  const markUnreadable = (key: string, badInput: boolean) => {
    setDraft((prev) => {
      if (prev.unreadable.includes(key) === badInput) return prev;
      const others = prev.unreadable.filter((other) => other !== key);
      return { ...prev, unreadable: badInput ? [...others, key] : others };
    });
  };

  const errorText = (petId: number | null, field: LitterboxRuleField) => {
    const error = errors.get(fieldKey(petId, field));
    if (!error) return undefined;
    if (error.kind === 'range') {
      return t('litterbox_rules.error_range', {
        minimum: formatNumber(error.minimum),
        maximum: formatNumber(error.maximum),
      });
    }
    return t(`litterbox_rules.error_${error.kind}`);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!rules || (!isDirty && !alsoRescore)) return;
    preview.reset();
    rescore.reset();
    void saveThenRescore(rules);
  };

  /* Awaited here rather than chained on per-call callbacks, which are dropped
     with the page: a re-score that was asked for still has to run. */
  const saveThenRescore = async (next: LitterboxRulesDTO) => {
    try {
      await save.mutateAsync(next);
      commit();
      if (alsoRescore) await rescore.mutateAsync();
    } catch (error) {
      console.error(error);
      return;
    }
    if (!isMounted.current) return;
    markSaved();
    onLeave();
  };

  const submitError = () => {
    if (save.isError) {
      return apiErrorMessage(save.error, t('litterbox_rules.save_error'));
    }
    if (rescore.isError) return t('litterbox_rules.rescore_error');
    return null;
  };

  const petName = (petId: number | null) =>
    pets.find((pet) => pet.id === petId)?.name ?? t(causeLabelKey('unknown'));

  /* A closed profile gets a group when its rules block a save. A group once
     shown stays, so no field is taken away while it is being typed in. */
  const [shownPetIds, setShownPetIds] = React.useState<readonly number[]>([]);
  const flaggedPetIds = draft.pets
    .map((pet) => pet.pet_id)
    .filter((petId) =>
      [...errors.keys()].some((key) => key.startsWith(`${petId}.`)),
    );
  const groups = offerablePets(pets, [
    ...shownPetIds,
    ...flaggedPetIds,
  ]).flatMap((pet) => {
    const petDraft = draft.pets.find((p) => p.pet_id === pet.id);
    return petDraft ? [{ name: pet.name, petDraft }] : [];
  });
  if (groups.some(({ petDraft }) => !shownPetIds.includes(petDraft.pet_id))) {
    setShownPetIds(groups.map(({ petDraft }) => petDraft.pet_id));
  }

  const result = preview.data;
  const previewView = () => {
    if (!result) return null;
    const { changes, visits, weight_changes, reviewed } = result;
    const summary = [
      changes.length === 0 && weight_changes === 0
        ? t('litterbox_rules.no_changes')
        : t('litterbox_rules.results', {
            count: visits,
            changed: changes.length,
            visits,
          }),
    ];
    if (weight_changes > 0) {
      summary.push(t('litterbox_rules.weights', { count: weight_changes }));
    }
    if (reviewed.total > 0) {
      summary.push(
        t('litterbox_rules.reviewed', {
          count: reviewed.total,
          matching: reviewed.matching,
        }),
      );
    }
    const rows = changes.slice(0, PREVIEW_ROWS).map((change) => {
      const { from, to } = change;
      const cat =
        from.pet_id === to.pet_id
          ? petName(to.pet_id)
          : `${petName(from.pet_id)} → ${petName(to.pet_id)}`;
      return {
        key: String(change.event_id),
        label: `${formatDateTime(new Date(change.timestamp))} · ${cat}`,
        value: `${t(ELIMINATION_LABEL_KEYS[from.elimination_type])} → ${t(ELIMINATION_LABEL_KEYS[to.elimination_type])}`,
      };
    });
    const hidden = changes.length - rows.length;
    return (
      <LitterboxRulesPreview
        summary={summary}
        rows={rows}
        more={
          hidden > 0
            ? t('litterbox_rules.more_rows', { count: hidden })
            : undefined
        }
      />
    );
  };

  const boxNumber = (
    field: Exclude<LitterboxRuleField, 'longest_pee_s'>,
    label: string,
    unit: 'g' | 's',
    placeholder?: string,
  ) => (
    <NumberTile
      label={label}
      field={field}
      unit={unit}
      placeholder={placeholder}
      value={draft.box[field]}
      error={errorText(null, field)}
      disabled={isSaving}
      onChange={(value) => patchBox({ [field]: value })}
      onBadInput={(bad) => markUnreadable(fieldKey(null, field), bad)}
    />
  );

  return (
    <>
      <FormShell
        onSubmit={handleSubmit}
        error={submitError()}
        actions={{
          onCancel: onLeave,
          cancelLabel: t('settings.cancel'),
          submitLabel: isSaving
            ? t('settings.saving')
            : t('settings.save_changes'),
          isSubmitting: isSaving,
          submitDisabled: !rules || (!isDirty && !alsoRescore),
        }}
      >
        <p className="rules-note">{t('litterbox_rules.note')}</p>

        <section aria-label={t('litterbox_rules.this_box')}>
          <SectionHeader
            size="compact"
            subtitle={t('litterbox_rules.this_box_help')}
          >
            {t('litterbox_rules.this_box')}
          </SectionHeader>
          <ResponsiveTileGrid>
            {boxNumber(
              'wobble_threshold_g',
              t('litterbox_rules.wobble_threshold_label'),
              'g',
            )}
            {boxNumber(
              'merge_gap_s',
              t('litterbox_rules.merge_gap_label'),
              's',
            )}
            {boxNumber(
              'min_still_s',
              t('litterbox_rules.min_still_label'),
              's',
            )}
            {boxNumber(
              'min_still_with_waste_s',
              t('litterbox_rules.min_still_with_waste_label'),
              's',
            )}
            {boxNumber(
              'max_movement_g',
              t('litterbox_rules.max_movement_label'),
              'g',
              t('litterbox_rules.max_movement_placeholder'),
            )}
            <ControlTile
              label={t('litterbox_rules.cat_weight_label')}
              type={{
                kind: 'enum',
                options: [
                  {
                    value: 'steadiest',
                    label: t('litterbox_rules.cat_weight_option_steadiest'),
                  },
                  {
                    value: 'average',
                    label: t('litterbox_rules.cat_weight_option_average'),
                  },
                ],
              }}
              value={draft.box.cat_weight_method}
              disabled={isSaving}
              onChange={(value) =>
                patchBox({
                  cat_weight_method:
                    value === 'average' ? 'average' : 'steadiest',
                })
              }
            />
          </ResponsiveTileGrid>
        </section>

        {groups.length > 0 && (
          <p className="rules-note">{t('litterbox_rules.cats_help')}</p>
        )}

        {groups.map(({ name, petDraft }) => {
          const petId = petDraft.pet_id;
          const ruleLabelId = `${formId}-rule-${petId}`;
          const petNumber = (
            field: 'longest_pee_s' | 'min_still_s' | 'min_still_with_waste_s',
            label: string,
            placeholder?: string,
          ) => (
            <NumberTile
              label={label}
              field={field}
              unit="s"
              value={petDraft[field]}
              placeholder={placeholder}
              error={errorText(petId, field)}
              disabled={isSaving}
              onChange={(value) => patchPet(petId, { [field]: value })}
              onBadInput={(bad) => markUnreadable(fieldKey(petId, field), bad)}
            />
          );
          return (
            <section key={petId} aria-label={name}>
              <SectionHeader size="compact">{name}</SectionHeader>
              <ResponsiveTileGrid>
                <FormTile
                  label={
                    <span id={ruleLabelId}>
                      {t('litterbox_rules.rule_label')}
                    </span>
                  }
                >
                  <SegmentedControl
                    aria-labelledby={ruleLabelId}
                    options={[
                      {
                        value: 'wobble',
                        label: t('litterbox_rules.rule_option_wobble'),
                      },
                      {
                        value: 'duration',
                        label: t('litterbox_rules.rule_option_duration'),
                      },
                      {
                        value: 'duration_sway',
                        label: t('litterbox_rules.rule_option_duration_sway'),
                      },
                    ]}
                    value={petDraft.rule}
                    disabled={isSaving}
                    onValueChange={(rule) => {
                      patchPet(petId, { rule });
                      /* The field leaves with the rule, and its text too. */
                      if (rule === 'wobble') {
                        markUnreadable(fieldKey(petId, 'longest_pee_s'), false);
                      }
                    }}
                  />
                </FormTile>
                {petDraft.rule !== 'wobble' &&
                  petNumber(
                    'longest_pee_s',
                    t('litterbox_rules.longest_pee_label'),
                  )}
                {petNumber(
                  'min_still_s',
                  t('litterbox_rules.min_still_label'),
                  draft.box.min_still_s,
                )}
                {petNumber(
                  'min_still_with_waste_s',
                  t('litterbox_rules.min_still_with_waste_label'),
                  draft.box.min_still_with_waste_s,
                )}
              </ResponsiveTileGrid>
            </section>
          );
        })}

        <div className="rules-preview">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!rules || preview.isPending || isSaving}
            aria-busy={preview.isPending || undefined}
            onClick={() => {
              if (rules) preview.mutate(rules);
            }}
          >
            {t('litterbox_rules.preview')}
          </Button>
          <FormError
            message={
              preview.isError
                ? apiErrorMessage(
                    preview.error,
                    t('litterbox_rules.preview_error'),
                  )
                : null
            }
          />
          {previewView()}
        </div>

        <div className="rules-rescore">
          <FormTile
            label={t('litterbox_rules.rescore_label')}
            htmlFor={rescoreId}
          >
            <Switch
              id={rescoreId}
              checked={alsoRescore}
              onCheckedChange={setAlsoRescore}
              disabled={isSaving}
              aria-describedby={`${rescoreId}-help`}
            />
          </FormTile>
          <p id={`${rescoreId}-help`}>{t('litterbox_rules.rescore_help')}</p>
        </div>
      </FormShell>

      <DiscardUnsavedDialog
        open={blockerOpen}
        onConfirm={onConfirmLeave}
        onCancel={onCancelLeave}
      />
    </>
  );
};

const LitterboxRulesPage: React.FC = () => {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const deviceId = parseInt(id || '0', 10);
  const { data: device } = useDevice(deviceId, !!id, {
    refetchInterval: false,
  });
  const back = useBackNavigation({
    to: deviceSettingsPath(deviceId),
    label: device?.name ?? t('settings.devices'),
  });
  const rules = useLitterboxRules(deviceId);
  const pets = usePets();

  const content = () => {
    if (rules.data && pets.data) {
      return (
        <LitterboxRulesForm
          deviceId={deviceId}
          saved={rules.data}
          pets={pets.data}
          onLeave={back.go}
        />
      );
    }
    return (
      <EmptyState tone="error">
        <p>{t('litterbox_rules.load_error')}</p>
        <Button onClick={back.go}>{t('settings.back')}</Button>
      </EmptyState>
    );
  };

  return (
    <SettingsFormPage
      className="page-litterbox-rules"
      title={t('litterbox_rules.title')}
      back={{ to: back.to, label: back.label, onNavigate: back.go }}
      isLoading={rules.isLoading || pets.isLoading}
      loadingMessage={t('common.loading')}
    >
      {content()}
    </SettingsFormPage>
  );
};

export default LitterboxRulesPage;
