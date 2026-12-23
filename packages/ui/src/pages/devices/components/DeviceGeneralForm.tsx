import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { GetDeviceResponseDTO } from 'shared';
import { apiErrorMessage } from '@/api/apiClient';
import { DiscardUnsavedDialog } from '@/components/ui/DiscardUnsavedDialog';
import {
  FormCard,
  FormCardBody,
  FormCardHead,
  FormField,
  FormShell,
  FormSwitch,
  Input,
} from '@/components/ui/form';
import { useAppForm } from '@/hooks/form';
import { useDevices, useUpdateDevice } from '@/hooks/queries/deviceQueries';
import { isVisitAnnotationEnabled } from '@/lib/deviceAnnotation';
import { isRecord } from '@/lib/utils';
import { DeviceSummary } from '@/pages/settings/components/DeviceSummary';
import { DeviceTypeTile } from '@/pages/settings/components/DeviceTypeTile';
import { getDeviceConfigModule } from '@/pages/settings/provider-wizard/flows/deviceConfigRegistry.ts';
import type { DeviceFormValues } from '@/pages/settings/provider-wizard/flows/deviceConfigTypes.ts';
import {
  getProviderBrand,
  providerBrandLabel,
} from '@/pages/settings/provider-wizard/flows/providerBrandRegistry.ts';

interface DeviceGeneralFormProps {
  device: GetDeviceResponseDTO;
  onDirtyChange: (dirty: boolean) => void;
}

function formValuesOf(device: GetDeviceResponseDTO): DeviceFormValues {
  return {
    name: device.name,
    enabled: device.enabled,
    visitAnnotationEnabled: isVisitAnnotationEnabled(device),
    config: getDeviceConfigModule(device.provider).toFormValues(device.config),
  };
}

/** What the app keeps about any device: its name, its switch, how to reach it. */
export const DeviceGeneralForm: React.FC<DeviceGeneralFormProps> = ({
  device,
  onDirtyChange,
}) => {
  const { t } = useTranslation();
  const nameId = React.useId();
  const { data: allDevices = [] } = useDevices();
  const updateDevice = useUpdateDevice(device.id);
  const configModule = getDeviceConfigModule(device.provider);
  const formValues = React.useMemo(() => formValuesOf(device), [device]);

  const {
    register,
    handleSubmit,
    control,
    reset,
    requestReset,
    discardConfirm,
    formState: { isDirty },
  } = useAppForm<DeviceFormValues>({
    defaultValues: formValues,
    values: formValues,
  });

  React.useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  const save = async (data: DeviceFormValues) => {
    const existingConfig = isRecord(device.config) ? device.config : {};
    try {
      const saved = await updateDevice.mutateAsync({
        name: data.name,
        enabled: data.enabled,
        config: {
          ...configModule.toConfig(data.config, existingConfig),
          visit_annotation_enabled: data.visitAnnotationEnabled,
        },
      });
      reset(formValuesOf(saved));
    } catch (error) {
      console.error(error);
    }
  };

  const providerLabel = providerBrandLabel(
    getProviderBrand(device.provider),
    t,
  );

  return (
    <>
      <FormShell
        onSubmit={handleSubmit(save)}
        error={
          updateDevice.isError
            ? apiErrorMessage(
                updateDevice.error,
                t('settings.edit_device_error'),
              )
            : null
        }
        /* The device's own settings below have a commit row too, so this one
           shows only while it has something to save. */
        actions={
          isDirty
            ? {
                onCancel: requestReset,
                cancelLabel: t('settings.cancel'),
                submitLabel: updateDevice.isPending
                  ? t('settings.saving')
                  : t('settings.save_changes'),
                isSubmitting: updateDevice.isPending,
              }
            : undefined
        }
      >
        <FormCard>
          <FormCardHead
            tile={<DeviceTypeTile type={device.type} size="lg" />}
            title={device.name}
            titleAs="h2"
            subtitle={`${t(`device_types.${device.type}`)} · ${providerLabel}`}
          />

          <FormCardBody>
            <FormField label={t('settings.device_name_label')} htmlFor={nameId}>
              <Input id={nameId} {...register('name', { required: true })} />
            </FormField>

            <FormSwitch
              name="enabled"
              control={control}
              label={t('settings.enabled')}
            />

            <FormSwitch
              name="visitAnnotationEnabled"
              control={control}
              label={t('settings.visit_annotation_label')}
              description={t('settings.visit_annotation_help')}
            />

            <DeviceSummary externalId={device.external_id} />

            <configModule.Fields
              control={control}
              mode="edit"
              storedSecrets={device.stored_secrets}
              existingDevices={allDevices}
              deviceId={device.id}
            />
          </FormCardBody>
        </FormCard>
      </FormShell>
      <DiscardUnsavedDialog {...discardConfirm} />
    </>
  );
};
