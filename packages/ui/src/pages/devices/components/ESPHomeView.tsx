import * as React from 'react';
import { useTranslation } from 'react-i18next';
import type { ControlGroup, DeviceControlsDTO, EntityDTO } from 'shared';
import { DashboardTile } from '@/components/layout/DashboardTile';
import { ResponsiveTileGrid } from '@/components/layout/ResponsiveTileGrid';
import { DetailMetricRow } from '@/components/devices/DetailMetricRow';
import { EntitySensor } from '@/components/devices/entities/EntitySensor';
import { EntityBinarySensor } from '@/components/devices/entities/EntityBinarySensor';
import { DeviceActions } from '@/components/devices/controls/DeviceActions';
import { DeviceLiveControls } from '@/components/devices/controls/DeviceLiveControls';
import { DeviceProcedures } from '@/components/devices/controls/DeviceProcedures';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { groupEntitiesForDashboard } from '@/lib/deviceEntityDashboard';
import { formatStructuredValue } from '@/lib/formatStructuredValue';
import {
  coerceEpochDate,
  formatRelativeTimeAgo,
} from '@/lib/formatRelativeTime';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import './ESPHomeView.css';

interface ESPHomeViewProps {
  deviceId: number;
  entities: EntityDTO[];
  sensors?: Record<string, unknown>;
  controls?: DeviceControlsDTO;
  /** Readings under a heading of their own, ahead of the rest. */
  sections?: readonly EntitySection[];
  /** A plain name for a reading, or null to use its own. */
  labelFor?: (entity: EntityDTO) => string | null;
  /** Words for a reading's raw value, or null to show it as it is. */
  wordFor?: (entity: EntityDTO, value: unknown) => string | null;
}

export interface EntitySection {
  title: string;
  entities: EntityDTO[];
}

const actionsIn = (
  controls: DeviceControlsDTO | undefined,
  group: ControlGroup,
) => controls?.actions.filter((action) => action.group === group) ?? [];

const proceduresIn = (
  controls: DeviceControlsDTO | undefined,
  group: ControlGroup,
) =>
  controls?.procedures.filter((procedure) => procedure.group === group) ?? [];

/** Settings that operate the device; the ones that configure it live on the Settings tab. */
const liveSettingsIn = (
  controls: DeviceControlsDTO | undefined,
  group: ControlGroup,
) =>
  controls?.settings.filter(
    (setting) => setting.group === group && setting.placement === 'control',
  ) ?? [];

/**
 * Stable per-tile identity. `entity.id` is the ESPHome object_id, which is
 * empty on state captured before the API learned to derive object_id for
 * firmware that omits it — an empty id collapses every sibling onto the same
 * React key. Type plus name is unique within a device and just as stable.
 */
function entityTileKey(entity: EntityDTO): string {
  return entity.id || `${entity.type}:${entity.name}`;
}

function mergeEntityValue(
  entity: EntityDTO,
  sensors: ESPHomeViewProps['sensors'],
): unknown {
  if (sensors && entity.id in sensors) {
    return sensors[entity.id];
  }
  return entity.value;
}

