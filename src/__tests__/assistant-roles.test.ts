import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import de from '../locales/de.json';
import en from '../locales/en.json';
import { composeSystemPrompt } from '../services/llm/text-processing';
import {
  buildRolePromptBlock,
  BUILTIN_ROLE_DEFS,
  clearAllRoles,
  createRole,
  DEFAULT_ROLE_ICON,
  deleteRole,
  getAllCustomRoles,
  getBuiltinRoles,
  mergeRoles,
  normalizeChatRoleId,
  normalizeImportedRoles,
  normalizeRoleInput,
  parseRolesImportJson,
  ROLE_DESCRIPTION_MAX_CHARS,
  ROLE_IMPORT_MAX_COUNT,
  ROLE_NAME_MAX_CHARS,
  saveRole,
  serializeRolesExport,
  validateRole,
} from '../services/storage/AssistantRoleStorage';
import { getChat, removeRoleFromAllChats, saveChat, updateChatMetadata } from '../services/storage/ChatStorage';
import { exportChats, importChats } from '../services/storage/chat-export-import';
import type { AssistantRole, Chat } from '../types';

// ---------------------------------------------------------------------------
// Minimal in-memory IndexedDB: requests settle asynchronously (like the
// real API), so `request.onsuccess = ...` assigned after the call is
// honoured. Only what the role store + chat store use is implemented.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown> & { id: IDBValidKey };

class MemRequest {
  result: unknown = undefined;
  error: unknown = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onupgradeneeded: ((event: unknown) => void) | null = null;
  settleLater(getter: () => unknown): this {
    setTimeout(() => {
      this.result = getter();
      this.onsuccess?.();
    }, 0);
    return this;
  }
}

class MemCursor {
  done: boolean;
  value: unknown;
  constructor(
    private readonly request: MemRequest,
    private readonly table: Map<IDBValidKey, Row>,
    private readonly keys: IDBValidKey[],
    private readonly index: number,
  ) {
    this.done = index >= keys.length;
    this.value = this.done ? undefined : structuredClone(table.get(keys[index]));
  }
  update(value: Row): void {
    this.table.set(value.id, structuredClone(value));
  }
  // Like the real API: continuing re-fires the request's onsuccess, with
  // the next cursor as result - or null once the cursor is exhausted.
  continue(): void {
    const next = new MemCursor(this.request, this.table, this.keys, this.index + 1);
    setTimeout(() => {
      this.request.result = next.done ? null : next;
      this.request.onsuccess?.();
    }, 0);
  }
}

class MemStore {
  constructor(private readonly table: Map<IDBValidKey, Row>) {}
  put(value: Row): MemRequest {
    this.table.set(value.id, structuredClone(value));
    return new MemRequest().settleLater(() => value.id);
  }
  get(key: IDBValidKey): MemRequest {
    return new MemRequest().settleLater(() => structuredClone(this.table.get(key) ?? null));
  }
  getAll(): MemRequest {
    return new MemRequest().settleLater(() => [...this.table.values()].map((row) => structuredClone(row)));
  }
  delete(key: IDBValidKey): MemRequest {
    this.table.delete(key);
    return new MemRequest().settleLater(() => undefined);
  }
  clear(): MemRequest {
    this.table.clear();
    return new MemRequest().settleLater(() => undefined);
  }
  openCursor(): MemRequest {
    const request = new MemRequest();
    setTimeout(() => {
      const first = new MemCursor(request, this.table, [...this.table.keys()], 0);
      request.result = first.done ? null : first;
      request.onsuccess?.();
    }, 0);
    return request;
  }
}

class MemDatabase {
  private readonly stores = new Map<string, Map<IDBValidKey, Row>>();
  objectStoreNames = { contains: (name: string): boolean => this.stores.has(name) };
  transaction(names: string[]): { objectStore: () => MemStore } {
    const name = names[0];
    if (!this.stores.has(name)) {this.stores.set(name, new Map());}
    return { objectStore: () => new MemStore(this.stores.get(name) as Map<IDBValidKey, Row>) };
  }
  createObjectStore(name: string): { createIndex: () => void } {
    this.stores.set(name, new Map());
    return { createIndex: (): void => undefined };
  }
}

