import { AssistantRole } from '../../types';
import { error as logError, warn } from '../logging';
import { sanitizeInputLight, validateFileUpload } from '../security';

// Separate database (not the chat DB) so no version migration of the
// existing stores is needed - same decision as the memory store. Roles
// are a small, independent data set.
const DB_NAME = 'LocalLLMRoleDB';
const STORE_NAME = 'roles';

// Bump ONLY when the store or its indexes change (ordered migrations in
// onupgradeneeded below, keyed by oldVersion - see ChatStorage). Plain
// extra fields on a role survive the storage round-trip without a bump.
const DB_VERSION = 1;

// Hard limits. The role prompt is part of every request's system prompt,
// so it must stay small enough not to eat the context window of the
// small local models (same reasoning as the memory limits).
export const ROLE_NAME_MAX_CHARS = 40;
export const ROLE_DESCRIPTION_MAX_CHARS = 160;
export const ROLE_PROMPT_MAX_CHARS = 2000;
export const ROLE_ICON_MAX_CHARS = 8;
/** Upper bound for the number of roles a single import may create */
export const ROLE_IMPORT_MAX_COUNT = 100;
/** Roles import files are small JSON - anything bigger is rejected unread */
export const ROLE_IMPORT_MAX_FILE_MB = 1;

/** Shape of a predefined role as shipped in code: name, description and
 *  prompt are resolved through i18n so a language switch updates them. */
export interface BuiltinRoleDef {
  id: string;
  builtinKey: string;
  icon: string;
  nameKey: string;
  descriptionKey: string;
  promptKey: string;
}

export const BUILTIN_ROLE_DEFS: BuiltinRoleDef[] = [
  {
    id: 'builtin_translator',
    builtinKey: 'translator',
    icon: '🌐',
    nameKey: 'roles.builtin.translator.name',
    descriptionKey: 'roles.builtin.translator.description',
    promptKey: 'roles.builtin.translator.prompt',
  },
  {
    id: 'builtin_editor',
    builtinKey: 'editor',
    icon: '✒️',
    nameKey: 'roles.builtin.editor.name',
    descriptionKey: 'roles.builtin.editor.description',
    promptKey: 'roles.builtin.editor.prompt',
  },
  {
    id: 'builtin_code_coach',
    builtinKey: 'codeCoach',
    icon: '💻',
    nameKey: 'roles.builtin.codeCoach.name',
    descriptionKey: 'roles.builtin.codeCoach.description',
    promptKey: 'roles.builtin.codeCoach.prompt',
  },
  {
    id: 'builtin_brainstorm',
    builtinKey: 'brainstorm',
    icon: '💡',
    nameKey: 'roles.builtin.brainstorm.name',
    descriptionKey: 'roles.builtin.brainstorm.description',
    promptKey: 'roles.builtin.brainstorm.prompt',
  },
];

export const BUILTIN_ROLE_IDS: ReadonlySet<string> = new Set(BUILTIN_ROLE_DEFS.map((def) => def.id));

export type Translate = (key: string) => string;

/** The predefined roles, resolved in the current UI language. They live in
 *  code (plus i18n), not in the database: they cannot be deleted or
 *  edited, they follow every language switch and nothing has to be
 *  seeded or migrated. Copying one turns it into an own role. */
export const getBuiltinRoles = (t: Translate): AssistantRole[] =>
  BUILTIN_ROLE_DEFS.map((def) => ({
    id: def.id,
    name: t(def.nameKey),
    description: t(def.descriptionKey),
    systemPrompt: t(def.promptKey),
    icon: def.icon,
    isBuiltin: true,
    builtinKey: def.builtinKey,
    // Static definition: timestamps carry no information here
    createdAt: 0,
    updatedAt: 0,
  }));

export const isBuiltinRoleId = (id: unknown): boolean => typeof id === 'string' && BUILTIN_ROLE_IDS.has(id);

