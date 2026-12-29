// Message types

/** Generation statistics of an assistant message (absent on older messages) */
export interface MessageStats {
  /** Number of generated tokens (stream chunks or usage report) */
  tokens: number;
  /** Tokens per second over the whole generation */
  tokensPerSecond: number;
  /** Wall-clock duration of the generation in milliseconds */
  durationMs: number;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  /** How the answer was generated (assistant messages since v4.3.44) */
  stats?: MessageStats;
  /** Pinned assistant answer - quick access at the top of the chat
   *  (since v4.3.49). Absent on older messages, exactly like stats. */
  pinned?: boolean;
}

export interface Chat {
  id: string;
  title: string;
  messages: Message[];
  profileId: string;
  createdAt: number;
  updatedAt: number;
  /** Optional folder the chat is sorted into (see ChatFolder) */
  folderId?: string | null;
  /** Optional assistant role of this chat (v4.3.55, see AssistantRole):
   *  its system prompt is prepended to every request. Absent/null = no
   *  role. Plain extra field: survives the storage round-trip like
   *  `folderId`/`stats`, no schema bump needed. */
  roleId?: string | null;
}

/**
 * Chat without its messages, plus the message count. The sidebar and the
 * data page only need this - loading every message of every chat into
 * memory just to render the chat list is wasteful with long histories.
 */
export type ChatMetadata = Omit<Chat, 'messages'> & { messageCount: number };

// Chat folder types
export interface ChatFolder {
  id: string;
  name: string;
  createdAt: number;
}

// Memory types
export interface MemoryEntry {
  id: string;
  content: string;
  /** Optional predefined field key (e.g. 'name', 'work') - entries with a
   *  field are rendered as "Label: value" in the injected memory block */
  field?: string;
  /** Injection scope (v4.3.52, ideas 85a/88): 'always' injects the entry on
   *  every request like before (default); 'keyword' injects it only when
   *  one of `keywords` matches the outgoing prompt. */
  mode?: 'always' | 'keyword';
  /** Keywords for mode 'keyword' - case-insensitive substring match against
   *  the request. Plain extra field: survives the storage round-trip like
   *  `stats`/`pinned`, no schema bump needed. */
  keywords?: string[];
  createdAt: number;
  updatedAt: number;
}

// Profile types
export interface Profile {
  id: string;
  name: string;
  systemPrompt: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  createdAt: number;
  updatedAt: number;
}

// Assistant roles (v4.3.55)
export interface AssistantRole {
  id: string;
  name: string;
  description: string;
  /** Prepended to the system prompt of every request in a chat using the role */
  systemPrompt: string;
  /** Emoji shown as the role's icon (plain text, never an URL) */
  icon: string;
  /** Predefined roles are defined in code (not stored) and cannot be
   *  deleted or edited - only copied. */
  isBuiltin: boolean;
  /** Stable key of a predefined role (name/description/prompt come from i18n) */
  builtinKey?: string;
  createdAt: number;
  updatedAt: number;
}

// Model types
export interface Model {
  id: string;
  name: string;
  description: string;
  modelSize: string; // e.g., "2.7B", "7B"
  fileSizeMB?: number; // file size in MB for display
  downloadUrl: string;
  quantized: boolean;
  recommended: boolean;
  contextLength: number;
  isLocal?: boolean; // true if model is pre-downloaded locally
  localPath?: string; // path to local model file (e.g., "/models/tinyllama.gguf")
  provider?: string; // e.g., "mlc-ai", "huggingface"
}

// Model configuration for inference engine
export interface ModelConfig {
  id: string;
  name: string;
  modelPath: string;
  type: 'chat' | 'base';
  description: string;
  modelSize: string;
  fileSizeMB?: number;
  quantized: boolean;
  recommended: boolean;
  contextLength: number;
  provider?: string; // e.g., "mlc-ai", "huggingface"
}

export interface LocalModel {
  id: string;
  name: string;
  path: string;
  size: number;
  downloadedAt: number;
}

// Re-export hook types
export type {
  UseModelsReturn,
  UseChatReturn,
  UseProfilesReturn,
} from './hooks';
