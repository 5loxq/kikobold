// "What's new" tracking: the app stores which version the user has last
// seen. Returning users get a summary of everything that changed since
// their last visit; first-time visitors don't (they get the welcome page
// and guided tour instead).

import { localStorageGet, localStorageSet } from './storage/local-storage';

const LAST_VERSION_KEY = 'webgui_last_seen_version';
// Separate "acknowledged" key for the sidebar badge: LAST_VERSION_KEY is
// written on EVERY app start (see MainLayout), so it cannot tell whether the
// user has actually SEEN the what's-new dialog. This key is only written when
// the dialog is closed or the changelog page is opened.
const ACK_VERSION_KEY = 'webgui_whatsnew_ack_version';

export interface WhatsNewEntry {
  version: string;
  /** i18n keys of the bullet points for this version */
  itemKeys: string[];
}

/** All notable changes, newest first. Keep in sync with CHANGELOG.md. */
export const WHATS_NEW: WhatsNewEntry[] = [
  {
    version: '4.3.55',
    itemKeys: [
      'whatsNew.v4355.item1',
      'whatsNew.v4355.item2',
    ],
  },
  {
    version: '4.3.54',
    itemKeys: [
      'whatsNew.v4354.item1',
    ],
  },
  {
    version: '4.3.53',
    itemKeys: [
      'whatsNew.v4353.item1',
      'whatsNew.v4353.item2',
      'whatsNew.v4353.item3',
    ],
  },
  {
    version: '4.3.52',
    itemKeys: [
      'whatsNew.v4352.item1',
    ],
  },
  {
    version: '4.3.51',
    itemKeys: [
      'whatsNew.v4351.item1',
    ],
  },
  {
    version: '4.3.50',
    itemKeys: [
      'whatsNew.v4350.item1',
      'whatsNew.v4350.item2',
      'whatsNew.v4350.item3',
    ],
  },
  {
    version: '4.3.49',
    itemKeys: [
      'whatsNew.v4349.item1',
      'whatsNew.v4349.item2',
      'whatsNew.v4349.item3',
      'whatsNew.v4349.item4',
    ],
  },
  {
    version: '4.3.48',
    itemKeys: [
      'whatsNew.v4348.item1',
    ],
  },
  {
    version: '4.3.47',
    itemKeys: [
      'whatsNew.v4347.item1',
    ],
  },
  {
    version: '4.3.46',
    itemKeys: [
      'whatsNew.v4346.item1',
      'whatsNew.v4346.item2',
      'whatsNew.v4346.item3',
      'whatsNew.v4346.item4',
    ],
  },
  {
    version: '4.3.45',
    itemKeys: [
      'whatsNew.v4345.item1',
      'whatsNew.v4345.item2',
      'whatsNew.v4345.item3',
      'whatsNew.v4345.item4',
    ],
  },
  {
    version: '4.3.44',
    itemKeys: [
      'whatsNew.v4344.item1',
      'whatsNew.v4344.item2',
      'whatsNew.v4344.item3',
      'whatsNew.v4344.item4',
      'whatsNew.v4344.item5',
    ],
  },
  {
    version: '4.3.31',
    itemKeys: [
      'whatsNew.v4331.item1',
    ],
  },
  {
    version: '4.3.29',
    itemKeys: [
      'whatsNew.v4329.item1',
    ],
  },
  {
    version: '4.3.28',
    itemKeys: [
      'whatsNew.v4328.item1',
    ],
  },
  {
    version: '4.3.27',
    itemKeys: [
      'whatsNew.v4327.item1',
    ],
  },
  {
    version: '4.3.26',
    itemKeys: [
      'whatsNew.v4326.item1',
      'whatsNew.v4326.item2',
    ],
  },
  {
    version: '4.3.25',
    itemKeys: [
      'whatsNew.v4325.item1',
      'whatsNew.v4325.item2',
    ],
  },
  {
    version: '4.3.24',
    itemKeys: [
      'whatsNew.v4324.item1',
      'whatsNew.v4324.item2',
    ],
  },
  {
    version: '4.3.7',
    itemKeys: [
      'whatsNew.v437.item1',
      'whatsNew.v437.item2',
      'whatsNew.v437.item3',
    ],
  },
  {
    version: '4.3.0',
    itemKeys: [
      'whatsNew.v430.item1',
      'whatsNew.v430.item2',
      'whatsNew.v430.item3',
      'whatsNew.v430.item4',
    ],
  },
  {
    version: '4.2.0',
    itemKeys: [
      'whatsNew.v420.item1',
      'whatsNew.v420.item2',
      'whatsNew.v420.item3',
      'whatsNew.v420.item4',
    ],
  },
  {
    version: '4.1.0',
    itemKeys: [
      'whatsNew.v410.item1',
      'whatsNew.v410.item2',
      'whatsNew.v410.item3',
      'whatsNew.v410.item4',
      'whatsNew.v410.item5',
      'whatsNew.v410.item6',
      'whatsNew.v410.item7',
    ],
  },
  {
    version: '4.0.0',
    itemKeys: [
      'whatsNew.v400.item1',
      'whatsNew.v400.item2',
      'whatsNew.v400.item3',
      'whatsNew.v400.item4',
      'whatsNew.v400.item5',
      'whatsNew.v400.item6',
      'whatsNew.v400.item7',
      'whatsNew.v400.item8',
    ],
  },
  {
    version: '3.4.0',
    itemKeys: [
      'whatsNew.v340.item1',
      'whatsNew.v340.item2',
      'whatsNew.v340.item3',
      'whatsNew.v340.item4',
      'whatsNew.v340.item5',
      'whatsNew.v340.item6',
      'whatsNew.v340.item7',
      'whatsNew.v340.item8',
      'whatsNew.v340.item9',
    ],
  },
  {
    version: '3.3.0',
    itemKeys: [
      'whatsNew.v330.item1',
      'whatsNew.v330.item2',
      'whatsNew.v330.item3',
      'whatsNew.v330.item4',
      'whatsNew.v330.item5',
    ],
  },
  {
    version: '3.2.1',
    itemKeys: [
      'whatsNew.v321.item1',
      'whatsNew.v321.item2',
    ],
  },
  {
    version: '3.2.0',
    itemKeys: [
      'whatsNew.v320.item1',
      'whatsNew.v320.item2',
    ],
  },
  {
    version: '3.1.0',
    itemKeys: [
      'whatsNew.v310.item1',
      'whatsNew.v310.item2',
      'whatsNew.v310.item3',
    ],
  },
  {
    version: '3.0.0',
    itemKeys: [
      'whatsNew.v300.item1',
      'whatsNew.v300.item2',
      'whatsNew.v300.item3',
      'whatsNew.v300.item4',
      'whatsNew.v300.item5',
    ],
  },
  {
    version: '2.4.0',
    itemKeys: [
      'whatsNew.v240.item1',
      'whatsNew.v240.item2',
    ],
  },
  {
    version: '2.3.0',
    itemKeys: [
      'whatsNew.v230.item1',
      'whatsNew.v230.item2',
    ],
  },
  {
    version: '2.2.0',
    itemKeys: [
      'whatsNew.v220.item1',
      'whatsNew.v220.item2',
    ],
  },
  {
    version: '2.1.0',
    itemKeys: [
      'whatsNew.v210.item1',
      'whatsNew.v210.item2',
      'whatsNew.v210.item3',
    ],
  },
  {
    version: '2.0.0',
    itemKeys: [
      'whatsNew.v200.item1',
    ],
  },
];