/** Full list shown in the UI: predefined roles first, then the own ones. */
export const mergeRoles = (customRoles: AssistantRole[], t: Translate): AssistantRole[] => [
  ...getBuiltinRoles(t),
  ...[...customRoles].sort((a, b) => a.createdAt - b.createdAt),
];

/** Editable fields of an own role (everything the form or an import fills in). */
export interface RoleInput {
  name: string;
  description: string;
  systemPrompt: string;
  icon: string;
}

const clip = (value: string, max: number): string => sanitizeInputLight(value.trim()).slice(0, max).trim();

/** Default icon when the form or an import gives none */
export const DEFAULT_ROLE_ICON = '🎭';

/**
 * Validate and normalize the editable fields of an own role. Pure: used by
 * the form, the duplicate action and the import. Throws on an empty name
 * or prompt - both are required for the role to mean anything.
 */
export const normalizeRoleInput = (input: unknown): RoleInput => {
  if (typeof input !== 'object' || input === null) {
    throw new Error('Role input must be an object');
  }
  const raw = input as Record<string, unknown>;
  const str = (value: unknown): string => (typeof value === 'string' ? value : '');
  const name = clip(str(raw['name']), ROLE_NAME_MAX_CHARS);
  const systemPrompt = clip(str(raw['systemPrompt']), ROLE_PROMPT_MAX_CHARS);
  if (name.length === 0) {
    throw new Error('Role name must be a non-empty string');
  }
  if (systemPrompt.length === 0) {
    throw new Error('Role system prompt must be a non-empty string');
  }
  // Icons are emoji text rendered by React as text (never an URL or
  // markup): strip tags, cap the length, fall back to the default.
  const icon = clip(str(raw['icon']), ROLE_ICON_MAX_CHARS) || DEFAULT_ROLE_ICON;
  return {
    name,
    description: clip(str(raw['description']), ROLE_DESCRIPTION_MAX_CHARS),
    systemPrompt,
    icon,
  };
};

/** Structural check of a stored/imported role object */
export const validateRole = (role: unknown): role is AssistantRole =>
  typeof role === 'object' &&
  role !== null &&
  isValidRoleId((role as AssistantRole).id) &&
  typeof (role as AssistantRole).name === 'string' &&
  typeof (role as AssistantRole).description === 'string' &&
  typeof (role as AssistantRole).systemPrompt === 'string' &&
  typeof (role as AssistantRole).icon === 'string' &&
  typeof (role as AssistantRole).isBuiltin === 'boolean' &&
  typeof (role as AssistantRole).createdAt === 'number' &&
  typeof (role as AssistantRole).updatedAt === 'number' &&
  ((role as AssistantRole).builtinKey === undefined || typeof (role as AssistantRole).builtinKey === 'string');

/** New own role from normalized fields (fresh id, timestamps) */
export const createRole = (input: RoleInput): AssistantRole => {
  const now = Date.now();
  return {
    id: `role_${now}_${Math.random().toString(36).slice(2, 11)}`,
    ...normalizeRoleInput(input),
    isBuiltin: false,
    createdAt: now,
    updatedAt: now,
  };
};

/** Build the text block a role contributes to the system prompt, or null
 *  when no role is active (or the role has no prompt text). */
export const buildRolePromptBlock = (role: AssistantRole | null | undefined): string | null => {
  const prompt = role?.systemPrompt?.trim();
  if (!prompt) {
    return null;
  }
  return prompt;
};

/** Ids of roles are generated by the app (`role_<ts>_<rand>` or
 *  `builtin_<key>`) - this pattern keeps imports and chat references from
 *  carrying anything else into storage. */
export const ROLE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const isValidRoleId = (id: unknown): id is string => typeof id === 'string' && ROLE_ID_PATTERN.test(id);

/** A chat's role reference from an untrusted source (backup import):
 *  a well formed id or nothing. Builtin ids stay as they are, anything
 *  malformed is dropped - the chat then simply has no role. */
export const normalizeChatRoleId = (value: unknown): string | undefined =>
  typeof value === 'string' && isValidRoleId(value.trim()) ? value.trim() : undefined;