/** Each `open()` gets its own database so the two stores never mix. */
const installIndexedDbMock = (): void => {
  const open = (): MemRequest => {
    const db = new MemDatabase();
    const req = new MemRequest();
    setTimeout(() => {
      req.onupgradeneeded?.({ oldVersion: 0, target: { result: db } });
      req.result = db;
      req.onsuccess?.();
    }, 0);
    return req;
  };
  const indexedDB = { open };
  Object.assign(globalThis, { indexedDB });
  Object.assign(window, { indexedDB });
};

const builtinRole = (over: Partial<AssistantRole> = {}): AssistantRole => ({
  id: 'builtin_translator',
  name: 'Übersetzer',
  description: 'd',
  systemPrompt: 'You translate.',
  icon: '🌐',
  isBuiltin: true,
  builtinKey: 'translator',
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

const customRole = (over: Partial<AssistantRole> = {}): AssistantRole => ({
  id: 'role_1_aaaaaaaa',
  name: 'Tester',
  description: 'Tests things',
  systemPrompt: 'You are a tester.',
  icon: '🧪',
  isBuiltin: false,
  createdAt: 1000,
  updatedAt: 1000,
  ...over,
});

const mockT = (key: string): string => key.split('.').pop() ?? key;

const waitFor = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 5));
};