/** Compare two semver strings ("2.10.0" > "2.9.4"). Returns > 0 if a > b. */
export const compareVersions = (a: string, b: string): number => {
  const parse = (v: string): number[] =>
    v.split('.').map((part) => parseInt(part, 10) || 0);
  const [aParts, bParts] = [parse(a), parse(b)];
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i++) {
    const diff = (aParts[i] ?? 0) - (bParts[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
};

export const getLastSeenVersion = (): string | null => {
  try {
    return localStorageGet(LAST_VERSION_KEY);
  } catch {
    return null;
  }
};

export const setLastSeenVersion = (version: string): void => {
  try {
    localStorageSet(LAST_VERSION_KEY, version);
  } catch {
    // Ignore storage errors - the dialog may show again on the next visit
  }
};

/**
 * All entries newer than `sinceVersion` (oldest known version of the user).
 * Returns [] if the user is up to date.
 */
export const getWhatsNewSince = (sinceVersion: string | null): WhatsNewEntry[] => {
  if (!sinceVersion) {
    return [];
  }
  return WHATS_NEW.filter((entry) => compareVersions(entry.version, sinceVersion) > 0);
};

/**
 * Mark the changelog as "seen" (dialog closed or changelog page opened).
 */
export const acknowledgeWhatsNew = (version: string): void => {
  try {
    localStorageSet(ACK_VERSION_KEY, version);
  } catch {
    // Ignore storage errors - the badge may then stay visible until reload
  }
};

/**
 * How many WHATS_NEW entries the user has not acknowledged yet (for the
 * sidebar badge). Falls back to the legacy last-seen key on first read so
 * existing users don't get a badge for everything at once; brand-new
 * visitors (no key at all) get 0 - the welcome screen covers them.
 */
export const getUnseenWhatsNewCount = (currentVersion: string): number => {
  let ack: string | null = null;
  try {
    ack = localStorageGet(ACK_VERSION_KEY) ?? localStorageGet(LAST_VERSION_KEY);
  } catch {
    return 0;
  }
  if (!ack) {
    return 0;
  }
  return WHATS_NEW.filter(
    (entry) =>
      compareVersions(entry.version, ack) > 0 &&
      compareVersions(entry.version, currentVersion) <= 0
  ).length;
};