/** One entry of an import after validation */
export interface NormalizedRoleImport {
  input: RoleInput;
  /** Id from the import file - used to re-link the chats of a backup to
   *  their re-created roles. Absent when the file's id is malformed. */
  sourceId?: string;
}

/**
 * Validate and normalize the role entries of an import. Accepts the
 * array of a roles export or the `roles` array of a backup; every entry
 * is reduced to the editable fields (own roles only - `isBuiltin` from
 * the file is never trusted), capped and tag-stripped. Entries without
 * a name or prompt are skipped, the count is capped.
 */
export const normalizeImportedRoles = (entries: unknown): NormalizedRoleImport[] => {
  if (!Array.isArray(entries)) {
    return [];
  }
  const result: NormalizedRoleImport[] = [];
  for (const entry of entries.slice(0, ROLE_IMPORT_MAX_COUNT)) {
    try {
      const input = normalizeRoleInput(entry);
      const sourceId = normalizeChatRoleId((entry as Record<string, unknown>)['id']);
      result.push(sourceId ? { input, sourceId } : { input });
    } catch {
      warn('Invalid role skipped during import');
    }
  }
  return result;
};

/** Shape of a roles export file (own roles only - predefined roles ship with the app) */
export interface RolesExportFile {
  version: '1.0';
  kind: 'kikobold-roles';
  timestamp: number;
  roles: Array<Omit<AssistantRole, 'isBuiltin' | 'builtinKey'>>;
}

export const serializeRolesExport = (customRoles: AssistantRole[]): string => {
  const roles = customRoles
    .filter((role) => !role.isBuiltin && validateRole(role))
    .map(({ isBuiltin: _isBuiltin, builtinKey: _builtinKey, ...rest }) => rest);
  const file: RolesExportFile = {
    version: '1.0',
    kind: 'kikobold-roles',
    timestamp: Date.now(),
    roles,
  };
  return JSON.stringify(file, null, 2);
};