const chatRow = (over: Partial<Chat> = {}): Chat => ({
  id: 'chat_1',
  profileId: 'profile_default',
  title: 'Test chat',
  messages: [],
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

describe('AssistantRoleStorage (v4.3.55)', () => {
  beforeEach(() => {
    vi.resetModules();
    installIndexedDbMock();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('predefined roles', () => {
    it('ships four predefined roles with stable ids, resolved through i18n', () => {
      const roles = getBuiltinRoles(mockT);
      expect(roles).toHaveLength(4);
      expect(roles.map((role) => role.id)).toEqual([
        'builtin_translator',
        'builtin_editor',
        'builtin_code_coach',
        'builtin_brainstorm',
      ]);
      expect(roles.every((role) => role.isBuiltin)).toBe(true);
      expect(roles[0].name).toBe('name');
      expect(roles[0].icon).toBe('🌐');
    });

    it('has a translation for every predefined role in de and en', () => {
      const locales: Array<[string, Record<string, unknown>]> = [['de', de], ['en', en]];
      for (const [lang, table] of locales) {
        const flat = (obj: Record<string, unknown>, prefix = ''): Record<string, unknown> =>
          Object.fromEntries(
            Object.entries(obj).flatMap(([k, v]) =>
              v && typeof v === 'object' ? Object.entries(flat(v as Record<string, unknown>, `${prefix}${k}.`)) : [[`${prefix}${k}`, v]],
            ),
          );
        const keys = flat(table);
        for (const def of BUILTIN_ROLE_DEFS) {
          for (const key of [def.nameKey, def.descriptionKey, def.promptKey]) {
            expect(typeof keys[key], `${lang} ${key}`).toBe('string');
            const minimum = key === def.nameKey ? 1 : 20;
            expect((keys[key] as string).length, `${lang} ${key}`).toBeGreaterThanOrEqual(minimum);
          }
        }
      }
    });

    it('merges predefined roles first, then own roles oldest first', () => {
      const newer = customRole({ id: 'role_2', name: 'B', createdAt: 2000 });
      const older = customRole({ id: 'role_3', name: 'A', createdAt: 500 });
      const merged = mergeRoles([newer, older], mockT);
      expect(merged).toHaveLength(6);
      expect(merged.slice(0, 4).every((role) => role.isBuiltin)).toBe(true);
      expect(merged.slice(4).map((role) => role.name)).toEqual(['A', 'B']);
    });
  });

  describe('prompt composition', () => {
    it('puts the role prompt first and keeps memory/profile order', () => {
      const composed = composeSystemPrompt({
        rolePrompt: buildRolePromptBlock(customRole({ systemPrompt: '  ROLE  ' })),
        memoryBlock: 'MEM',
        profilePrompt: 'PROFILE',
      });
      expect(composed).toBe('ROLE\n\nMEM\n\nPROFILE');
    });

    it('yields exactly the previous prompt when no role is active', () => {
      expect(composeSystemPrompt({ memoryBlock: 'MEM', profilePrompt: 'PROFILE' })).toBe('MEM\n\nPROFILE');
      expect(composeSystemPrompt({ memoryBlock: null, profilePrompt: 'PROFILE' })).toBe('PROFILE');
      expect(composeSystemPrompt({ rolePrompt: '', memoryBlock: '   ', profilePrompt: null })).toBe('');
    });

    it('returns null from buildRolePromptBlock without a usable prompt', () => {
      expect(buildRolePromptBlock(null)).toBeNull();
      expect(buildRolePromptBlock(undefined)).toBeNull();
      expect(buildRolePromptBlock(customRole({ systemPrompt: '   ' }))).toBeNull();
    });
  });

  describe('normalizeRoleInput', () => {
    it('strips tags, trims, caps fields and defaults the icon', () => {
      const input = normalizeRoleInput({
        name: '  <b>Dev</b>  ',
        description: 'x'.repeat(ROLE_DESCRIPTION_MAX_CHARS + 50),
        systemPrompt: 'You are <i>a</i> dev.',
        icon: '<img src=x onerror=1>🧪',
      });
      expect(input.name).toBe('Dev');
      expect(input.description).toHaveLength(ROLE_DESCRIPTION_MAX_CHARS);
      expect(input.systemPrompt).toBe('You are a dev.');
      // The tag is stripped, the emoji behind it survives
      expect(input.icon).toBe('🧪');
      expect(normalizeRoleInput({ name: 'N', systemPrompt: 'P', icon: '<b></b>' }).icon).toBe(DEFAULT_ROLE_ICON);
    });

    it('keeps a short emoji icon', () => {
      expect(normalizeRoleInput({ name: 'N', systemPrompt: 'P', icon: '🧭' }).icon).toBe('🧭');
    });

    it('rejects an empty name or prompt and non-objects', () => {
      expect(() => normalizeRoleInput({ name: '  ', systemPrompt: 'x' })).toThrow();
      expect(() => normalizeRoleInput({ name: 'n', systemPrompt: '  ' })).toThrow();
      expect(() => normalizeRoleInput({ name: 5, systemPrompt: 'x' })).toThrow();
      expect(() => normalizeRoleInput(null)).toThrow();
      expect(() => normalizeRoleInput('role')).toThrow();
    });
  });

  describe('IndexedDB store', () => {
    it('creates, persists, updates and deletes an own role', async () => {
      const role = createRole({ name: 'Coach', description: 'd', systemPrompt: 'You coach.', icon: '💻' });
      expect(role.isBuiltin).toBe(false);
      expect(role.id).toMatch(/^role_\d+_[a-z0-9]+$/);
      await saveRole(role);
      await waitFor();

      const loaded = await getAllCustomRoles();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].name).toBe('Coach');

      const updated = { ...role, name: 'Head coach', updatedAt: Date.now() };
      await saveRole(updated);
      await waitFor();
      expect((await getAllCustomRoles())[0].name).toBe('Head coach');

      await deleteRole(role.id);
      await waitFor();
      expect(await getAllCustomRoles()).toEqual([]);
    });

    it('refuses predefined roles and malformed rows', async () => {
      await expect(saveRole(builtinRole())).rejects.toThrow();
      await expect(saveRole(customRole({ id: 'builtin_editor' }))).rejects.toThrow();
      await expect(saveRole({ ...customRole(), name: 7 } as unknown as AssistantRole)).rejects.toThrow();
      await expect(deleteRole('builtin_translator')).rejects.toThrow();
      await expect(deleteRole('')).rejects.toThrow();
      await expect(saveRole({ ...customRole(), systemPrompt: '   ' } as AssistantRole)).rejects.toThrow();
    });

    it('re-sanitizes text fields on save', async () => {
      await saveRole({ ...customRole(), name: 'x'.repeat(ROLE_NAME_MAX_CHARS + 20) });
      await waitFor();
      const [row] = await getAllCustomRoles();
      expect(row.name).toHaveLength(ROLE_NAME_MAX_CHARS);
    });

    it('clears all own roles', async () => {
      await saveRole(createRole({ name: 'A', description: '', systemPrompt: 'P', icon: '' }));
      await saveRole(createRole({ name: 'B', description: '', systemPrompt: 'P', icon: '' }));
      await waitFor();
      await clearAllRoles();
      await waitFor();
      expect(await getAllCustomRoles()).toEqual([]);
    });
  });

  describe('chat role reference', () => {
    it('sets, reads and clears roleId through updateChatMetadata', async () => {
      await saveChat(chatRow());
      await waitFor();
      await updateChatMetadata('chat_1', { roleId: customRole().id });
      await waitFor();
      expect((await getChat('chat_1'))?.roleId).toBe('role_1_aaaaaaaa');
      await updateChatMetadata('chat_1', { roleId: null });
      await waitFor();
      expect((await getChat('chat_1'))?.roleId).toBeNull();
    });

    it('rejects malformed role ids on the chat', async () => {
      await saveChat(chatRow());
      await waitFor();
      await expect(updateChatMetadata('chat_1', { roleId: 'x'.repeat(65) })).rejects.toThrow();
      await expect(updateChatMetadata('chat_1', { roleId: '' })).rejects.toThrow();
    });

    it('removes the reference from every chat using the role', async () => {
      await saveChat(chatRow({ id: 'chat_1', roleId: 'role_x' }));
      await saveChat(chatRow({ id: 'chat_2', roleId: 'role_x' }));
      await saveChat(chatRow({ id: 'chat_3', roleId: 'builtin_editor' }));
      await saveChat(chatRow({ id: 'chat_4' }));
      await waitFor();
      const changed = await removeRoleFromAllChats('role_x');
      expect(changed).toBe(2);
      await waitFor();
      expect((await getChat('chat_1'))?.roleId).toBeNull();
      expect((await getChat('chat_2'))?.roleId).toBeNull();
      expect((await getChat('chat_3'))?.roleId).toBe('builtin_editor');
      expect((await getChat('chat_4'))?.roleId).toBeUndefined();
    });
  });

  describe('export / import', () => {
    it('normalizes imported entries, never trusting isBuiltin or ids', () => {
      const normalized = normalizeImportedRoles([
        { id: 'role_old', name: 'Old <b>one</b>', description: '', systemPrompt: 'P', icon: '', isBuiltin: true },
        { id: 42, name: 'No id', systemPrompt: 'P2' },
        { name: 'missing prompt' },
        'garbage',
        null,
      ]);
      expect(normalized).toHaveLength(2);
      expect(normalized[0]).toEqual({
        input: { name: 'Old one', description: '', systemPrompt: 'P', icon: DEFAULT_ROLE_ICON },
        sourceId: 'role_old',
      });
      expect(normalized[1].sourceId).toBeUndefined();
    });

    it('caps the number of imported roles', () => {
      const many = Array.from({ length: ROLE_IMPORT_MAX_COUNT + 10 }, (_, i) => ({ id: `r${i}`, name: `R${i}`, systemPrompt: 'P' }));
      expect(normalizeImportedRoles(many)).toHaveLength(ROLE_IMPORT_MAX_COUNT);
    });

    it('accepts an array or a { roles } document and rejects everything else', () => {
      expect(parseRolesImportJson('[{"name":"A","systemPrompt":"P"}]')).toHaveLength(1);
      expect(parseRolesImportJson('{"roles":[{"name":"A","systemPrompt":"P"}]}')).toHaveLength(1);
      expect(() => parseRolesImportJson('{"roles":"nope"}')).toThrow();
      expect(() => parseRolesImportJson('{"name":"A"}')).toThrow();
      expect(() => parseRolesImportJson('not json')).toThrow();
      expect(() => parseRolesImportJson('   ')).toThrow();
    });

    it('serializes own roles only and round-trips through the parser', () => {
      const json = serializeRolesExport([builtinRole(), customRole()]);
      const parsed = JSON.parse(json);
      expect(parsed.kind).toBe('kikobold-roles');
      expect(parsed.roles).toHaveLength(1);
      expect(parsed.roles[0].isBuiltin).toBeUndefined();
      expect(parsed.roles[0].builtinKey).toBeUndefined();
      expect(parseRolesImportJson(json)[0].sourceId).toBe('role_1_aaaaaaaa');
    });

    it('validates role objects structurally', () => {
      expect(validateRole(customRole())).toBe(true);
      expect(validateRole(builtinRole())).toBe(true);
      expect(validateRole({ ...customRole(), icon: 5 })).toBe(false);
      expect(validateRole({ ...customRole(), createdAt: 'yesterday' })).toBe(false);
      expect(validateRole({ ...customRole(), id: '' })).toBe(false);
      expect(validateRole(null)).toBe(false);
    });
  });

  describe('backup format 1.4', () => {
    it('exports own roles and keeps chats with roleId', async () => {
      const chats = [chatRow({ id: 'chat_9', roleId: 'role_1_aaaaaaaa' })];
      const blob = captureDownload(() => exportChats(chats, [], [], [], [builtinRole(), customRole()]));
      const data = JSON.parse(await blob.text()) as { version: string; roles: AssistantRole[]; chats: Chat[] };
      expect(data.version).toBe('1.4');
      expect(data.roles).toHaveLength(1);
      expect(data.chats[0].roleId).toBe('role_1_aaaaaaaa');
    });

    it('imports roles and normalizes the chat role reference', async () => {
      const file = jsonFile({
        version: '1.4',
        timestamp: Date.now(),
        chats: [
          chatRow({ id: 'chat_a', roleId: 'role_old' }),
          chatRow({ id: 'chat_b', roleId: '<script>' }),
          chatRow({ id: 'chat_c', roleId: 'builtin_editor' }),
        ],
        roles: [{ ...customRole({ id: 'role_old' }), isBuiltin: true }, customRole({ id: 'role_ok' })],
      });
      const result = await importChats(file);
      expect(result.roles.map((role) => role.id)).toEqual(['role_ok']);
      expect(result.chats.find((c) => c.id === 'chat_a')?.roleId).toBe('role_old');
      expect(result.chats.find((c) => c.id === 'chat_b')?.roleId).toBeNull();
      expect(result.chats.find((c) => c.id === 'chat_c')?.roleId).toBe('builtin_editor');
    });
  });

  describe('normalizeChatRoleId', () => {
    it('keeps well formed ids and drops everything else', () => {
      expect(normalizeChatRoleId(' role_1 ')).toBe('role_1');
      expect(normalizeChatRoleId('builtin_editor')).toBe('builtin_editor');
      expect(normalizeChatRoleId('')).toBeUndefined();
      expect(normalizeChatRoleId(5)).toBeUndefined();
      expect(normalizeChatRoleId(null)).toBeUndefined();
      expect(normalizeChatRoleId('x'.repeat(65))).toBeUndefined();
      expect(normalizeChatRoleId('<script>')).toBeUndefined();
      expect(normalizeChatRoleId('role 1')).toBeUndefined();
    });
  });
});

// ---------------------------------------------------------------------------
// Helpers: browser APIs used by export/import that jsdom lacks
// ---------------------------------------------------------------------------
const jsonFile = (data: unknown): File => new File([JSON.stringify(data)], 'backup.json', { type: 'application/json' });

const captureDownload = (run: () => void): Blob => {
  const created: Blob[] = [];
  const createObjectURL = vi.fn((blob: Blob) => {
    created.push(blob);
    return 'blob:mock';
  });
  const click = vi.fn();
  Object.assign(window, { URL: { ...window.URL, createObjectURL, revokeObjectURL: vi.fn() } });
  const originalCreateElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const el = originalCreateElement(tag);
    if (tag.toLowerCase() === 'a') {
      el.click = click;
    }
    return el;
  });
  run();
  expect(click).toHaveBeenCalled();
  return created[0];
};
