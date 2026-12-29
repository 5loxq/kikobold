import { Chat, ChatMetadata, Message } from '../../types';
import { error as logError, warn } from '../logging';
import { sanitizeInputLight } from '../security';
import { isValidRoleId } from './AssistantRoleStorage';

const DB_NAME = 'LocalLLMDB';
const STORE_NAME = 'chats';
// Schema version. MUST be raised whenever the object stores or indexes
// change. Migrations run in onupgradeneeded below, ordered by oldVersion:
// existing data survives because IndexedDB keeps stores that the migration
// does not touch. Pattern for future schema changes:
//   if (event.oldVersion < 2) { /* v1 -> v2: e.g. new index */ }
//   if (event.oldVersion < 3) { /* v2 -> v3: ... */ }
const DB_VERSION = 1;

let db: IDBDatabase | null = null;
// Resolved once the database connection is established. All storage helpers
// await this so callers can never race ahead of the async initialization
// (previously e.g. the initial chat creation failed with "Database not
// initialized" when it ran before initChatDB had completed).
let dbReadyPromise: Promise<void> | null = null;

// Validate chat object
function validateChat(chat: unknown): chat is Chat {
  return (
    typeof chat === 'object' &&
    chat !== null &&
    typeof (chat as Chat).id === 'string' && 
    typeof (chat as Chat).title === 'string' &&
    Array.isArray((chat as Chat).messages) &&
    typeof (chat as Chat).profileId === 'string' &&
    typeof (chat as Chat).createdAt === 'number' &&
    typeof (chat as Chat).updatedAt === 'number'
  );
}

// Validate message object
function validateMessage(message: unknown): message is Message {
  return (
    typeof message === 'object' &&
    message !== null &&
    typeof (message as Message).id === 'string' && 
    ((message as Message).role === 'user' || (message as Message).role === 'assistant') &&
    typeof (message as Message).content === 'string' &&
    typeof (message as Message).timestamp === 'number'
  );
}

export const initChatDB = (): Promise<void> => {
  dbReadyPromise ??= openChatDB().catch((err: unknown) => {
    // Do not cache the rejection: a transient failure (e.g. a concurrent
    // version change or a blocked private-mode access) would otherwise
    // block every later operation until the page is reloaded.
    dbReadyPromise = null;
    throw err;
  });
  return dbReadyPromise;
};

const openChatDB = (): Promise<void> => {
  return new Promise((resolve, reject) => {
    try {
      if (!window.indexedDB) {
        throw new Error('IndexedDB is not supported in this browser');
      }

      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = (): void => {
        logError('IndexedDB error:', request.error);
        reject(request.error ?? new Error('Failed to open database'));
      };

      request.onsuccess = (): void => {
        db = request.result;
        resolve();
      };

      request.onupgradeneeded = (event): void => {
        try {
          const database = (event.target as IDBOpenDBRequest).result;
          const oldVersion = event.oldVersion;
          // v0 -> v1: initial schema (fresh database)
          if (oldVersion < 1 && !database.objectStoreNames.contains(STORE_NAME)) {
            const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' });
            store.createIndex('createdAt', 'createdAt', { unique: false });
            store.createIndex('profileId', 'profileId', { unique: false });
          }
          // Future migrations go here, guarded by `oldVersion < N` so
          // existing users walk through every step exactly once.
        } catch (error) {
          logError('Database upgrade error:', error);
          reject(error);
        }
      };
    } catch (error) {
      logError('Database initialization error:', error);
      reject(error);
    }
  });
};

export const saveChat = async (chat: Chat): Promise<void> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  // Validate chat object
  if (!validateChat(chat)) {
    throw new Error('Invalid chat object');
  }

  // Validate all messages and sanitize content
  const sanitizedMessages = chat.messages.map(message => {
    if (!validateMessage(message)) {
      throw new Error('Invalid message in chat');
    }
    // Message content is data: it is rendered as escaped text by React (the
    // markdown renderer never injects raw HTML). The full sanitizeInput()
    // would mangle everyday text and code answers (it strips "data:",
    // "on x =", "javascript:" etc. from normal words), so only HTML tags are
    // stripped here - same policy as the memory and the library.
    return {
      ...message,
      content: sanitizeInputLight(message.content),
    };
  });

  const sanitizedChat = {
    ...chat,
    messages: sanitizedMessages,
  };

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.put(sanitizedChat);

      request.onerror = (): void => {
        logError('Failed to save chat:', request.error);
        reject(request.error ?? new Error('Failed to save chat'));
      };

      request.onsuccess = (): void => resolve();
    } catch (error) {
      logError('Error saving chat:', error);
      reject(error);
    }
  });
};