/** Download the roles export as a JSON file (Blob download like the chat backup) */
export const downloadRolesExport = (customRoles: AssistantRole[]): void => {
  const blob = new Blob([serializeRolesExport(customRoles)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `roles-export-${new Date().toISOString().split('T')[0]}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

/**
 * Parse a roles export file (or a backup's `roles` array) into
 * normalized own-role entries. The file size is capped before reading.
 */
export const parseRolesImportFile = async (file: File): Promise<NormalizedRoleImport[]> => {
  const check = validateFileUpload(file, ROLE_IMPORT_MAX_FILE_MB, ['.json']);
  if (!check.valid) {
    throw new Error(check.error ?? 'Invalid roles file');
  }
  const text = await file.text();
  return parseRolesImportJson(text);
};

/** Parse a roles JSON document (string form): an array of roles or an
 *  object with a `roles` array (the backup format). */
export const parseRolesImportJson = (json: string): NormalizedRoleImport[] => {
  if (typeof json !== 'string' || json.trim().length === 0) {
    throw new Error('Empty roles import');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Roles import is not valid JSON');
  }
  if (Array.isArray(parsed)) {
    return normalizeImportedRoles(parsed);
  }
  if (typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { roles?: unknown }).roles)) {
    return normalizeImportedRoles((parsed as { roles: unknown[] }).roles);
  }
  throw new Error('Roles import: expected an array or an object with a "roles" array');
};

// ---------------------------------------------------------------------------
// IndexedDB (own roles)
// ---------------------------------------------------------------------------

let db: IDBDatabase | null = null;
let dbReadyPromise: Promise<void> | null = null;

export const initRoleDB = (): Promise<void> => {
  dbReadyPromise ??= openRoleDB().catch((err: unknown) => {
    // Do not cache the rejection: a transient failure would otherwise
    // block every later operation until the page is reloaded.
    dbReadyPromise = null;
    throw err;
  });
  return dbReadyPromise;
};

const openRoleDB = (): Promise<void> => {
  return new Promise((resolve, reject) => {
    try {
      if (!window.indexedDB) {
        throw new Error('IndexedDB is not supported in this browser');
      }

      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = (): void => {
        logError('IndexedDB error:', request.error);
        reject(request.error ?? new Error('Failed to open role database'));
      };

      request.onsuccess = (): void => {
        db = request.result;
        resolve();
      };

      request.onupgradeneeded = (event): void => {
        try {
          const database = (event.target as IDBOpenDBRequest).result;
          const oldVersion = event.oldVersion;
          // Migrations are ordered by oldVersion; new ones are appended.
          if (oldVersion < 1 && !database.objectStoreNames.contains(STORE_NAME)) {
            database.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        } catch (error) {
          logError('Role database upgrade error:', error);
          reject(error);
        }
      };
    } catch (error) {
      logError('Role database initialization error:', error);
      reject(error);
    }
  });
};

const requireDb = async (): Promise<IDBDatabase> => {
  await initRoleDB();
  if (!db) {throw new Error('Database not initialized');}
  return db;
};

/** All own roles as stored (invalid rows are filtered out), oldest first */
export const getAllCustomRoles = async (): Promise<AssistantRole[]> => {
  const database = await requireDb();
  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readonly');
      const request = transaction.objectStore(STORE_NAME).getAll();

      request.onerror = (): void => {
        logError('Failed to load roles:', request.error);
        reject(request.error ?? new Error('Failed to load roles'));
      };

      request.onsuccess = (): void => {
        const rows = Array.isArray(request.result) ? request.result : [];
        const valid = rows.filter((row): row is AssistantRole => validateRole(row) && !row.isBuiltin);
        valid.sort((a, b) => a.createdAt - b.createdAt);
        resolve(valid);
      };
    } catch (error) {
      logError('Error loading roles:', error);
      reject(error);
    }
  });
};

/** Persist an own role. Predefined roles are code, not data: a row with
 *  isBuiltin=true is refused (and never written). Text fields are
 *  sanitized/truncated again here so a hand-crafted caller cannot store
 *  more than the limits allow. */
export const saveRole = async (role: AssistantRole): Promise<void> => {
  const database = await requireDb();

  if (!validateRole(role)) {
    throw new Error('Invalid role object');
  }
  if (role.isBuiltin || isBuiltinRoleId(role.id)) {
    throw new Error('Predefined roles cannot be stored');
  }
  const sanitized: AssistantRole = {
    ...role,
    ...normalizeRoleInput(role),
    isBuiltin: false,
    updatedAt: Date.now(),
  };

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const request = transaction.objectStore(STORE_NAME).put(sanitized);

      request.onerror = (): void => {
        logError('Failed to save role:', request.error);
        reject(request.error ?? new Error('Failed to save role'));
      };
      request.onsuccess = (): void => resolve();
    } catch (error) {
      logError('Error saving role:', error);
      reject(error);
    }
  });
};

export const deleteRole = async (id: string): Promise<void> => {
  const database = await requireDb();

  if (typeof id !== 'string' || !isValidRoleId(id)) {
    throw new Error('Invalid role ID');
  }
  if (isBuiltinRoleId(id)) {
    throw new Error('Predefined roles cannot be deleted');
  }

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const request = transaction.objectStore(STORE_NAME).delete(id);

      request.onerror = (): void => {
        logError('Failed to delete role:', request.error);
        reject(request.error ?? new Error('Failed to delete role'));
      };
      request.onsuccess = (): void => resolve();
    } catch (error) {
      logError('Error deleting role:', error);
      reject(error);
    }
  });
};

/** Delete ALL own roles (used by the "delete everything" action) */
export const clearAllRoles = async (): Promise<void> => {
  const database = await requireDb();

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const request = transaction.objectStore(STORE_NAME).clear();

      request.onerror = (): void => {
        logError('Failed to clear roles:', request.error);
        reject(request.error ?? new Error('Failed to clear roles'));
      };
      request.onsuccess = (): void => resolve();
    } catch (error) {
      logError('Error clearing roles:', error);
      reject(error);
    }
  });
};
