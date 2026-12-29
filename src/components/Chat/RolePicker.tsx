import { FC, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AssistantRole } from '../../types';
import { useFocusTrap } from '../../hooks/useFocusTrap';

interface RolePickerProps {
  /** All roles (predefined + own), predefined first */
  roles: AssistantRole[];
  /** Role of the open chat (null/undefined = none) */
  selectedRoleId: string | null | undefined;
  /** Picks a role for the chat; null removes it */
  onSelect: (roleId: string | null) => void;
  /** Opens the roles page (optional) */
  onManageRoles?: () => void;
}

/**
 * Role picker of a chat (v4.3.55): a chip in the chat header showing the
 * active role (or "Rolle wählen"), plus a small button to remove the
 * role. The chip opens a modal dialog listing every role - keyboard
 * operable (focus trap, Esc, focus returns to the chip), roles are
 * toggle buttons with aria-pressed so the current state is announced.
 */
export const RolePicker: FC<RolePickerProps> = ({ roles, selectedRoleId, onSelect, onManageRoles }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const close = (): void => setOpen(false);
  const trapRef = useFocusTrap(open, close);

  const selected = roles.find((role) => role.id === selectedRoleId) ?? null;

  const pick = (roleId: string | null): void => {
    onSelect(roleId);
    setOpen(false);
  };

  const chipClass = 'inline-flex items-center gap-1.5 max-w-full px-3 py-1.5 border rounded-lg text-sm transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500';
  const activeClass = 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300';
  const inactiveClass = 'border-zinc-500 dark:border-zinc-600 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800';

  return (
    <div className="flex items-center gap-2 min-w-0">
      <span id="role-picker-label" className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
        {t('roles.current')}:
      </span>
      <button
        type="button"
        data-tour="role-picker"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby="role-picker-label role-picker-name"
        onClick={() => setOpen(true)}
        className={`${chipClass} ${selected ? activeClass : inactiveClass}`}
      >
        <span aria-hidden="true">{selected ? selected.icon : '🎭'}</span>
        <span id="role-picker-name" className="truncate">
          {selected ? selected.name : t('roles.choose')}
        </span>
        <span aria-hidden="true" className="text-xs">▾</span>
      </button>
      {selected && (
        <button
          type="button"
          data-tour="role-remove"
          onClick={() => pick(null)}
          aria-label={t('roles.remove')}
          title={t('roles.remove')}
          className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-red-600 dark:hover:text-red-400 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 text-sm"
        >
          ✕
        </button>
      )}

      {open && (
        <div
          ref={trapRef}
          className="fixed inset-0 z-[60] bg-zinc-950/70 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="role-picker-title"
          aria-describedby="role-picker-hint"
        >
          <div className="bg-white dark:bg-zinc-900 rounded-3xl shadow-2xl max-w-md w-full border border-zinc-200 dark:border-zinc-800 p-6 max-h-[85vh] flex flex-col">
            <h2 id="role-picker-title" className="text-xl font-bold text-zinc-800 dark:text-zinc-100 mb-2">
              🎭 {t('roles.pickTitle')}
            </h2>
            <p id="role-picker-hint" className="text-sm text-zinc-600 dark:text-zinc-400 mb-4">
              {t('roles.pickHint')}
            </p>
            <ul className="space-y-2 overflow-y-auto flex-1 min-h-0 mb-5" aria-label={t('roles.pickTitle')}>
              <li>
                <button
                  type="button"
                  onClick={() => pick(null)}
                  aria-pressed={!selected}
                  className={`w-full text-left px-4 py-2.5 rounded-xl border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                    !selected ? activeClass : inactiveClass
                  }`}
                >
                  <span className="block font-semibold">{t('roles.none')}</span>
                  <span className="block text-xs text-zinc-600 dark:text-zinc-400">{t('roles.noneHint')}</span>
                </button>
              </li>
              {roles.map((role) => {
                const active = role.id === selected?.id;
                return (
                  <li key={role.id}>
                    <button
                      type="button"
                      onClick={() => pick(role.id)}
                      aria-pressed={active}
                      className={`w-full text-left px-4 py-2.5 rounded-xl border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                        active ? activeClass : inactiveClass
                      }`}
                    >
                      <span className="flex items-center gap-2 font-semibold">
                        <span aria-hidden="true">{role.icon}</span>
                        <span className="truncate">{role.name}</span>
                        {role.isBuiltin && (
                          <span className="ml-auto shrink-0 text-[11px] font-medium uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
                            {t('roles.builtinLabel')}
                          </span>
                        )}
                      </span>
                      {role.description && (
                        <span className="block text-xs text-zinc-600 dark:text-zinc-400 mt-0.5 line-clamp-2">{role.description}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap gap-2 justify-end">
              {onManageRoles && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onManageRoles();
                  }}
                  className="px-4 py-2 text-sm rounded-xl bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
                >
                  {t('roles.manage')}
                </button>
              )}
              <button
                type="button"
                onClick={close}
                className="px-4 py-2 text-sm rounded-xl bg-indigo-700 text-white font-semibold hover:opacity-90 transition-opacity"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
