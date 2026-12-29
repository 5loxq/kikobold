import { type FC, type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { MODELS } from '../../services/models/model-registry';
import * as ChatStorage from '../../services/storage/ChatStorage';
import { Chat, ChatMetadata } from '../../types';

// Views the palette can jump to - a subset of the tab union in MainLayout.
export type PaletteView =
  | 'chat'
  | 'profiles'
  | 'roles'
  | 'models'
  | 'memory'
  | 'library'
  | 'data'
  | 'settings'
  | 'images'
  | 'help'
  | 'changelog'
  | 'roadmap'
  | 'wiki';

/** One row in the palette: a label plus the action that runs on Enter/click. */
interface PaletteItem {
  id: string;
  label: string;
  /** Optional second line under the label (global search snippet) */
  snippet?: string;
  /** Optional suffix on the label row (model download size) */
  meta?: string;
  run: () => void;
}

interface CommandPaletteProps {
  /** All chats, newest first - metadata only, same list as the sidebar */
  chats: ChatMetadata[];
  onClose: () => void;
  /** Start a fresh chat */
  onNewChat: () => void;
  /** Open a chat; `query` is set when a global content hit should pre-open
   *  the in-chat search with the same term (match highlighted in context). */
  onOpenChat: (chatId: string, query: string | null) => void;
  /** Load/switch a model - runs the same confirmations as the chat header */
  onSelectModel: (modelId: string) => void;
  /** Jump to a view/tab */
  onNavigate: (view: PaletteView) => void;
  /** Marks downloaded models (same markers as the chat header select) */
  isModelDownloaded?: (modelId: string) => boolean;
}

/** Upper bounds per section so the list stays scannable and cheap. */
const MAX_RECENT_CHATS = 6;
const MAX_CHAT_ROWS = 10;
const MAX_GLOBAL_HITS = 15;

/** Result row of the global content search (feature 84). */
interface GlobalHit {
  chat: ChatMetadata;
  snippet: string;
}

/**
 * Case-insensitive fuzzy match: each character of the query has to appear in
 * the text in order (subsequence match). Short gaps are forgiven
 * ("est" -> "Einstellungen"), which is exactly what a command palette needs.
 */
const fuzzyMatch = (query: string, text: string): boolean => {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return true;
  }
  const haystack = text.toLowerCase();
  let matched = 0;
  for (let i = 0; i < haystack.length && matched < needle.length; i++) {
    if (haystack[i] === needle[matched]) {
      matched++;
    }
  }
  return matched === needle.length;
};

/**
 * Text window around the FIRST message containing the query, so the user can
 * tell which of the chat's many messages matched before jumping there.
 */
const buildSnippet = (messages: Chat['messages'], query: string): string | null => {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return null;
  }
  for (const message of messages) {
    const index = message.content.toLowerCase().indexOf(needle);
    if (index === -1) {
      continue;
    }
    const start = Math.max(0, index - 30);
    const end = Math.min(message.content.length, index + needle.length + 60);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < message.content.length ? '…' : '';
    return `${prefix}${message.content.slice(start, end)}${suffix}`.replace(/\s+/g, ' ');
  }
  return null;
};

/**
 * Command palette (v4.3.50): one input for everything - actions, views,
 * chats and models, filtered as you type (fuzzy). From two characters on,
 * the query ALSO runs the global search over the content of all chats
 * (feature 84); content hits show a snippet and open the chat with its
 * in-chat search pre-filled.
 *
 * Structure follows the established dialog pattern (ShortcutsDialog /
 * WhatsNewDialog): fixed overlay, role="dialog" + aria-modal, focus trap
 * via useFocusTrap (Tab stays inside, Esc closes, focus is returned).
 */