export const ESPHomeView: React.FC<ESPHomeViewProps> = ({
  deviceId,
  entities,
  sensors,
  controls,
  sections = [],
  labelFor,
  wordFor,
}) => {
  const { t } = useTranslation();
  const { formatDateTime, dateFnsLocale, formatNumber } = useFormatters();
  const grouped = React.useMemo(
    () => groupEntitiesForDashboard(entities),
    [entities],
  );

  const renderEntityBody = React.useCallback(
    (entity: EntityDTO): React.ReactNode => {
      const value = mergeEntityValue(entity, sensors);
      const label = labelFor?.(entity) ?? entity.name;

      switch (entity.type) {
        case 'sensor': {
          if (entity.deviceClass === 'timestamp') {
            const ts = coerceEpochDate(value);
            const absolute = ts != null ? formatDateTime(ts) : undefined;
            const relative =
              ts != null
                ? formatRelativeTimeAgo(ts, { locale: dateFnsLocale })
                : null;
            return (
              <EntitySensor
                label={label}
                value={
                  relative ??
                  (ts != null ? absolute : null) ??
                  t('devices.esphome.no_reading')
                }
                unit={entity.unit}
                accuracyDecimals={entity.accuracyDecimals}
                deviceClass={entity.deviceClass}
                valueTitle={absolute}
                valueVariant="body"
              />
            );
          }
          if (value === undefined || value === null) {
            return (
              <EntitySensor
                label={label}
                value={t('devices.esphome.no_reading')}
                valueVariant="body"
              />
            );
          }
          return (
            <EntitySensor
              label={label}
              value={value as number}
              unit={entity.unit}
              accuracyDecimals={entity.accuracyDecimals}
              deviceClass={entity.deviceClass}
            />
          );
        }
        case 'binary_sensor':
          return (
            <EntityBinarySensor
              label={label}
              isOn={Boolean(value)}
              onLabel={entity.onLabel ?? wordFor?.(entity, true) ?? undefined}
              offLabel={
                entity.offLabel ?? wordFor?.(entity, false) ?? undefined
              }
            />
          );
        case 'text_sensor':
          return (
            <EntitySensor
              label={label}
              value={
                value === undefined || value === null
                  ? t('devices.esphome.no_reading')
                  : (wordFor?.(entity, value) ?? String(value))
              }
              valueVariant="body"
            />
          );
        default: {
          const formatted = formatStructuredValue(value, {
            formatGroupedNumber: (numericValue) => formatNumber(numericValue),
          });
          const meta =
            entity.deviceClass !== undefined && entity.deviceClass !== ''
              ? entity.deviceClass
              : undefined;

          return (
            <DetailMetricRow
              label={label}
              summary={formatted.summary}
              badge={entity.type}
              meta={meta}
              rawPayload={formatted.raw}
              rawLabel={t('devices.esphome.raw_payload')}
            />
          );
        }
      }
    },
    [
      dateFnsLocale,
      formatDateTime,
      formatNumber,
      labelFor,
      sensors,
      t,
      wordFor,
    ],
  );

  const renderEntityTile = React.useCallback(
    (entity: EntityDTO) => (
      <DashboardTile key={entityTileKey(entity)}>
        {renderEntityBody(entity)}
      </DashboardTile>
    ),
    [renderEntityBody],
  );

  const renderGrid = React.useCallback(
    (list: EntityDTO[]) => (
      <ResponsiveTileGrid>
        {list.map((entity) => renderEntityTile(entity))}
      </ResponsiveTileGrid>
    ),
    [renderEntityTile],
  );

  const renderControls = (group: ControlGroup) => {
    const actions = actionsIn(controls, group);
    const live = liveSettingsIn(controls, group);
    const procedures = proceduresIn(controls, group);
    if (actions.length + live.length + procedures.length === 0) return null;
    return (
      <ResponsiveTileGrid>
        <DeviceLiveControls deviceId={deviceId} settings={live} />
        <DeviceActions deviceId={deviceId} actions={actions} />
        <DeviceProcedures deviceId={deviceId} procedures={procedures} />
      </ResponsiveTileGrid>
    );
  };

  const hasControls = (group: ControlGroup) =>
    actionsIn(controls, group).length > 0 ||
    liveSettingsIn(controls, group).length > 0 ||
    proceduresIn(controls, group).length > 0;

  if (entities.length + sections.length === 0 && !controls) {
    return (
      <div className="esphome-view">
        <p className="esphome-view-empty">
          {t('devices.esphome.empty_entities')}
        </p>
      </div>
    );
  }

  const {
    primary: { sensors: sensorEntities, other: primaryOther },
    config,
    diagnostic,
  } = grouped;

  const showPrimary =
    hasControls('primary') ||
    sensorEntities.length > 0 ||
    primaryOther.length > 0;

  return (
    <div className="esphome-view">
      {sections.map((section) => (
        <section
          key={section.title}
          className="esphome-view-section"
          aria-label={section.title}
        >
          <SectionHeader>{section.title}</SectionHeader>
          {renderGrid(section.entities)}
        </section>
      ))}
      {showPrimary ? (
        <section
          className="esphome-view-section"
          aria-label={t('devices.esphome.section_primary')}
        >
          <div className="esphome-view-panel">
            <SectionHeader>
              {t('devices.esphome.section_primary')}
            </SectionHeader>
            {hasControls('primary') ? (
              <div className="esphome-view-subsection">
                <h3 className="section-label esphome-view-subsection-title">
                  {t('devices.esphome.subsection_controls')}
                </h3>
                {renderControls('primary')}
              </div>
            ) : null}
            {sensorEntities.length > 0 ? (
              <div className="esphome-view-subsection">
                <h3 className="section-label esphome-view-subsection-title">
                  {t('devices.esphome.subsection_sensors')}
                </h3>
                {renderGrid(sensorEntities)}
              </div>
            ) : null}
            {primaryOther.length > 0 ? (
              <div className="esphome-view-subsection">
                {renderGrid(primaryOther)}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {config.length > 0 || hasControls('config') ? (
        <section
          className="esphome-view-section"
          aria-label={t('devices.esphome.section_config')}
        >
          <div className="esphome-view-panel">
            <SectionHeader>{t('devices.esphome.section_config')}</SectionHeader>
            {renderControls('config')}
            {config.length > 0 ? renderGrid(config) : null}
          </div>
        </section>
      ) : null}

      {diagnostic.length > 0 || hasControls('diagnostic') ? (
        <section
          className="esphome-view-section"
          aria-label={t('devices.esphome.section_diagnostic')}
        >
          <div className="esphome-view-panel">
            <SectionHeader>
              {t('devices.esphome.section_diagnostic')}
            </SectionHeader>
            {renderControls('diagnostic')}
            {diagnostic.length > 0 ? renderGrid(diagnostic) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
};
