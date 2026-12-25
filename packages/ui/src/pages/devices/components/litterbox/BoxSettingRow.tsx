import * as React from 'react';
import { Callout } from '@/components/ui/Callout';
import './BoxSettingRow.css';

interface BoxSettingRowProps {
  label: string;
  value?: React.ReactNode;
  /** What is about to change, or has. */
  note?: string;
  failure?: string;
  /** What can be done about it, as buttons. */
  children?: React.ReactNode;
}

/** One thing set on a box: its name, how it stands, and what changes it. */
export const BoxSettingRow: React.FC<BoxSettingRowProps> = ({
  label,
  value,
  note,
  failure,
  children,
}) => {
  const labelId = React.useId();
  return (
    <div className="box-setting-row" role="group" aria-labelledby={labelId}>
      <div className="box-setting-row-text">
        <h3 id={labelId}>{label}</h3>
        {value && <p>{value}</p>}
        <p role="status">{note}</p>
        <Callout tone="error" message={failure} />
      </div>
      <div className="box-setting-row-actions">{children}</div>
    </div>
  );
};
