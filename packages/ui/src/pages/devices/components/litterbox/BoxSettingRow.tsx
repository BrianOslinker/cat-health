import * as React from 'react';
import './BoxSettingRow.css';

interface BoxSettingRowProps {
  label: string;
  value?: React.ReactNode;
  /** What can be done about it, as buttons. */
  children?: React.ReactNode;
}

/** One thing set on a box: its name, how it stands, and what changes it. */
export const BoxSettingRow: React.FC<BoxSettingRowProps> = ({
  label,
  value,
  children,
}) => {
  const labelId = React.useId();
  return (
    <div className="box-setting-row" role="group" aria-labelledby={labelId}>
      <div className="box-setting-row-text">
        <h3 id={labelId}>{label}</h3>
        {value && <p>{value}</p>}
      </div>
      <div className="box-setting-row-actions">{children}</div>
    </div>
  );
};
