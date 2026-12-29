import { FC, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AssistantRole } from '../../types';
import {
  DEFAULT_ROLE_ICON,
  ROLE_DESCRIPTION_MAX_CHARS,
  ROLE_ICON_MAX_CHARS,
  ROLE_NAME_MAX_CHARS,
  ROLE_PROMPT_MAX_CHARS,
  type RoleInput,
} from '../../services/storage/AssistantRoleStorage';

interface RoleEditorProps {
  /** Role to edit; null = create a new own role */
  role: AssistantRole | null;
  onSave: (input: RoleInput) => void;
  onCancel: () => void;
}

/** A small curated palette - the icon is plain emoji text, so typing
 *  one stays possible as well. */
const ICON_SUGGESTIONS = ['🎭', '🌐', '✒️', '💻', '💡', '🧠', '📚', '✍️', '🔍', '🧭', '🎯', '🧪', '🗣️', '🧘', '🧮', '🧑‍🏫'];

/** Form for an own role (name, icon, description, system prompt). */
export const RoleEditor: FC<RoleEditorProps> = ({ role, onSave, onCancel }) => {
  const { t } = useTranslation();
  const [name, setName] = useState(role?.name ?? '');
  const [icon, setIcon] = useState(role?.icon ?? DEFAULT_ROLE_ICON);
  const [description, setDescription] = useState(role?.description ?? '');
  const [systemPrompt, setSystemPrompt] = useState(role?.systemPrompt ?? '');

  const nameOk = name.trim().length > 0;
  const promptOk = systemPrompt.trim().length > 0;

  const inputClass = 'w-full px-3 py-2 rounded-xl border border-zinc-500 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-indigo-500';
  const labelClass = 'block text-sm font-semibold text-zinc-700 dark:text-zinc-200 mb-1';

  return (
    <form
      className="bg-white dark:bg-zinc-900 rounded-2xl p-5 shadow-sm border border-zinc-200 dark:border-zinc-800 mb-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (nameOk && promptOk) {
          onSave({ name, description, systemPrompt, icon });
        }
      }}
    >
      <h2 className="font-bold text-lg mb-4 text-zinc-800 dark:text-zinc-100">
        {role ? t('roles.edit') : t('roles.new')}
      </h2>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="role-name" className={labelClass}>{t('roles.name')}</label>
          <input
            id="role-name"
            type="text"
            value={name}
            maxLength={ROLE_NAME_MAX_CHARS}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('roles.namePlaceholder')}
            aria-required="true"
            aria-invalid={!nameOk && name.length > 0}
            className={inputClass}
          />
        </div>
        <div>
          <span id="role-icon-label" className={labelClass}>{t('roles.icon')}</span>
          <div className="flex flex-wrap items-center gap-1" role="group" aria-labelledby="role-icon-label">
            {ICON_SUGGESTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => setIcon(emoji)}
                aria-pressed={icon === emoji}
                aria-label={emoji}
                className={`w-9 h-9 rounded-xl text-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  icon === emoji
                    ? 'bg-indigo-600 text-white'
                    : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <span aria-hidden="true">{emoji}</span>
              </button>
            ))}
            <label className="sr-only" htmlFor="role-icon">{t('roles.icon')}</label>
            <input
              id="role-icon"
              type="text"
              value={icon}
              maxLength={ROLE_ICON_MAX_CHARS}
              onChange={(e) => setIcon(e.target.value)}
              className="w-16 px-2 py-1.5 rounded-xl border border-zinc-500 bg-white dark:bg-zinc-800 text-zinc-800 dark:text-zinc-100 text-center focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">{t('roles.iconHint')}</p>
        </div>
      </div>

      <div className="mt-4">
        <label htmlFor="role-description" className={labelClass}>{t('roles.description')}</label>
        <input
          id="role-description"
          type="text"
          value={description}
          maxLength={ROLE_DESCRIPTION_MAX_CHARS}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t('roles.descriptionPlaceholder')}
          className={inputClass}
        />
      </div>

      <div className="mt-4">
        <label htmlFor="role-prompt" className={labelClass}>{t('roles.systemPrompt')}</label>
        <textarea
          id="role-prompt"
          value={systemPrompt}
          maxLength={ROLE_PROMPT_MAX_CHARS}
          onChange={(e) => setSystemPrompt(e.target.value)}
          placeholder={t('roles.promptPlaceholder')}
          rows={6}
          aria-required="true"
          aria-invalid={!promptOk && systemPrompt.length > 0}
          className={`${inputClass} resize-y`}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 mt-1">
          <p className="text-xs text-zinc-600 dark:text-zinc-400">{t('roles.promptHint')}</p>
          <span className="text-xs text-zinc-600 dark:text-zinc-400 tabular-nums">
            {systemPrompt.length}/{ROLE_PROMPT_MAX_CHARS}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 mt-5">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-sm rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          disabled={!nameOk || !promptOk}
          className="px-4 py-2 text-sm font-semibold rounded-xl bg-indigo-700 text-white hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {t('common.save')}
        </button>
      </div>
    </form>
  );
};
