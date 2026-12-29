import { FC, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sidebar } from './Sidebar';
import { ChatWindow } from '../Chat/ChatWindow';
import { hasSeenWelcome, markWelcomeSeen, WelcomeScreen } from './WelcomeScreen';
import { GuidedTour, hasSeenTour, resetTourSeen } from './GuidedTour';
import { ALL_WHATS_NEW_ENTRIES, WhatsNewDialog } from './WhatsNewDialog';
import { CommandPalette } from './CommandPalette';
import { acknowledgeWhatsNew, getLastSeenVersion, getWhatsNewSince, setLastSeenVersion, type WhatsNewEntry } from '../../services/whats-new';
const ProfileManager = lazy(() => import('../Profiles/ProfileManager').then(m => ({ default: m.ProfileManager })));
const HelpPage = lazy(() => import('../Help/HelpPage').then(m => ({ default: m.HelpPage })));
const ChangelogPage = lazy(() => import('../Help/ChangelogPage').then(m => ({ default: m.ChangelogPage })));
const RoadmapPage = lazy(() => import('../Help/RoadmapPage').then(m => ({ default: m.RoadmapPage })));
const WikiPage = lazy(() => import('../Help/WikiPage').then(m => ({ default: m.WikiPage })));
const ModelsPage = lazy(() => import('../Models/ModelsPage').then(m => ({ default: m.ModelsPage })));
const MemoryManager = lazy(() => import('../Memory/MemoryManager').then(m => ({ default: m.MemoryManager })));
const ContactPage = lazy(() => import('../Contact/ContactPage').then(m => ({ default: m.ContactPage })));
const PrivacyPage = lazy(() => import('../Privacy/PrivacyPage').then(m => ({ default: m.PrivacyPage })));
const FaqPage = lazy(() => import('../Faq/FaqPage').then(m => ({ default: m.FaqPage })));
const ImprintPage = lazy(() => import('../Imprint/ImprintPage').then(m => ({ default: m.ImprintPage })));
const SettingsPage = lazy(() => import('../Settings/SettingsPage').then(m => ({ default: m.SettingsPage })));
const LibraryManager = lazy(() => import('../Library/LibraryManager').then(m => ({ default: m.LibraryManager })));
const DataManager = lazy(() => import('../Data/DataManager').then(m => ({ default: m.DataManager })));
const ImageStudio = lazy(() => import('../Images/ImageStudio').then(m => ({ default: m.ImageStudio })));
import { BrowserWarning } from './BrowserWarning';
import { IOSWarning } from './IOSWarning';
import { InstallPrompt } from './InstallPrompt';
import { type AppSettings, loadSettings, saveSettings } from '../../services/settings';
import { applyAccessibilityClasses } from '../../services/accessibility';
import { useLibrary } from '../../hooks/useLibrary';
import { type LibraryFile, resolveLibraryReferences } from '../../services/storage/LibraryStorage';
import * as ChatExport from '../../services/storage/chat-export-import';
import { AssistantRole, Chat, ChatFolder, ChatMetadata, MemoryEntry } from '../../types';
import { version as appVersion } from '../../../package.json';
import { useChat } from '../../hooks/useChat';
import { useModels } from '../../hooks/useModels';
import { useProfiles } from '../../hooks/useProfiles';
import { useMemories } from '../../hooks/useMemories';
import { useEnhancedInference } from '../../hooks/useEnhancedInference';
import { useOfflineStatus } from '../../hooks/useOfflineStatus';
import { getModelConfig } from '../../services/models/model-registry';
import * as ChatStorage from '../../services/storage/ChatStorage';
import { DEFAULT_CHAT_TITLE } from '../../services/storage/ChatStorage';
import {
  clearFolders as clearChatFolders,
  createFolder as createChatFolder,
  deleteFolder as deleteChatFolder,
  getFolders,
  importFolders as importChatFolders,
  renameFolder as renameChatFolder,
} from '../../services/storage/FolderStorage';
import { buildMemoryPromptBlock } from '../../services/storage/MemoryStorage';
import { isDarkMode as checkDarkMode, setThemeMode } from '../../services/theme';
import { error as logError, warn } from '../../services/logging';
import { buildPromptWithDocuments, type DocumentAttachment, type ImageAttachment } from '../../services/attachments';
import { composeSystemPrompt, stripHiddenPartsText, trimHistoryToCharBudget } from '../../services/llm/text-processing';
import { useRoles } from '../../hooks/useRoles';
import { buildRolePromptBlock, downloadRolesExport, isBuiltinRoleId, parseRolesImportFile, type RoleInput } from '../../services/storage/AssistantRoleStorage';
import { RoleManager } from '../Roles/RoleManager';
import { downloadEta } from '../../utils/format';
import { isMobileLike } from '../../utils/device';
import { localStorageGet, localStorageSet } from '../../services/storage/local-storage';
import { ttsSpeak } from '../../services/tts';


type ActiveTab = 'chat' | 'profiles' | 'roles' | 'memory' | 'library' | 'models' | 'images' | 'data' | 'settings' | 'help' | 'changelog' | 'roadmap' | 'wiki' | 'faq' | 'contact' | 'privacy' | 'imprint';