export const getChat = async (id: string): Promise<Chat | null> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('Invalid chat ID');
  }

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(id);

      request.onerror = (): void => {
        logError('Failed to get chat:', request.error);
        reject(request.error ?? new Error('Failed to get chat'));
      };

      request.onsuccess = (): void => {
        const result = request.result;
        if (result && !validateChat(result)) {
          warn('Retrieved invalid chat from database');
          resolve(null);
        } else {
          resolve(result ?? null);
        }
      };
    } catch (error) {
      logError('Error getting chat:', error);
      reject(error);
    }
  });
};

export const getAllChats = async (): Promise<Chat[]> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.getAll();

      request.onerror = (): void => {
        logError('Failed to get all chats:', request.error);
        reject(request.error ?? new Error('Failed to get all chats'));
      };

      request.onsuccess = (): void => {
        const chats = request.result;
        // Filter out invalid chats
        const validChats = Array.isArray(chats) 
          ? chats.filter(chat => validateChat(chat))
          : [];
        resolve(validChats);
      };
    } catch (error) {
      logError('Error getting all chats:', error);
      reject(error);
    }
  });
};

/**
 * All chats WITHOUT their messages, for list views (sidebar, data page).
 * getAllChats() materializes every message of every chat in JS memory -
 * with long histories that dominates the app's memory and startup time,
 * while the lists only read title/folder/date/count. The cursor walks the
 * store once and projects exactly those fields.
 */
export const getChatMetadatas = async (): Promise<ChatMetadata[]> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readonly');
      const request = transaction.objectStore(STORE_NAME).openCursor();
      const result: ChatMetadata[] = [];

      request.onerror = (): void => {
        logError('Failed to get chat metadata:', request.error);
        reject(request.error ?? new Error('Failed to get chat metadata'));
      };

      request.onsuccess = (): void => {
        const cursor = request.result;
        if (cursor) {
          const value = cursor.value;
          if (validateChat(value)) {
            const { messages, ...meta } = value as Chat;
            result.push({ ...meta, messageCount: messages.length });
          }
          cursor.continue();
        } else {
          result.sort((a, b) => b.updatedAt - a.updatedAt);
          resolve(result);
        }
      };
    } catch (error) {
      logError('Error getting chat metadata:', error);
      reject(error);
    }
  });
};

/**
 * Drop a role reference from every chat that uses it (v4.3.55, called
 * when an own role is deleted). One read-write cursor pass over the
 * store; chats without the reference are not rewritten.
 */
export const removeRoleFromAllChats = async (roleId: string): Promise<number> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  if (typeof roleId !== 'string' || !isValidRoleId(roleId)) {
    throw new Error('Invalid role ID');
  }

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const request = transaction.objectStore(STORE_NAME).openCursor();
      let changed = 0;

      request.onerror = (): void => {
        logError('Failed to remove role from chats:', request.error);
        reject(request.error ?? new Error('Failed to remove role from chats'));
      };

      request.onsuccess = (): void => {
        const cursor = request.result;
        if (cursor) {
          const chat = cursor.value;
          if (validateChat(chat) && chat.roleId === roleId) {
            chat.roleId = null;
            changed += 1;
            cursor.update(chat);
          }
          cursor.continue();
        } else {
          resolve(changed);
        }
      };
    } catch (error) {
      logError('Error removing role from chats:', error);
      reject(error);
    }
  });
};

export const deleteChat = async (id: string): Promise<void> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('Invalid chat ID');
  }

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.delete(id);

      request.onerror = (): void => {
        logError('Failed to delete chat:', request.error);
        reject(request.error ?? new Error('Failed to delete chat'));
      };

      request.onsuccess = (): void => resolve();
    } catch (error) {
      logError('Error deleting chat:', error);
      reject(error);
    }
  });
};

