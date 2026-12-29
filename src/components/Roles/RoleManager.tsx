import { FC, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AssistantRole } from '../../types';
import { type RoleInput } from '../../services/storage/AssistantRoleStorage';
import { RoleEditor } from './RoleEditor';

interface RoleManagerProps {
  /** Predefined + own roles (predefined first) */
  roles: AssistantRole[];
  /** Own roles (used for the export) */
  customRoles: AssistantRole[];
  onCreate: (input: RoleInput) => Promise<void>;
  onUpdate: (role: AssistantRole, input: RoleInput) => Promise<void>;
  onDelete: (role: AssistantRole) => Promise<void>;
  onDuplicate: (role: AssistantRole) => Promise<void>;
  /** Reads a roles JSON file; returns the number of imported roles */
  onImportFile: (file: File) => Promise<number>;
  onExport: () => void;
}

/**
 * Roles page (v4.3.55): grid of all assistant roles. Predefined roles
 * (translator, editor, coding coach, brainstorming partner) can only be
 * copied, own roles can be edited, deleted, exported/imported. The
 * roles of a chat are picked in the chat header, not here.
 */
export const RoleManager: FC<RoleManagerProps> = ({
  roles,
  customRoles,
  onCreate,
  onUpdate,
  onDelete,
  onDuplicate,
  onImportFile,
  onExport,
}) => {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<AssistantRole | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const run = async (action: () => Promise<void>, errorMessage: string): Promise<void> => {
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(`${errorMessage}${err instanceof Error && err.message ? `: ${err.message}` : ''}`);
    }
  };

  const handleImport = async (file: File): Promise<void> => {
    await run(async () => {
      const count = await onImportFile(file);
      setNotice(t('roles.importSuccess', { count }));
    }, t('roles.importErrorShort'));
  };

  const actionClass = 'text-sm px-3 py-1.5 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto w-full">
      <header className="flex flex-wrap items-start justify-between gap-3 mb-2">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-zinc-800 dark:text-zinc-100 flex items-center gap-2">
            <span aria-hidden="true">🎭</span> {t('roles.title')}
          </h1>
          <p className="text-zinc-600 dark:text-zinc-400 mt-1 max-w-2xl">{t('roles.introText')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={`${actionClass} bg-white dark:bg-zinc-800 border border-zinc-500 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700`}
          >
            ⬆️ {t('roles.import')}
          </button>
          <button
            type="button"
            onClick={onExport}
            disabled={customRoles.length === 0}
            className={`${actionClass} bg-white dark:bg-zinc-800 border border-zinc-500 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700 disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            ⬇️ {t('roles.export')}
          </button>
          <button
            type="button"
            onClick={() => setEditing('new')}
            className={`${actionClass} bg-indigo-700 text-white font-semibold hover:opacity-90`}
          >
            ➕ {t('roles.new')}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) {
                void handleImport(file);
              }
            }}
          />
        </div>
      </header>

      {error && (
        <p role="alert" className="mb-4 px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-400 dark:border-red-800">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="mb-4 px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-400 dark:border-emerald-800">
          {notice}
        </p>
      )}

      {editing && (
        <RoleEditor
          role={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSave={(input) => {
            const target = editing;
            void run(async () => {
              if (target === 'new') {
                await onCreate(input);
              } else {
                await onUpdate(target, input);
              }
              setEditing(null);
            }, t('roles.errorSave'));
          }}
        />
      )}

      {roles.length === 0 ? (
        <p className="text-zinc-600 dark:text-zinc-400">{t('roles.empty')}</p>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {roles.map((role) => (
            <li
              key={role.id}
              className="bg-white dark:bg-zinc-900 rounded-2xl p-4 shadow-sm border border-zinc-200 dark:border-zinc-800 flex flex-col"
            >
              <div className="flex items-start gap-3">
                <span aria-hidden="true" className="text-3xl leading-none">{role.icon}</span>
                <div className="min-w-0 flex-1">
                  <h2 className="font-bold text-zinc-800 dark:text-zinc-100 break-words">
                    {role.name}
                  </h2>
                  {role.description && (
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-0.5">{role.description}</p>
                  )}
                </div>
                <span className="shrink-0 text-[11px] font-medium uppercase tracking-wide px-2 py-0.5 rounded-full border border-zinc-500 text-zinc-600 dark:text-zinc-400">
                  {role.isBuiltin ? t('roles.builtinLabel') : t('roles.custom')}
                </span>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-3 whitespace-pre-line line-clamp-3 flex-1">
                {role.systemPrompt}
              </p>
              <div className="flex flex-wrap gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => void run(() => onDuplicate(role), t('roles.errorDuplicate'))}
                  className="text-sm text-indigo-700 dark:text-indigo-300 hover:underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                >
                  {t('roles.duplicate')}
                </button>
                {!role.isBuiltin && (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditing(role)}
                      className="text-sm text-indigo-700 dark:text-indigo-300 hover:underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                    >
                      {t('roles.edit')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(t('roles.deleteConfirm', { name: role.name }))) {
                          void run(() => onDelete(role), t('roles.errorDelete'));
                        }
                      }}
                      className="text-sm text-red-700 dark:text-red-400 hover:underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 rounded"
                    >
                      {t('roles.delete')}
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