export const CommandPalette: FC<CommandPaletteProps> = ({
  chats,
  onClose,
  onNewChat,
  onOpenChat,
  onSelectModel,
  onNavigate,
  isModelDownloaded,
}) => {
  const { t } = useTranslation();
  const trapRef = useFocusTrap(true, onClose);
  const [query, setQuery] = useState('');
  // -1 = nothing highlighted (empty query must not make Enter create a chat)
  const [activeIndex, setActiveIndex] = useState(-1);
  const [globalHits, setGlobalHits] = useState<GlobalHit[]>([]);
  const listRef = useRef<HTMLDivElement>(null);

  const trimmedQuery = query.trim();

  // Global content search (feature 84): the `chats` prop is metadata only,
  // so the full records are read from IndexedDB ON DEMAND (getAllChats) once
  // the query settles (200 ms debounce). For the expected < 1000 chats a
  // plain includes-scan over title and message content is fast enough -
  // explicit planning decision. A late response for an outdated query is
  // dropped via the `cancelled` flag.
  useEffect(() => {
    if (trimmedQuery.length < 2) {
      setGlobalHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      ChatStorage.getAllChats()
        .then((allChats) => {
          if (cancelled) {
            return;
          }
          const ordered = [...allChats].sort((a, b) => b.updatedAt - a.updatedAt);
          const hits: GlobalHit[] = [];
          for (const chat of ordered) {
            if (hits.length >= MAX_GLOBAL_HITS) {
              break;
            }
            const snippet = buildSnippet(chat.messages, trimmedQuery);
            if (snippet !== null) {
              const { messages, ...metadata } = chat;
              hits.push({ chat: { ...metadata, messageCount: messages.length }, snippet });
            }
          }
          setGlobalHits(hits);
        })
        .catch(() => {
          if (!cancelled) {
            setGlobalHits([]);
          }
        });
    }, 200);
    return (): void => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedQuery]);

  // --- The catalog, fuzzy-filtered by the current query (feature 105) ---
  const newChatLabel = t('palette.newChat');
  const actionItems: PaletteItem[] = fuzzyMatch(trimmedQuery, newChatLabel)
    ? [{ id: 'new-chat', label: newChatLabel, run: onNewChat }]
    : [];

  const viewItems: PaletteItem[] = ([
    ['chat', t('sidebar.chat')],
    ['profiles', t('sidebar.profiles')],
    ['roles', t('sidebar.roles')],
    ['models', t('sidebar.models')],
    ['memory', t('sidebar.memory')],
    ['library', t('sidebar.library')],
    ['data', t('sidebar.data')],
    ['settings', t('sidebar.settings')],
    ['images', t('sidebar.images')],
    ['help', t('sidebar.help')],
    ['changelog', t('sidebar.changelog')],
    ['roadmap', t('sidebar.roadmap')],
    ['wiki', t('sidebar.wiki')],
  ] as Array<[PaletteView, string]>)
    .filter(([, label]) => fuzzyMatch(trimmedQuery, label))
    .map(([view, label]) => ({
      id: `view-${view}`,
      label,
      run: (): void => onNavigate(view),
    }));

  const matchedChats = chats.filter((chat) => fuzzyMatch(trimmedQuery, chat.title));
  const chatItems: PaletteItem[] = matchedChats
    .slice(0, trimmedQuery.length === 0 ? MAX_RECENT_CHATS : MAX_CHAT_ROWS)
    .map((chat) => ({
      id: `chat-${chat.id}`,
      label: chat.title,
      run: (): void => onOpenChat(chat.id, null),
    }));

  // Content hits from the global search - de-duplicated against chats that
  // are ALREADY listed by title (one row per chat keeps the list clean).
  const titleMatchedIds = new Set(matchedChats.map((chat) => chat.id));
  const hitItems: PaletteItem[] = globalHits
    .filter((hit) => !titleMatchedIds.has(hit.chat.id))
    .map((hit) => ({
      id: `hit-${hit.chat.id}`,
      label: hit.chat.title,
      snippet: hit.snippet,
      run: (): void => onOpenChat(hit.chat.id, trimmedQuery),
    }));

  const modelItems: PaletteItem[] = MODELS.filter((model) =>
    fuzzyMatch(trimmedQuery, model.name)
  ).map((model) => ({
    id: `model-${model.id}`,
    label: `${isModelDownloaded?.(model.id) ? '✅' : '📥'} ${model.name}`,
    meta: `${Math.round(model.fileSizeMB ?? 0)} MB`,
    run: (): void => onSelectModel(model.id),
  }));

  // Sections in display order; empty sections are not rendered. The chat
  // section merges title matches and content hits under one header.
  const sections: Array<{ key: string; title: string | null; items: PaletteItem[] }> = [
    { key: 'actions', title: actionItems.length > 0 ? t('palette.sectionActions') : null, items: actionItems },
    { key: 'views', title: viewItems.length > 0 ? t('palette.sectionViews') : null, items: viewItems },
    {
      key: 'chats',
      title: chatItems.length + hitItems.length > 0 ? t('palette.sectionChats') : null,
      items: [...chatItems, ...hitItems],
    },
    { key: 'models', title: modelItems.length > 0 ? t('palette.sectionModels') : null, items: modelItems },
  ];

  const items: PaletteItem[] = sections.flatMap((section) => section.items);
  // The list shrinks while typing (filters) or when chats change - clamp the
  // selection so it can never point past the last row.
  const activeClamped = activeIndex < 0 || items.length === 0
    ? -1
    : Math.min(activeIndex, items.length - 1);

  const handleInputChange = (value: string): void => {
    setQuery(value);
    // First row is pre-selected once the user types (find-then-Enter flow);
    // the empty palette stays unselected (Enter must not do anything).
    setActiveIndex(value.trim().length > 0 ? 0 : -1);
  };

  const handleInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (items.length === 0) {
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = activeClamped >= 0 ? items[activeClamped] : undefined;
      item?.run();
    }
  };

  // Keyboard selection scrolls into the visible area of the list.
  useEffect(() => {
    if (activeClamped < 0) {
      return;
    }
    listRef.current
      ?.querySelector(`[data-item-index="${activeClamped}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeClamped]);

  return (
    <div
      ref={trapRef}
      className="fixed inset-0 z-[60] bg-zinc-950/70 backdrop-blur-sm flex items-start justify-center px-4 pt-[10vh]"
      role="dialog"
      aria-modal="true"
      aria-label={t('palette.title')}
    >
      <div className="bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl w-full max-w-xl border border-zinc-200 dark:border-zinc-800 flex flex-col overflow-hidden max-h-[70vh]">
        <input
          type="text"
          value={query}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleInputKeyDown}
          placeholder={t('palette.placeholder')}
          aria-label={t('palette.title')}
          className="w-full px-4 py-3.5 text-base bg-transparent border-b border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none"
        />
        <div ref={listRef} className="flex-1 overflow-y-auto overscroll-contain p-2">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-sm text-zinc-500 dark:text-zinc-400 text-center">
              {t('palette.noResults')}
            </p>
          ) : (
            sections.map((section) => (
              <div key={section.key}>
                {section.title !== null && (
                  <p className="px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                    {section.title}
                  </p>
                )}
                {section.items.map((item) => {
                  const index = items.indexOf(item);
                  const active = index === activeClamped;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-item-index={index}
                      onClick={item.run}
                      onMouseEnter={() => setActiveIndex(index)}
                      aria-current={active ? 'true' : undefined}
                      className={`w-full text-left px-3 py-2.5 rounded-xl flex flex-col gap-0.5 transition-colors ${
                        active
                          ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-100'
                          : 'text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800/60'
                      }`}
                    >
                      <span className="flex items-baseline gap-2 min-w-0">
                        <span className="text-sm font-medium truncate">{item.label}</span>
                        {item.meta !== undefined && (
                          <span className="text-xs text-zinc-500 dark:text-zinc-400 flex-shrink-0">
                            {item.meta}
                          </span>
                        )}
                      </span>
                      {item.snippet !== undefined && (
                        <span className="text-xs text-zinc-500 dark:text-zinc-400 line-clamp-2">
                          {item.snippet}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
        <div className="px-4 py-2.5 border-t border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400 flex items-center justify-between gap-2">
          <span>{t('palette.hint')}</span>
          {activeClamped >= 0 && (
            <span className="tabular-nums flex-shrink-0">{activeClamped + 1} / {items.length}</span>
          )}
        </div>
      </div>
    </div>
  );
};