/** Delete ALL chats (used by the "delete everything" action in the data page) */
export const clearAllChats = async (): Promise<void> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const request = transaction.objectStore(STORE_NAME).clear();

      request.onerror = (): void => {
        logError('Failed to clear chats:', request.error);
        reject(request.error ?? new Error('Failed to clear chats'));
      };

      request.onsuccess = (): void => resolve();
    } catch (error) {
      logError('Error clearing chats:', error);
      reject(error);
    }
  });
};

export const updateChatMessages = async (chatId: string, messages: Message[]): Promise<void> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  if (typeof chatId !== 'string' || chatId.trim().length === 0) {
    throw new Error('Invalid chat ID');
  }

  if (!Array.isArray(messages)) {
    throw new Error('Invalid messages array');
  }

  // Validate and sanitize messages once (see saveChat for the sanitizer choice)
  const sanitizedMessages = messages.map(message => {
    if (!validateMessage(message)) {
      throw new Error('Invalid message in array');
    }
    return {
      ...message,
      content: sanitizeInputLight(message.content),
    };
  });

  // Read-modify-write inside ONE transaction: with separate get/put
  // transactions, two concurrent writers (second browser tab, rapid
  // follow-up call) could interleave and the last writer would silently
  // drop the other one's messages.
  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const getRequest = store.get(chatId);

      getRequest.onerror = (): void => {
        logError('Failed to get chat for update:', getRequest.error);
        reject(getRequest.error ?? new Error('Failed to update chat messages'));
      };

      getRequest.onsuccess = (): void => {
        const chat = getRequest.result;
        if (!chat || !validateChat(chat)) {
          reject(new Error('Chat not found'));
          return;
        }
        chat.messages = sanitizedMessages;
        chat.updatedAt = Date.now();

        const putRequest = store.put(chat);
        putRequest.onerror = (): void => {
          logError('Failed to update chat messages:', putRequest.error);
          reject(putRequest.error ?? new Error('Failed to update chat messages'));
        };
        putRequest.onsuccess = (): void => resolve();
      };
    } catch (error) {
      logError('Error updating chat messages:', error);
      reject(error);
    }
  });
};

/**
 * Append messages to a chat atomically and return the updated chat.
 * Unlike updateChatMessages (which overwrites the array with the caller's
 * copy, built from a possibly stale snapshot), the append happens as
 * read-modify-write inside ONE transaction: two overlapping calls (rapid
 * double-send, user message + streamed response) can never lose each
 * other's messages, because each transaction sees the other's put.
 */
export const appendMessages = async (chatId: string, newMessages: Message[]): Promise<Chat> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  if (typeof chatId !== 'string' || chatId.trim().length === 0) {
    throw new Error('Invalid chat ID');
  }
  if (!Array.isArray(newMessages) || newMessages.length === 0) {
    throw new Error('Invalid messages array');
  }

  const sanitizedMessages = newMessages.map(message => {
    if (!validateMessage(message)) {
      throw new Error('Invalid message in array');
    }
    return {
      ...message,
      content: sanitizeInputLight(message.content),
    };
  });

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const getRequest = store.get(chatId);

      getRequest.onerror = (): void => {
        logError('Failed to get chat for append:', getRequest.error);
        reject(getRequest.error ?? new Error('Failed to append messages'));
      };

      getRequest.onsuccess = (): void => {
        const chat = getRequest.result;
        if (!chat || !validateChat(chat)) {
          reject(new Error('Chat not found'));
          return;
        }
        chat.messages = [...chat.messages, ...sanitizedMessages];
        chat.updatedAt = Date.now();

        const putRequest = store.put(chat);
        putRequest.onerror = (): void => {
          logError('Failed to append messages:', putRequest.error);
          reject(putRequest.error ?? new Error('Failed to append messages'));
        };
        putRequest.onsuccess = (): void => resolve(chat as Chat);
      };
    } catch (error) {
      logError('Error appending messages:', error);
      reject(error);
    }
  });
};

/**
 * Set the pinned flag of ONE message (assistant quick access at the chat
 * start, v4.3.49). Read-modify-write inside ONE transaction, like
 * appendMessages/updateChatMetadata: a get/put pair across two transactions
 * could lose a message written in between. The pinned flag is a plain
 * message field - extra fields survive the IndexedDB round-trip (same as
 * `stats` since v4.3.44), so the object stores and indexes are unchanged
 * and no DB_VERSION bump / migration is needed.
 */
