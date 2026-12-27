import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { BoxSettingRow } from './BoxSettingRow';

interface BoxPageRowProps {
  label: string;
  help: string;
  /** Null while the box can't be reached, and its pages with it. */
  href: string | null;
}

/** One of the pages the box serves itself. */
export const BoxPageRow: React.FC<BoxPageRowProps> = ({
  label,
  help,
  href,
}) => {
  const { t } = useTranslation();
  const open = t('box_setup.open');
  return (
    <BoxSettingRow label={label} value={help}>
      {href === null ? (
        <Button type="button" variant="outline" disabled>
          {open}
        </Button>
      ) : (
        <a
          className="button outline md"
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label={`${open}: ${label}`}
        >
          {open}
          <ExternalLink size={16} aria-hidden="true" />
        </a>
      )}
    </BoxSettingRow>
  );
};
