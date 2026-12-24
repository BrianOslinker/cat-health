import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { AppHeader, AppHeaderBar } from '@/components/ui/AppHeader';

/** What an address that leads nowhere shows. */
const NotFound: React.FC = () => {
  const { t } = useTranslation();
  return (
    <div className="page-shell-narrow">
      <AppHeader>
        <AppHeaderBar title={t('not_found.title')} />
      </AppHeader>
      <p>{t('not_found.text')}</p>
      <p>
        <Link to="/">{t('not_found.go_to_overview')}</Link>
      </p>
    </div>
  );
};

export default NotFound;
