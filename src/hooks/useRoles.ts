import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AssistantRole } from '../types';
import * as RoleStorage from '../services/storage/AssistantRoleStorage';
import { ROLE_NAME_MAX_CHARS, type RoleInput } from '../services/storage/AssistantRoleStorage';
import * as ChatStorage from '../services/storage/ChatStorage';
import { error as logError, warn } from '../services/logging';

export interface RolesImportResult {
  /** Roles that made it into the storage */
  imported: AssistantRole[];
  /** Import-file id -> id of the re-created role (re-links backup chats) */
  idMap: Map<string, string>;
}

export const useRoles = (): {
  /** Predefined (resolved in the UI language) + own roles, predefined first */
  roles: AssistantRole[];
  /** Own roles only (what the backup and the roles export contain) */
  customRoles: AssistantRole[];
  /** False until the first storage read has finished */
  rolesReady: boolean;
  createRole: (input: RoleInput) => Promise<AssistantRole>;
  updateRole: (role: AssistantRole, input: RoleInput) => Promise<void>;
  /** Deletes the role and drops its reference from every chat; returns
   *  the number of chats that referenced it */
  deleteRole: (id: string) => Promise<number>;
  /** Copy a role (predefined or own) into a new own role */
  duplicateRole: (role: AssistantRole) => Promise<AssistantRole>;
  /** Import validated/normalized entries (backup `roles` array or a
   *  roles export). Every entry becomes a fresh own role. */
  importRoles: (entries: unknown) => Promise<RolesImportResult>;
  clearAllRoles: () => Promise<void>;
} => {
  const { t } = useTranslation();
  const [customRoles, setCustomRoles] = useState<AssistantRole[]>([]);
  const [rolesReady, setRolesReady] = useState(false);

  useEffect(() => {
    RoleStorage.getAllCustomRoles()
      .then((all) => { setCustomRoles(all); })
      .catch((err) => { logError('Failed to load roles:', err); })
      .finally(() => { setRolesReady(true); });
  }, []);

  // The predefined roles are resolved through i18n, so the merged list
  // follows every language switch.
  const roles = useMemo(() => RoleStorage.mergeRoles(customRoles, t), [customRoles, t]);

  const createRole = useCallback(async (input: RoleInput): Promise<AssistantRole> => {
    const role = RoleStorage.createRole(input);
    await RoleStorage.saveRole(role);
    setCustomRoles((prev) => [...prev, role]);
    return role;
  }, []);

  const updateRole = useCallback(async (role: AssistantRole, input: RoleInput): Promise<void> => {
    if (role.isBuiltin) {
      throw new Error('Predefined roles cannot be edited');
    }
    const updated: AssistantRole = {
      ...role,
      ...RoleStorage.normalizeRoleInput(input),
      isBuiltin: false,
      updatedAt: Date.now(),
    };
    await RoleStorage.saveRole(updated);
    setCustomRoles((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  }, []);

  const deleteRole = useCallback(async (id: string): Promise<number> => {
    await RoleStorage.deleteRole(id);
    setCustomRoles((prev) => prev.filter((r) => r.id !== id));
    // Chats that used the role lose the reference (instead of pointing
    // at an id that no longer exists).
    const changed = await ChatStorage.removeRoleFromAllChats(id);
    return changed;
  }, []);

  const duplicateRole = useCallback(async (role: AssistantRole): Promise<AssistantRole> => {
    const name = `${role.name} ${t('roles.duplicateSuffix')}`.trim().slice(0, ROLE_NAME_MAX_CHARS).trim();
    return createRole({
      name,
      description: role.description,
      systemPrompt: role.systemPrompt,
      icon: role.icon,
    });
  }, [createRole, t]);

  const importRoles = useCallback(async (entries: unknown): Promise<RolesImportResult> => {
    const normalized = RoleStorage.normalizeImportedRoles(entries);
    const idMap = new Map<string, string>();
    const imported: AssistantRole[] = [];
    for (const entry of normalized) {
      try {
        const role = await createRole(entry.input);
        imported.push(role);
        if (entry.sourceId) {
          idMap.set(entry.sourceId, role.id);
        }
      } catch (err) {
        warn(`Skipping role during import: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { imported, idMap };
  }, [createRole]);

  const clearAllRoles = useCallback(async (): Promise<void> => {
    await RoleStorage.clearAllRoles();
    setCustomRoles([]);
  }, []);

  return {
    roles,
    customRoles,
    rolesReady,
    createRole,
    updateRole,
    deleteRole,
    duplicateRole,
    importRoles,
    clearAllRoles,
  };
};