export const MainLayout: FC = () => {
  const { t, i18n } = useTranslation();
  const [activeTab, setActiveTab] = useState<ActiveTab>('chat');
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  // Apply settings changes: persist them and update the theme
  const handleSettingsChange = (next: AppSettings): void => {
    setSettings(next);
    saveSettings(next);
    applyAccessibilityClasses(next);
    setThemeMode(next.theme);
  };
  const handleToggleTheme = (): void => {
    const next = !checkDarkMode();
    handleSettingsChange({ ...settings, theme: next ? 'dark' : 'light' });
  };
  const isOffline = useOfflineStatus();
  const { chat, chats, loadChats, loadChat, createNewChat, deleteChat, addMessage, renameChat, moveChatToFolder, toggleMessagePin, setChatRole } = useChat();
  // Chat folders (localStorage) - chats reference them via folderId
  const [folders, setFolders] = useState<ChatFolder[]>(() => getFolders());
  const handleCreateFolder = useCallback((name: string): ChatFolder => {
    const folder = createChatFolder(name);
    setFolders((prev) => [...prev, folder]);
    return folder;
  }, []);
  const handleRenameFolder = useCallback((id: string, name: string): void => {
    renameChatFolder(id, name);
    setFolders(getFolders());
  }, []);
  const handleDeleteFolder = useCallback((id: string): void => {
    // Chats in the folder become ungrouped (their folderId simply no
    // longer matches a known folder)
    deleteChatFolder(id);
    setFolders(getFolders());
  }, []);
  const handleMoveChat = useCallback((chatId: string, folderId: string | null): void => {
    void moveChatToFolder(chatId, folderId).catch(() => undefined);
  }, [moveChatToFolder]);
  // deleteChat logs and re-throws DB errors; swallow them here so a failed
  // delete does not surface as an unhandled promise rejection in the onClick handler.
  const handleDeleteChat = useCallback((chatId: string): void => {
    void deleteChat(chatId).catch(() => undefined);
  }, [deleteChat]);
  const { profiles, activeProfile, selectProfile, createProfile, updateProfile, deleteProfile, exportProfiles, importProfiles } = useProfiles();
  const { memories, addMemory, setMemoryField, updateMemory, deleteMemory, clearAllMemories, importMemories } = useMemories();
  const { libraryFiles, addLibraryFile, deleteLibraryFile, clearAllLibraryFiles, importLibraryFiles } = useLibrary();
  const {
    roles,
    customRoles,
    createRole,
    updateRole,
    deleteRole,
    duplicateRole,
    importRoles,
    clearAllRoles,
  } = useRoles();
  const { downloadedModels, activeModel, deleteModel: deleteDownloadedModel, selectModel, isModelDownloaded, getModelInfo } = useModels();
  const {
    loadModel,
    generateStream,
    streamText,
    cancel: stopGeneration,
    isGenerating,
    isLoading,
    activeEngine,
    webgpuAvailable,
    currentModelId,
    refreshStatus,
    error,
    supportsImageInput,
    progress: modelLoadProgress,
    progressStats: modelLoadStats,
    modelLoadPhase,
    loadElapsedSec,
    getLastGenerationStats,
  } = useEnhancedInference();
  // Phones/tablets: the load overlay shows an extra hint because mobile
  // browsers suspend the page when the screen locks or the tab is hidden.
  const isMobileView = useMemo(() => isMobileLike(), []);
  const [localError, setLocalError] = useState<string | null>(null);
  const [streamingMessage, setStreamingMessage] = useState<string | null>(null);
  // Welcome page (first visit) and guided tour (shown right after it)
  const [welcomeDone, setWelcomeDone] = useState<boolean>(hasSeenWelcome());
  const [tourDone, setTourDone] = useState<boolean>(hasSeenTour());
  const handleTourComplete = useCallback((): void => {
    setTourDone(true);
  }, []);
  // Model that is currently being downloaded/loaded (may differ from the
  // still-active model while a new one is being fetched)
  const [pendingModelId, setPendingModelId] = useState<string | null>(null);
  // "What's new" entries to show (auto on version change, or opened from help)
  const [whatsNewEntries, setWhatsNewEntries] = useState<WhatsNewEntry[]>([]);
  // Command palette (v4.3.50, features 84/105): opens with Ctrl/Cmd+K,
  // fuzzy-searches actions, views, chats and models, and is the entry to
  // the global search over all chat content.
  const [isPaletteOpen, setPaletteOpen] = useState(false);
  // Pre-fills the in-chat search when the palette jumps to a global search
  // hit - a fresh object per jump (`seq` distinguishes repeated queries).
  const [searchJump, setSearchJump] = useState<{ query: string; seq: number } | null>(null);
  const searchJumpSeqRef = useRef(0);
  // While a modal dialog is open (welcome, tour, what's new) the app content
  // becomes inert: focus, screen readers and clicks cannot reach the covered
  // elements anymore (WCAG 2.4.11 - focus not obscured). The <main> element
  // itself stays focusable - it is the skip link target and must remain so.
  const sidebarShellRef = useRef<HTMLDivElement>(null);
  const mainShellRef = useRef<HTMLDivElement>(null);
  const modalOpen = !welcomeDone || whatsNewEntries.length > 0 || (welcomeDone && !tourDone && chat !== null);
  useEffect(() => {
    if (sidebarShellRef.current) {
      sidebarShellRef.current.inert = modalOpen;
    }
    if (mainShellRef.current) {
      mainShellRef.current.inert = modalOpen;
    }
  }, [modalOpen]);
  // Thinking mode of the loaded model (Qwen 3: soft switch /no_think in the
  // prompt). Persisted so the choice survives a reload; default is on.
  const [thinkingEnabled, setThinkingEnabled] = useState<boolean>(() => {
    try {
      return localStorageGet('webgui_thinking_enabled_v1') !== '0';
    } catch {
      return true;
    }
  });
  const handleToggleThinking = useCallback((): void => {
    setThinkingEnabled((prev) => {
      const next = !prev;
      try {
        localStorageSet('webgui_thinking_enabled_v1', next ? '1' : '0');
      } catch {
        // Ignore storage errors - the toggle just resets on reload
      }
      return next;
    });
  }, []);
  // Only models with a thinking mode get the toggle
  const thinkingAvailable = getModelConfig(activeModel?.id ?? '')?.thinking === true;

  // Returning users get a summary of changes since their last visit.
  // First-time visitors get nothing here - they see the welcome page and
  // the guided tour instead. The current version is stored either way.
  useEffect(() => {
    const lastSeen = getLastSeenVersion();
    if (lastSeen) {
      const entries = getWhatsNewSince(lastSeen);
      if (entries.length > 0) {
        setWhatsNewEntries(entries);
      }
    } else if (hasSeenWelcome()) {
      // Returning visitor from before the version tracking existed (v2.4.0):
      // no stored version, but the welcome page was already seen. Treat them
      // as "last seen 2.3.0" so they catch up on everything they missed.
      const entries = getWhatsNewSince('2.3.0');
      if (entries.length > 0) {
        setWhatsNewEntries(entries);
      }
    }
    setLastSeenVersion(appVersion);
     
  }, []);

  const isModelLoaded = currentModelId === activeModel?.id;

  // Refresh inference status when active model changes
  useEffect(() => {
    refreshStatus();
  }, [activeModel?.id, refreshStatus]);

  // Dynamic tab title: shows what is happening - useful when the app runs
  // in several tabs next to each other.
  useEffect(() => {
    const base = 'KI Kobold';
    if (isGenerating) {
      document.title = `${t('tab.generating')} · ${base}`;
    } else if (isLoading) {
      document.title = `${t('tab.loading')} · ${base}`;
    } else if (activeModel) {
      document.title = `${activeModel.name} · ${base}`;
    } else {
      document.title = base;
    }
  }, [isGenerating, isLoading, activeModel, t]);

  // Keyboard shortcut: Escape cancels a running generation. Events that a
  // component already handled (e.g. closing the @-mention popup) are
  // prevented and ignored here.
  useEffect(() => {
    if (!isGenerating) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) {
        return;
      }
      stopGeneration();
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [isGenerating, stopGeneration]);

  // Keyboard: Escape closes the mobile sidebar overlay (the ✕ button stays
  // the visible path; this covers keyboard-only users).
  useEffect(() => {
    if (!showMobileSidebar) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        setShowMobileSidebar(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [showMobileSidebar]);

  // Apply the persisted theme from the app settings on startup
  useEffect(() => {
    setThemeMode(settings.theme);
    applyAccessibilityClasses(settings);
    // Run once on mount - settings are loaded synchronously above
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply the default profile from settings once profiles are loaded
  const defaultProfileAppliedRef = useRef(false);
  useEffect(() => {
    if (defaultProfileAppliedRef.current || profiles.length === 0) {
      return;
    }
    defaultProfileAppliedRef.current = true;
    const target = settings.defaultProfileId
      ? profiles.find((p) => p.id === settings.defaultProfileId)
      : null;
    if (target) {
      selectProfile(target);
    }
  }, [profiles, settings.defaultProfileId, selectProfile]);

  // Pre-select the default model from settings. Only applied when the model
  // is already downloaded - otherwise the auto-load effect would start a
  // download without the user confirming it.
  useEffect(() => {
    const modelId = settings.defaultModelId;
    if (!modelId || activeModel !== null || !isModelDownloaded(modelId)) {
      return;
    }
    selectModel(modelId);
  }, [settings.defaultModelId, activeModel, isModelDownloaded, selectModel]);

  // Automatically reload a previously downloaded model on revisit (served
  // from the browser cache). New models always require an explicit download
  // confirmation via handleModelSelect.
  const autoLoadedModelRef = useRef<string | null>(null);
  useEffect(() => {
    const modelId = activeModel?.id;
    if (!modelId || isLoading || currentModelId === modelId || autoLoadedModelRef.current === modelId) {
      return;
    }
    if (!isModelDownloaded(modelId)) {
      return;
    }
    autoLoadedModelRef.current = modelId;
    setPendingModelId(modelId);
    // .catch added: loadModel handles its errors internally today, but a
    // future throw would otherwise surface as an unhandled rejection here.
    loadModel(modelId)
      .catch(() => undefined)
      .finally(() => setPendingModelId(null));
  }, [activeModel?.id, isLoading, currentModelId, isModelDownloaded, loadModel]);

  // Start directly in a fresh chat on first visit (or when the last chat was
  // deleted) so the model selector is immediately visible and usable.
  useEffect(() => {
    if (!chat && chats.length === 0 && activeProfile) {
      createNewChat(activeProfile.id).catch((err) => {
        logError('Failed to create initial chat:', err);
      });
    }
  }, [chat, chats.length, activeProfile, createNewChat]);

  // Chat DB initialization and loading is now handled in useChat hook

  // useCallback: the Ctrl/Cmd+Shift+N effect (below) depends on it - a
  // plain function identity would change on every render and re-subscribe
  // the listener each time.
  const handleNewChat = useCallback(async (): Promise<void> => {
    try {
      if (!activeProfile) {
        throw new Error('No active profile selected');
      }

      // A stale send error belongs to the chat it happened in - do not
      // carry it across chats.
      setLocalError(null);
      await createNewChat(activeProfile.id);
      setActiveTab('chat');
    } catch (err) {
      logError('Failed to create new chat:', err);
      // Show error to user
      setLocalError(err instanceof Error ? err.message : 'Failed to create new chat');
    }
  }, [activeProfile, createNewChat]);

  // Keyboard shortcut (v4.3.49): Ctrl/Cmd+Shift+N starts a new chat from
  // anywhere in the app - complements Strg+K (search) and the ? overview.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void handleNewChat();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [handleNewChat]);

  // Keyboard shortcut (v4.3.50): Ctrl/Cmd+K opens the command palette from
  // anywhere in the app - the entry to actions, the model switch and the
  // global chat search. While an intro modal (welcome, guided tour, what's
  // new) is up, the palette stays closed: those come first.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !modalOpen) {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  const handleSelectChat = async (selectedChat: ChatMetadata): Promise<void> => {
    try {
      if (!selectedChat?.id) {
        throw new Error('Invalid chat selected');
      }

      // A stale send error belongs to the chat it happened in - do not
      // carry it across chats.
      setLocalError(null);
      await loadChat(selectedChat.id);
      setActiveTab('chat');
    } catch (err) {
      logError('Failed to select chat:', err);
      setLocalError(err instanceof Error ? err.message : 'Failed to select chat');
    }
  };

  // Palette (v4.3.50): open a chat picked in the command palette. Content
  // hits from the global search pass their query along - the in-chat search
  // of the opened chat starts pre-filled so the match is visible in context
  // (see the searchJump prop of ChatWindow).
  const handleOpenChatFromPalette = useCallback(async (chatId: string, query: string | null): Promise<void> => {
    try {
      setLocalError(null);
      if (chat?.id !== chatId) {
        await loadChat(chatId);
      }
      setActiveTab('chat');
      if (query) {
        searchJumpSeqRef.current += 1;
        setSearchJump({ query, seq: searchJumpSeqRef.current });
      }
    } catch (err) {
      logError('Failed to select chat:', err);
      setLocalError(err instanceof Error ? err.message : 'Failed to select chat');
    }
  }, [chat?.id, loadChat]);

  const handleSendMessageWithDocuments = async (message: string, attachments: DocumentAttachment[]): Promise<void> => {
    await handleSendMessage(message, attachments);
  };

  const handleSendMessageWithImages = async (message: string, images: ImageAttachment[]): Promise<void> => {
    await handleSendMessage(message, undefined, images);
  };

  const handleSendMessage = async (message: string, attachments?: DocumentAttachment[], images?: ImageAttachment[]): Promise<void> => {
    // Defense in depth: InputBox already blocks this, but a second send
    // while generating would abort the running stream.
    if (isGenerating) {
      return;
    }
    try {
      if (!chat) {
        throw new Error('No active chat');
      }

      if (!activeProfile) {
        throw new Error('No active profile selected');
      }

      if (!activeModel) {
        throw new Error('No model selected');
      }

      if (typeof message !== 'string' || message.trim().length === 0) {
        throw new Error('Message cannot be empty');
      }

      // Auto-rename chat on first message if still the default title
      if (chat.messages.length === 0 && chat.title === DEFAULT_CHAT_TITLE) {
        // Extract first meaningful words (remove common prefixes)
        const words = message.split(/\s+/).filter((word) => word.length > 0);
        const title = words.slice(0, 5).join(' ').substring(0, 50); // First 5 words, max 50 chars
        if (title) {
          await renameChat(chat.id, title);
        }
      }

      // Pin the chat this exchange belongs to: the user may switch or
      // create chats while the response streams in - the answer must land
      // in the chat the question was asked in, not in the active one.
      const chatId = chat.id;

      // Add user message
      await addMessage('user', message, chatId);

      // Generate response with language setting and correct system prompt
      // Note: WebLLM uses top_p and max_tokens (snake_case)
      const prompt = attachments && attachments.length > 0
        ? buildPromptWithDocuments(message, attachments)
        : message;
      // "@name" references to library files are resolved into the prompt
      const promptWithLibrary = resolveLibraryReferences(prompt, libraryFiles);
      // Memory entries are prepended to the system prompt so the model knows
      // the stored facts in every chat, not just the current conversation.
      // Predefined fields are rendered as "Label: value" lines.
      const memoryFieldLabels: Record<string, string> = {
        name: t('memory.fieldName'),
        work: t('memory.fieldWork'),
        hobbies: t('memory.fieldHobbies'),
        location: t('memory.fieldLocation'),
      };
      // Keyword-scoped memory entries (v4.3.52) match against the
      // outgoing request - the resolved prompt incl. library references.
      const memoryBlock = settings.memoryEnabled
        ? buildMemoryPromptBlock(memories, t('memory.systemPromptHeader'), memoryFieldLabels, promptWithLibrary)
        : null;
      // Assistant role of the chat (v4.3.55): its prompt leads, the
      // previous order (memory, profile) is kept intact behind it.
      const systemPrompt = composeSystemPrompt({
        rolePrompt: buildRolePromptBlock(chat?.roleId ? roles.find((role) => role.id === chat.roleId) : null),
        memoryBlock,
        profilePrompt: activeProfile.systemPrompt,
      });
      // Thinking models (Qwen 3) accept the soft switch "/no_think" in the
      // system prompt - the model then answers directly without its
      // visible reasoning, which is faster for simple questions.
      const effectiveSystemPrompt = thinkingAvailable && !thinkingEnabled
        ? [systemPrompt, '/no_think'].filter(Boolean).join('\n\n')
        : systemPrompt;
      // The prompt must fit the model's context window together with the
      // generated answer - drop the oldest history messages if needed.
      // Hidden reasoning blocks (imd/think tags) are stripped from the
      // history: they are display metadata, not conversation - fed back,
      // they make thinking models emit new broken thinking blocks.
      const history = trimHistoryToCharBudget(
        chat.messages.slice(-10).map((m) => ({
          role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
          content: stripHiddenPartsText(m.content),
        })),
        effectiveSystemPrompt,
        promptWithLibrary
      );
      setStreamingMessage('start');
      const result = await generateStream(promptWithLibrary, {
        temperature: activeProfile.temperature,
        top_p: activeProfile.topP,
        max_tokens: activeProfile.maxTokens,
        systemPrompt: effectiveSystemPrompt,
        history,
        images,
      });

      if (result && result.trim().length > 0) {
        // Statistics of the generation that just finished (tokens, speed,
        // duration) travel with the message so they survive reloads.
        const stats = getLastGenerationStats();
        await addMessage('assistant', result, chatId, stats ?? undefined);

        // Auto-speak the response (can be disabled in the settings)
        if (settings.autoSpeak) {
          speakResponse(result);
        }
      }
    } catch (err) {
      logError('Failed to send message:', err);
      setLocalError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setStreamingMessage(null);
    }
  };

  const speakResponse = (text: string): void => {
    ttsSpeak(text, i18n.language === 'de' ? 'de-DE' : 'en-US', settings.speechRate);
  };

  // Summarize the current chat with the loaded model (no extra download):
  // the conversation is rendered into the prompt, the answer lands as a
  // normal assistant message at the end of the chat.
  const handleSummarizeChat = async (): Promise<void> => {
    if (isGenerating || isLoading || !chat || chat.messages.length === 0 || !activeModel) {
      return;
    }
    try {
      setLocalError(null);
      const chatId = chat.id;
      // The transcript must fit the model's context together with the
      // answer - reuse the shared character budget (oldest messages drop
      // first). Hidden reasoning blocks are stripped: they are display
      // metadata, not conversation.
      const kept = trimHistoryToCharBudget(
        chat.messages.map((m) => ({
          role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
          content: stripHiddenPartsText(m.content),
        })),
        t('chat.summarySystemPrompt'),
      );
      if (kept.length === 0) {
        throw new Error('Chat has no usable messages');
      }
      const transcript = kept
        .map((m) => `${m.role === 'user' ? t('chat.summaryUser') : t('chat.summaryAssistant')}: ${m.content}`)
        .join('\n\n');
      setStreamingMessage('start');
      const result = await generateStream(t('chat.summaryPrompt', { transcript }), {
        temperature: 0.3,
        max_tokens: 512,
        systemPrompt: t('chat.summarySystemPrompt'),
      });
      if (result && result.trim().length > 0) {
        const stats = getLastGenerationStats();
        await addMessage('assistant', result, chatId, stats ?? undefined);
      }
    } catch (err) {
      logError('Failed to summarize chat:', err);
      setLocalError(err instanceof Error ? err.message : 'Failed to summarize chat');
    } finally {
      setStreamingMessage(null);
    }
  };

  // Crash recovery (v4.3.49): the chat ends with a user message whose
  // answer never arrived (app crash, reload or failed send - see the
  // banner in ChatWindow). Re-run the generation for exactly that
  // question WITHOUT adding the user message again (it is already
  // persisted). Mirrors handleSendMessage; attachments of the original
  // send are not persisted on the message and cannot be restored here.
  const handleRegenerate = async (): Promise<void> => {
    if (isGenerating) {
      return;
    }
    try {
      if (!chat) {
        throw new Error('No active chat');
      }

      if (!activeProfile) {
        throw new Error('No active profile selected');
      }

      if (!activeModel) {
        throw new Error('No model selected');
      }

      const messages = chat.messages;
      const last = messages[messages.length - 1];
      // Optional chain: covers the missing-message case and the role check
      // in one expression (undefined !== 'user' returns early as before).
      if (last?.role !== 'user') {
        // Nothing to regenerate (an answer has already arrived).
        return;
      }

      setLocalError(null);
      const chatId = chat.id;

      // Same prompt assembly as handleSendMessage: memory block, profile
      // system prompt, /no_think switch - and the history WITHOUT the last
      // user message (it becomes the new prompt itself).
      const memoryFieldLabels: Record<string, string> = {
        name: t('memory.fieldName'),
        work: t('memory.fieldWork'),
        hobbies: t('memory.fieldHobbies'),
        location: t('memory.fieldLocation'),
      };
      // Keyword-scoped memory entries (v4.3.52) match against the
      // question that is being re-run.
      const memoryBlock = settings.memoryEnabled
        ? buildMemoryPromptBlock(memories, t('memory.systemPromptHeader'), memoryFieldLabels, last.content)
        : null;
      const systemPrompt = composeSystemPrompt({
        rolePrompt: buildRolePromptBlock(chat?.roleId ? roles.find((role) => role.id === chat.roleId) : null),
        memoryBlock,
        profilePrompt: activeProfile.systemPrompt,
      });
      const effectiveSystemPrompt = thinkingAvailable && !thinkingEnabled
        ? [systemPrompt, '/no_think'].filter(Boolean).join('\n\n')
        : systemPrompt;
      const history = trimHistoryToCharBudget(
        messages.slice(0, -1).slice(-10).map((m) => ({
          role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
          content: stripHiddenPartsText(m.content),
        })),
        effectiveSystemPrompt,
        last.content
      );
      setStreamingMessage('start');
      const result = await generateStream(last.content, {
        temperature: activeProfile.temperature,
        top_p: activeProfile.topP,
        max_tokens: activeProfile.maxTokens,
        systemPrompt: effectiveSystemPrompt,
        history,
      });

      if (result && result.trim().length > 0) {
        const stats = getLastGenerationStats();
        await addMessage('assistant', result, chatId, stats ?? undefined);

        if (settings.autoSpeak) {
          speakResponse(result);
        }
      }
    } catch (err) {
      logError('Failed to regenerate message:', err);
      setLocalError(err instanceof Error ? err.message : 'Failed to regenerate message');
    } finally {
      setStreamingMessage(null);
    }
  };

  const handleModelSelect = async (modelId: string): Promise<void> => {
    try {
      // Clear previous errors
      setLocalError(null);

      // A model that has not been downloaded yet must be fetched from the
      // HuggingFace CDN first - ask the user before starting the download.
      if (!isModelDownloaded(modelId)) {
        const info = getModelInfo(modelId);
        const sizeMB = info?.fileSizeMB ? Math.round(info.fileSizeMB) : 0;

        // WebGPU (MLC) models are built for desktop GPUs. Chrome on Android
        // does expose WebGPU, so the automatic WASM fallback never kicks in
        // there - warn explicitly instead of letting the load die on the
        // phone's per-tab memory limit after a ~1 GB download.
        if (isMobileLike() && getModelConfig(modelId)?.engine === 'webllm') {
          const webgpuConfirmed = window.confirm(
            t('chat.downloadConfirmMobileWebgpu', { name: info?.name ?? modelId, size: sizeMB })
          );
          if (!webgpuConfirmed) {
            return;
          }
        }

        // Very large models are a poor fit for phones: the download eats
        // mobile data and WASM inference on a phone is painfully slow or
        // fails outright on the memory limit. Warn explicitly before the
        // regular download confirmation.
        const isLargeModel = (getModelConfig(modelId)?.fileSizeMB ?? 0) >= 2000;
        if (isMobileLike() && isLargeModel) {
          const mobileConfirmed = window.confirm(
            t('chat.downloadConfirmMobileBigModel', { name: info?.name ?? modelId, size: sizeMB })
          );
          if (!mobileConfirmed) {
            return;
          }
        }

        const confirmed = window.confirm(
          t('chat.downloadConfirm', { name: info?.name ?? modelId, size: sizeMB })
        );
        if (!confirmed) {
          return;
        }
      }

      // Load the model via unified inference engine (real download with progress)
      setPendingModelId(modelId);
      const success = await loadModel(modelId);
      setPendingModelId(null);

      if (success) {
        // Select and register the model (will save to storage if not already saved)
        selectModel(modelId);
      }
    } catch (err) {
      setPendingModelId(null);
      logError('Model selection failed:', err);
      setLocalError(err instanceof Error ? err.message : 'Model selection failed');
    }
  };

  const handleImportChats = async (importedChats: Chat[], importedMemories: MemoryEntry[], importedLibrary: LibraryFile[], importedFolders?: ChatFolder[], importedRoles?: AssistantRole[]): Promise<void> => {
    // Own roles first (v4.3.55): they are re-created with fresh ids, and
    // the id map re-links the imported chats to them. Predefined role ids
    // are stable and stay as they are.
    let roleIdMap = new Map<string, string>();
    if (importedRoles && importedRoles.length > 0) {
      const result = await importRoles(importedRoles);
      roleIdMap = result.idMap;
    }
    // Import each chat into the database. Imported chats keep their original
    // IDs - a plain put() would silently OVERWRITE a local chat with the
    // same ID (and duplicate IDs inside the file would overwrite each
    // other), so colliding IDs are remapped to fresh ones first.
    const usedIds = new Set<string>();
    for (const existing of await ChatStorage.getChatMetadatas()) {
      usedIds.add(existing.id);
    }
    const remapped: Chat[] = [];
    for (const importedChat of importedChats) {
      let chat = importedChat;
      if (chat.roleId) {
        const mapped = roleIdMap.get(chat.roleId) ?? (isBuiltinRoleId(chat.roleId) ? chat.roleId : null);
        chat = { ...chat, roleId: mapped };
      }
      if (usedIds.has(chat.id)) {
        const now = Date.now();
        chat = { ...chat, id: `chat_${now}_${Math.random().toString(36).slice(2, 11)}` };
        warn(`Import: chat ID collision remapped to ${chat.id} (title "${importedChat.title}")`);
      }
      usedIds.add(chat.id);
      remapped.push(chat);
      await ChatStorage.saveChat(chat);
    }
    importedChats = remapped;
    // Restore memory entries contained in the export file (if any)
    if (importedMemories.length > 0) {
      await importMemories(importedMemories);
    }
    // Restore library files contained in the export file (if any)
    if (importedLibrary.length > 0) {
      await importLibraryFiles(importedLibrary);
    }
    // Restore chat folders contained in the export file (if any)
    if (importedFolders && importedFolders.length > 0) {
      importChatFolders(importedFolders);
      setFolders(getFolders());
    }
    // Reload chats to reflect the imported ones
    await loadChats();
    // Open the most recently updated imported chat so the result is visible
    const latest = [...importedChats].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (latest) {
      await loadChat(latest.id);
    }
  };

  const handleSelectProfile = (profileId: string): void => {
    const selectedProfile = profiles.find(p => p.id === profileId);
    if (selectedProfile) {
      selectProfile(selectedProfile);
    }
  };

  // Restart the guided tour from the help page
  const handleRestartTour = (): void => {
    resetTourSeen();
    setTourDone(false);
    setActiveTab('chat');
  };

  // Show the full "what's new" list from the help page
  const handleShowWhatsNew = (): void => {
    setWhatsNewEntries(ALL_WHATS_NEW_ENTRIES);
  };

  // Data page: full backup of chats + memories + library files
  const handleExportAllData = async (): Promise<void> => {
    try {
      // The chats state is metadata-only (no messages) - the export needs
      // the full conversations, so read them fresh from the database.
      const fullChats = await ChatStorage.getAllChats();
      ChatExport.exportChats(fullChats, memories, libraryFiles, folders, customRoles);
    } catch (err) {
      // e.g. "no chats to export": the user must see WHY nothing happened
      logError('Failed to export data:', err);
      setLocalError(err instanceof Error ? err.message : 'Failed to export data');
    }
  };

  // Data page: restore a backup file (chats + memories + library). Stay on
  // the data page so the success message stays visible.
  const handleImportBackup = async (file: File): Promise<void> => {
    const result = await ChatExport.importChats(file);
    await handleImportChats(result.chats, result.memories, result.library, result.folders, result.roles);
  };

  // Data page: delete all chats, memories, library files and own roles. A
  // fresh chat is created right away so the app stays usable.
  const handleDeleteAllData = async (): Promise<void> => {
    await ChatStorage.clearAllChats();
    await clearAllMemories();
    await clearAllLibraryFiles();
    await clearAllRoles();
    // Chat folders are part of "all data" too (they are in the backup
    // export as well) - leaving them behind would show empty folders.
    clearChatFolders();
    setFolders([]);
    if (activeProfile) {
      await createNewChat(activeProfile.id);
    }
    setLocalError(null);
  };

  return (
    <div className="relative isolate flex h-screen overflow-hidden bg-gradient-to-b from-zinc-50 to-zinc-100 dark:from-zinc-950 dark:to-zinc-900">
      {/* Skip link: first tab stop, jumps keyboard users to the chat */}
      <a href="#main-content" className="skip-link">
        {t('a11y.skipToContent')}
      </a>

      {/* Subtle ambient glow - negative z-index keeps it clearly BELOW all
          content (accessibility tools evaluate stacking order; without this
          the blurred circles read as "overlapping" the text) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden -z-10" aria-hidden="true">
        <div className="absolute -top-32 -left-24 w-96 h-96 rounded-full bg-indigo-400/10 dark:bg-indigo-600/10 blur-3xl"></div>
        <div className="absolute -bottom-40 -right-24 w-[28rem] h-[28rem] rounded-full bg-violet-400/10 dark:bg-violet-600/10 blur-3xl"></div>
      </div>

      {/* Sidebar shell: display:contents keeps the flex layout intact; the
          ref makes the sidebar inert while a modal is open. */}
      <div className="contents" ref={sidebarShellRef}>
      {/* Desktop Sidebar */}
      <div className="hidden lg:flex lg:flex-shrink-0 relative z-10">
        <Sidebar
          chats={chats}
          activeChat={chat}
          onSelectChat={handleSelectChat}
          onNewChat={handleNewChat}
          onDeleteChat={handleDeleteChat}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onToggleTheme={handleToggleTheme}
          folders={folders}
          onCreateFolder={handleCreateFolder}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={handleDeleteFolder}
          onMoveChat={handleMoveChat}
          onShowWhatsNew={handleShowWhatsNew}
        />
      </div>

      {/* Mobile Sidebar Overlay */}
      {showMobileSidebar && (
        <div className="fixed inset-0 lg:hidden z-40">
          {/* Backdrop as a real button: keyboard and screen reader users get
              a proper close target (Escape works too, see the effect above). */}
          <button
            type="button"
            onClick={() => setShowMobileSidebar(false)}
            aria-label={t('common.close')}
            className="absolute inset-0 w-full h-full bg-black/60 backdrop-blur-sm cursor-default"
          />
          {/* h-screen with a dvh upgrade where supported: on iOS Safari,
              100vh includes the area behind the browser chrome, so a fixed
              h-screen drawer is partially hidden behind the URL/toolbar.
              100dvh fixes that, but older iOS versions do not know dvh -
              without the supports-query they would end up with NO height at
              all (drawer grows with content, bottom clipped, nothing
              scrolls). The drawer is a flex column: fixed header + sidebar
              filling (and scrolling in) the remaining space. */}
          <div className="fixed top-0 left-0 h-screen supports-[height:100dvh]:h-dvh w-72 bg-zinc-950 shadow-2xl z-50 animate-slide-in flex flex-col">
            <div className="flex-shrink-0 flex items-center justify-between px-4 py-4 border-b border-zinc-800">
              <span className="text-lg font-semibold text-white">KI Kobold</span>
              <button
                onClick={() => setShowMobileSidebar(false)}
                className="text-zinc-400 p-2 hover:bg-zinc-800 hover:text-white rounded-lg transition-colors"
                aria-label={t('common.close')}
              >
                ✕
              </button>
            </div>
            {/* overflow-y-auto as a safety net: the sidebar scrolls its chat
                list internally, but when the fixed parts (expanded nav
                groups) exceed the drawer height, the wrapper takes over
                instead of clipping the bottom. */}
            <div className="text-white flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain">
              <Sidebar
                fillHeight
                chats={chats}
                activeChat={chat}
                onSelectChat={(selectedChat) => {
                  handleSelectChat(selectedChat);
                  setShowMobileSidebar(false);
                }}
                onNewChat={() => {
                  handleNewChat();
                  setShowMobileSidebar(false);
                }}
                onDeleteChat={handleDeleteChat}
                activeTab={activeTab}
                onTabChange={(tab) => {
                  setActiveTab(tab);
                  setShowMobileSidebar(false);
                }}
                onToggleTheme={handleToggleTheme}
                folders={folders}
                onCreateFolder={handleCreateFolder}
                onRenameFolder={handleRenameFolder}
                onDeleteFolder={handleDeleteFolder}
                onMoveChat={handleMoveChat}
                onShowWhatsNew={handleShowWhatsNew}
              />
            </div>
          </div>
        </div>
      )}

      </div>

      <main id="main-content" tabIndex={-1} className="flex-1 flex flex-col overflow-hidden min-w-0 focus:outline-none">
      {/* Main content shell: inert while a modal is open - main itself
          stays focusable as the skip link target */}
      <div className="contents" ref={mainShellRef}>
        {/* Mobile Header */}
        <div className="lg:hidden bg-zinc-950 text-white px-4 py-3 flex items-center gap-3 border-b border-zinc-800">
          <button
            onClick={() => setShowMobileSidebar(true)}
            data-tour="mobile-menu"
            className="p-2 hover:bg-zinc-800 rounded-lg transition-colors"
            aria-label={t("sidebar.openMenu")}
          >
            ☰
          </button>
          <span className="font-semibold flex-1">{t('sidebar.title')}</span>
        </div>

        {/* Offline banner: downloads need the internet, loaded models keep working */}
        {isOffline && (
          <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 px-4 py-2">
            <p className="text-amber-700 dark:text-amber-400 text-sm font-medium flex items-center gap-2">
              <span className="text-base">📡</span>
              {t('offline.banner')}
            </p>
          </div>
        )}

        {/* Performance warning for Firefox users (dismissible) */}
        <BrowserWarning />

        {/* iOS cannot run the LLM engines in the browser (WebKit lacks the
            required WebAssembly features) - say so instead of letting the
            model load hang forever (dismissible) */}
        <IOSWarning />

        {/* PWA install hint for returning visitors (dismissible) */}
        {welcomeDone && <InstallPrompt />}

        {/* Model Download Overlay - shows while a model is loading/downloading */}
        {isLoading && activeTab === 'chat' && (
          <div className="fixed inset-0 bg-zinc-950/20 dark:bg-black/40 flex items-center justify-center z-50 pointer-events-none backdrop-blur-[2px]">
            <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 shadow-2xl max-w-md w-full mx-4 border border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin flex-shrink-0" aria-hidden="true"></div>
                <div className="flex-1">
                  {/* role=status announces the download start and phase
                      change to screen readers; the percentage below stays
                      outside so it does not fire on every progress tick */}
                  <div role="status">
                    <h2 className="font-semibold text-zinc-800 dark:text-zinc-100">
                    {modelLoadPhase === 'preparing'
                      ? t('chat.preparingModel')
                      : t('chat.downloadingModel')}
                  </h2>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
                    {getModelInfo(pendingModelId ?? activeModel?.id ?? '')?.name
                      ?? activeModel?.name
                      ?? t('chat.processingRequest')}
                  </p>
                  </div>
                  {modelLoadPhase === 'preparing' ? (
                    <>
                      {/* Indeterminate bar: the files are complete, the model
                          is being initialized in memory without progress events */}
                      <div className="mt-3 w-full bg-zinc-200 dark:bg-zinc-800 rounded-full h-2 overflow-hidden">
                        <div className="h-2 w-1/3 bg-indigo-700 rounded-full animate-progress-slide"></div>
                      </div>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1.5 tabular-nums">
                        {t('chat.preparingElapsed', {
                          time: `${Math.floor(loadElapsedSec / 60)}:${String(loadElapsedSec % 60).padStart(2, '0')} min`,
                        })}
                      </p>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1.5">
                        {/* On phones the WASM preparation takes minutes, not
                            seconds (no JSPI in iOS Safari) - say so upfront
                            instead of after 60 seconds */}
                        {isMobileView ? t('chat.preparingNoteMobile') : t('chat.preparingNote')}
                      </p>
                      {/* On phones the WASM initialization takes much longer
                          than the "few seconds" above - say so after a minute */}
                      {loadElapsedSec >= 60 && (
                        <p className="text-xs text-amber-600 dark:text-amber-400 mt-1.5 leading-relaxed">
                          {t('chat.preparingSlowHint')}
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="mt-3 w-full bg-zinc-200 dark:bg-zinc-800 rounded-full h-2 overflow-hidden">
                        <div
                          className="bg-indigo-700 h-2 rounded-full transition-all duration-300"
                          style={{ width: `${Math.max(2, Math.round(modelLoadProgress))}%` }}
                        ></div>
                      </div>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1.5 tabular-nums">
                        {Math.round(modelLoadProgress)}%
                        {modelLoadStats
                          ? ` · ${t('chat.downloadStats', {
                              loaded: Math.round(modelLoadStats.loadedMB),
                              total: Math.round(modelLoadStats.totalMB),
                              speed: modelLoadStats.speedMBps.toFixed(1),
                            })}`
                          : ''}
                      </p>
                      {((): JSX.Element | null => {
                        const eta = downloadEta(modelLoadStats);
                        return eta ? (
                          <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
                            {t('chat.downloadEta', { time: eta })}
                          </p>
                        ) : null;
                      })()}
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-2 leading-relaxed">
                        {t('chat.downloadLocalNote')}
                      </p>
                    </>
                  )}
                  {/* Mobile browsers suspend the page when the screen locks
                      or the tab is hidden - the load then freezes mid-way */}
                  {isMobileView && (
                    <p className="text-xs text-amber-600 dark:text-amber-400 mt-2 leading-relaxed">
                      {t('chat.keepScreenOnHint')}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
        {activeTab === 'chat' && (
          <ChatWindow
            chat={chat}
            activeProfile={activeProfile}
            profiles={profiles}
            activeModel={activeModel}
            isLoading={isLoading}
            isModelLoaded={isModelLoaded}
            error={localError ?? error}
            webgpuAvailable={webgpuAvailable}
            loadingProgress={modelLoadProgress}
            loadStats={modelLoadStats}
            loadingPhase={modelLoadPhase}
            isModelDownloaded={isModelDownloaded}
            isGenerating={isGenerating}
            streamingMessage={streamingMessage ? streamText : null}
            onStopGeneration={stopGeneration}
            thinkingAvailable={thinkingAvailable}
            thinkingEnabled={thinkingEnabled}
            onToggleThinking={handleToggleThinking}
            activeEngine={activeEngine}
            onSendMessage={handleSendMessage}
            onSummarizeChat={handleSummarizeChat}
            onSendMessageWithDocuments={handleSendMessageWithDocuments}
            supportsImageInput={supportsImageInput}
            onSendMessageWithImages={handleSendMessageWithImages}
            onSelectModel={handleModelSelect}
            onSelectProfile={handleSelectProfile}
            roles={roles}
            onSelectRole={(chatId, roleId) => {
              // setChatRole logs and re-throws DB errors; swallow them here
              // so a failed pick does not become an unhandled rejection.
              void setChatRole(chatId, roleId).catch(() => undefined);
            }}
            onManageRoles={() => setActiveTab('roles')}
            onRenameChat={(id, title) => {
              // renameChat logs and re-throws DB errors; swallow them here
              // so a failed rename does not become an unhandled rejection.
              void renameChat(id, title).catch(() => undefined);
            }}
            onRegenerate={() => {
              void handleRegenerate();
            }}
            onTogglePin={(messageId, pinned) => {
              // ChatWindow renders the messages only for a non-null chat,
              // but this prop is built here where chat can be null.
              if (chat) {
                void toggleMessagePin(chat.id, messageId, pinned).catch(() => undefined);
              }
            }}
            memories={memories}
            library={libraryFiles}
            textScale={settings.textScale}
            onTextScaleChange={(scale) => handleSettingsChange({ ...settings, textScale: scale })}
            speechRate={settings.speechRate}
            messageShortcutsEnabled={settings.messageShortcuts}
            paletteOpen={isPaletteOpen}
            searchJump={searchJump}
          />
        )}

        {activeTab === 'profiles' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
          <ProfileManager
            profiles={profiles}
            activeProfile={activeProfile}
            onSelectProfile={selectProfile}
            onCreateProfile={createProfile}
            onUpdateProfile={updateProfile}
            onDeleteProfile={deleteProfile}
            onExportProfiles={exportProfiles}
            onImportProfiles={importProfiles}
          />
          </Suspense>
        )}

        {activeTab === 'memory' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <MemoryManager
              memories={memories}
              onAddMemory={addMemory}
              onSetMemoryField={setMemoryField}
              onUpdateMemory={updateMemory}
              onDeleteMemory={deleteMemory}
            />
          </Suspense>
        )}

        {activeTab === 'library' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <LibraryManager
              files={libraryFiles}
              onAddFile={addLibraryFile}
              onDeleteFile={deleteLibraryFile}
            />
          </Suspense>
        )}

        {/* Assistant roles (v4.3.55): predefined + own roles, CRUD, export/import */}
        {activeTab === 'roles' && (
          <RoleManager
            roles={roles}
            customRoles={customRoles}
            onCreate={async (input: RoleInput) => {
              await createRole(input);
            }}
            onUpdate={async (role, input) => {
              await updateRole(role, input);
            }}
            onDelete={async (role) => {
              await deleteRole(role.id);
              // Chats that used the role lost their reference
              await loadChats();
              if (chat?.roleId === role.id) {
                await loadChat(chat.id);
              }
            }}
            onDuplicate={async (role) => {
              await duplicateRole(role);
            }}
            onImportFile={async (file) => {
              const entries = await parseRolesImportFile(file);
              const result = await importRoles(entries);
              return result.imported.length;
            }}
            onExport={() => downloadRolesExport(customRoles)}
          />
        )}

        {activeTab === 'data' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <DataManager
              chats={chats}
              memories={memories}
              libraryFiles={libraryFiles}
              downloadedModels={downloadedModels}
              rolesCount={customRoles.length}
              onExportAll={handleExportAllData}
              onImportBackup={handleImportBackup}
              onDeleteAll={handleDeleteAllData}
            />
          </Suspense>
        )}

        {activeTab === 'settings' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <SettingsPage
              settings={settings}
              onChange={handleSettingsChange}
              profiles={profiles}
              downloadedModels={downloadedModels}
              onDeleteModel={deleteDownloadedModel}
            />
          </Suspense>
        )}

        {activeTab === 'help' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <HelpPage
              onNavigateBack={() => setActiveTab('chat')}
              onRestartTour={handleRestartTour}
              onShowWhatsNew={handleShowWhatsNew}
            />
          </Suspense>
        )}

        {activeTab === 'models' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <ModelsPage
              onNavigateBack={() => setActiveTab('chat')}
              onSelectModel={(modelId) => selectModel(modelId)}
            />
          </Suspense>
        )}

        {activeTab === 'images' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <ImageStudio onNavigateBack={() => setActiveTab('chat')} />
          </Suspense>
        )}

        {activeTab === 'changelog' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <ChangelogPage onNavigateBack={() => setActiveTab('chat')} />
          </Suspense>
        )}

        {activeTab === 'roadmap' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <RoadmapPage onNavigateBack={() => setActiveTab('chat')} />
          </Suspense>
        )}

        {activeTab === 'wiki' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <WikiPage onNavigateBack={() => setActiveTab('chat')} />
          </Suspense>
        )}

        {activeTab === 'contact' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <ContactPage onNavigateBack={() => setActiveTab('chat')} />
          </Suspense>
        )}

        {activeTab === 'faq' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <FaqPage onNavigateBack={() => setActiveTab('chat')} />
          </Suspense>
        )}

        {activeTab === 'privacy' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <PrivacyPage onNavigateBack={() => setActiveTab('chat')} />
          </Suspense>
        )}

        {activeTab === 'imprint' && (
          <Suspense fallback={<div className='flex-1 p-8 text-zinc-500 dark:text-zinc-400'>{t('common.loading')}</div>}>
            <ImprintPage onNavigateBack={() => setActiveTab('chat')} />
          </Suspense>
        )}
      </div>
      </main>

      {/* Welcome page with short guide - shown on the very first visit */}
      {!welcomeDone && (
        <WelcomeScreen
          onDismiss={() => {
            markWelcomeSeen();
            setWelcomeDone(true);
          }}
        />
      )}

      {/* Guided tour through the chat UI - starts after the welcome page.
          Waits for the initial chat so the tour targets exist. */}
      {welcomeDone && !tourDone && chat && (
        <GuidedTour onComplete={handleTourComplete} />
      )}

      {/* Command palette (v4.3.50): Ctrl/Cmd+K - actions, views, chats and
          models, plus the global search over all chats */}
      {isPaletteOpen && (
        <CommandPalette
          chats={chats}
          onClose={() => setPaletteOpen(false)}
          onNewChat={() => {
            setPaletteOpen(false);
            void handleNewChat();
          }}
          onOpenChat={(chatId, query) => {
            setPaletteOpen(false);
            void handleOpenChatFromPalette(chatId, query);
          }}
          onSelectModel={(modelId) => {
            setPaletteOpen(false);
            void handleModelSelect(modelId);
          }}
          onNavigate={(view) => {
            setPaletteOpen(false);
            setActiveTab(view);
          }}
          isModelDownloaded={isModelDownloaded}
        />
      )}

      {/* "What's new" summary for returning users (or opened from the help page) */}
      {whatsNewEntries.length > 0 && (
        <WhatsNewDialog
          entries={whatsNewEntries}
          onClose={() => {
            setWhatsNewEntries([]);
            // Closing the dialog counts as "seen" - clears the sidebar badge.
            acknowledgeWhatsNew(appVersion);
          }}
        />
      )}
    </div>
  );
};
