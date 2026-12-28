// App settings persisted in localStorage. Managed by the settings page and
// applied by the MainLayout (theme, default profile/model, behavior).

import { localStorageGet, localStorageSetJson } from './storage/local-storage';

export type AppThemeMode = 'system' | 'light' | 'dark';

/** Base font size - scales the whole rem-based UI via the html element */
export type TextScale = 'small' | 'standard' | 'large' | 'xlarge';

export interface AppSettings {
  theme: AppThemeMode;
  /** Profile that is active on startup */
  defaultProfileId: string | null;
  /** Model that is pre-selected on startup (only applied if downloaded) */
  defaultModelId: string | null;
  /** Read responses aloud automatically (text-to-speech) */
  autoSpeak: boolean;
  /** Include the memory entries in requests */
  memoryEnabled: boolean;
  /** Base text size applied to the html element */
  textScale: TextScale;
  /** More line height on reading surfaces for easier reading */
  readableText: boolean;
  /** Disable animations regardless of the OS "reduce motion" setting */
  reduceMotion: boolean;
  /** Stronger contrasts for visually impaired users */
  highContrast: boolean;
  /** Atkinson Hyperlegible instead of Inter (designed for low vision) */
  readableFont: boolean;
  /** Single-key shortcuts in the chat: J/K move the message focus, C copies,
   *  ? opens the shortcut overview (WCAG 2.1.4 - character key shortcuts
   *  must be switchable off) */
  messageShortcuts: boolean;
  /** Speech rate for text-to-speech (0.5 - 1.5) */
  speechRate: number;
}

const SETTINGS_KEY = 'webgui_settings_v1';

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  defaultProfileId: null,
  defaultModelId: null,
  // Off by default: reading answers aloud surprised more users than it
  // helped - it can be enabled in the settings.
  autoSpeak: false,
  memoryEnabled: true,
  textScale: 'standard',
  readableText: false,
  reduceMotion: false,
  highContrast: false,
  readableFont: false,
  messageShortcuts: true,
  speechRate: 1,
};

const isTextScale = (value: unknown): value is TextScale =>
  value === 'small' || value === 'standard' || value === 'large' || value === 'xlarge';

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

export const loadSettings = (): AppSettings => {
  try {
    const raw = localStorageGet(SETTINGS_KEY);
    if (!raw) {
      return { ...DEFAULT_SETTINGS };
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      theme: parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system'
        ? parsed.theme
        : DEFAULT_SETTINGS.theme,
      textScale: isTextScale(parsed.textScale) ? parsed.textScale : DEFAULT_SETTINGS.textScale,
      speechRate: typeof parsed.speechRate === 'number' && parsed.speechRate >= 0.5 && parsed.speechRate <= 1.5
        ? parsed.speechRate
        : DEFAULT_SETTINGS.speechRate,
      // Booleans must actually be booleans: a spread alone would accept
      // "yes"/0/1 from a hand-edited or migrated storage.
      autoSpeak: isBoolean(parsed.autoSpeak) ? parsed.autoSpeak : DEFAULT_SETTINGS.autoSpeak,
      memoryEnabled: isBoolean(parsed.memoryEnabled) ? parsed.memoryEnabled : DEFAULT_SETTINGS.memoryEnabled,
      readableText: isBoolean(parsed.readableText) ? parsed.readableText : DEFAULT_SETTINGS.readableText,
      reduceMotion: isBoolean(parsed.reduceMotion) ? parsed.reduceMotion : DEFAULT_SETTINGS.reduceMotion,
      highContrast: isBoolean(parsed.highContrast) ? parsed.highContrast : DEFAULT_SETTINGS.highContrast,
      readableFont: isBoolean(parsed.readableFont) ? parsed.readableFont : DEFAULT_SETTINGS.readableFont,
      messageShortcuts: isBoolean(parsed.messageShortcuts) ? parsed.messageShortcuts : DEFAULT_SETTINGS.messageShortcuts,
      defaultProfileId: typeof parsed.defaultProfileId === 'string' ? parsed.defaultProfileId : null,
      defaultModelId: typeof parsed.defaultModelId === 'string' ? parsed.defaultModelId : null,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
};

/** Whether settings have ever been saved (false = fresh install or pre-settings legacy user) */
export const hasStoredSettings = (): boolean => {
  try {
    return localStorageGet(SETTINGS_KEY) !== null;
  } catch {
    return false;
  }
};

export const saveSettings = (settings: AppSettings): void => {
  try {
    localStorageSetJson(SETTINGS_KEY, settings);
  } catch {
    // Ignore storage errors - settings just don't persist
  }
};