export const setMessagePinned = async (
  chatId: string,
  messageId: string,
  pinned: boolean
): Promise<Chat> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  if (typeof chatId !== 'string' || chatId.trim().length === 0) {
    throw new Error('Invalid chat ID');
  }
  if (typeof messageId !== 'string' || messageId.trim().length === 0) {
    throw new Error('Invalid message ID');
  }

  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const getRequest = store.get(chatId);

      getRequest.onerror = (): void => {
        logError('Failed to get chat for pin update:', getRequest.error);
        reject(getRequest.error ?? new Error('Failed to update message pin'));
      };

      getRequest.onsuccess = (): void => {
        const chat = getRequest.result;
        if (!chat || !validateChat(chat)) {
          reject(new Error('Chat not found'));
          return;
        }
        const message = chat.messages.find((m) => m.id === messageId);
        if (!message || !validateMessage(message)) {
          reject(new Error('Message not found'));
          return;
        }
        message.pinned = pinned;
        chat.updatedAt = Date.now();

        const putRequest = store.put(chat);
        putRequest.onerror = (): void => {
          logError('Failed to update message pin:', putRequest.error);
          reject(putRequest.error ?? new Error('Failed to update message pin'));
        };
        putRequest.onsuccess = (): void => resolve(chat as Chat);
      };
    } catch (error) {
      logError('Error updating message pin:', error);
      reject(error);
    }
  });
};

// Default title for new chats; also used to detect "not yet renamed" chats
export const DEFAULT_CHAT_TITLE = 'New Chat';

/**
 * Update mutable metadata (title, folderId, roleId) in ONE transaction.
 * Like updateChatMessages, the read-modify-write must not span two
 * transactions: a second writer between get and put would lose messages.
 */
export const updateChatMetadata = async (
  chatId: string,
  patch: { title?: string; folderId?: string | null; roleId?: string | null }
): Promise<void> => {
  await initChatDB();
  if (!db) {throw new Error('Database not initialized');}
  const database = db;

  if (typeof chatId !== 'string' || chatId.trim().length === 0) {
    throw new Error('Invalid chat ID');
  }
  if (patch.title?.trim().length === 0) {
    throw new Error('Title must be a non-empty string');
  }
  if (patch.roleId !== undefined && patch.roleId !== null && !isValidRoleId(patch.roleId)) {
    throw new Error('Invalid role ID');
  }


  return new Promise((resolve, reject) => {
    try {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const getRequest = store.get(chatId);

      getRequest.onerror = (): void => {
        logError('Failed to get chat for metadata update:', getRequest.error);
        reject(getRequest.error ?? new Error('Failed to update chat'));
      };

      getRequest.onsuccess = (): void => {
        const chat = getRequest.result;
        if (!chat || !validateChat(chat)) {
          reject(new Error('Chat not found'));
          return;
        }
        if (patch.title !== undefined) {
          chat.title = patch.title.trim();
        }
        if (patch.folderId !== undefined) {
          chat.folderId = patch.folderId;
        }
        // null removes the role from the chat (v4.3.55)
        if (patch.roleId !== undefined) {
          chat.roleId = patch.roleId;
        }
        chat.updatedAt = Date.now();

        const putRequest = store.put(chat);
        putRequest.onerror = (): void => {
          logError('Failed to update chat metadata:', putRequest.error);
          reject(putRequest.error ?? new Error('Failed to update chat'));
        };
        putRequest.onsuccess = (): void => resolve();
      };
    } catch (error) {
      logError('Error updating chat metadata:', error);
      reject(error);
    }
  });
};

export const createChat = (profileId: string, title: string = DEFAULT_CHAT_TITLE): Chat => {
  if (typeof profileId !== 'string' || profileId.trim().length === 0) {
    throw new Error('Invalid profile ID');
  }

  if (typeof title !== 'string' || title.trim().length === 0) {
    title = DEFAULT_CHAT_TITLE;
  }

  const now = Date.now();
  return {
    id: `chat_${now}_${Math.random().toString(36).slice(2, 11)}`,
    title: title.trim(),
    messages: [],
    profileId: profileId.trim(),
    createdAt: now,
    updatedAt: now,
  };
};
