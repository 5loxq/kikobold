import React from 'react';
import { useTranslation } from 'react-i18next';
import { version as appVersion } from '../../../package.json';
import { acknowledgeWhatsNew, WHATS_NEW } from '../../services/whats-new';

interface ChangelogPageProps {
  /** Return to the previous view (e.g. the chat). window.close() only works
   *  for script-opened windows, so without this the button does nothing. */
  onNavigateBack?: () => void;
}

/**
 * Changelog overview: every notable change, newest first, with the current
 * version highlighted. Opening this page counts as "seen" for the sidebar
 * badge (acknowledgeWhatsNew).
 */
export const ChangelogPage: React.FC<ChangelogPageProps> = ({ onNavigateBack }) => {
  const { t } = useTranslation();

  React.useEffect(() => {
    acknowledgeWhatsNew(appVersion);
  }, []);

  return (
    <div className="flex-1 overflow-auto">
      <div className="max-w-3xl mx-auto p-6 md:p-8">
        <h1 className="text-3xl font-bold mb-2 text-zinc-800 dark:text-zinc-100">
          🆕 {t('changelog.title')}
        </h1>
        <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed mb-6">
          {t('changelog.subtitle', { version: appVersion })}
        </p>

        <div className="space-y-3">
          {WHATS_NEW.map((entry) => {
            const isCurrent = entry.version === appVersion;
            return (
              <section
                key={entry.version}
                className={`bg-white dark:bg-zinc-900 rounded-2xl p-5 shadow-sm border ${
                  isCurrent
                    ? 'border-indigo-400 dark:border-indigo-600 ring-2 ring-indigo-500/20'
                    : 'border-zinc-200 dark:border-zinc-800'
                }`}
              >
                <div className="flex items-center gap-2 mb-2.5 flex-wrap">
                  <h2 className="text-lg font-semibold text-zinc-800 dark:text-zinc-100">
                    v{entry.version}
                  </h2>
                  {isCurrent && (
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-600 text-white">
                      {t('changelog.currentBadge')}
                    </span>
                  )}
                </div>
                <ul className="space-y-1.5">
                  {entry.itemKeys.map((key) => (
                    <li
                      key={key}
                      className="text-sm text-zinc-600 dark:text-zinc-400 flex items-start gap-2 leading-relaxed"
                    >
                      <span className="text-indigo-500 dark:text-indigo-400 mt-0.5">•</span>
                      <span>{t(key)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>

        {/* Older versions: full history lives on GitHub - this page only
            carries the curated WHATS_NEW entries. */}
        <p className="text-sm text-center text-zinc-500 dark:text-zinc-400 mt-6">
          {t('changelog.olderVersionsPrefix')}{' '}
          <a
            href="https://github.com/5loxq/kikobold/blob/main/CHANGELOG.md"
            target="_blank"
            rel="noopener noreferrer"
            className="text-indigo-600 dark:text-indigo-400 underline hover:text-indigo-500"
          >
            {t('changelog.olderVersionsLink')}
          </a>
          .
        </p>

        <section className="text-center mt-8">
          <button
            onClick={() => (onNavigateBack ? onNavigateBack() : window.close())}
            className="px-6 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-500 transition-colors"
          >
            {t('changelog.backToChat')}
          </button>
        </section>
      </div>
    </div>
  );
};
