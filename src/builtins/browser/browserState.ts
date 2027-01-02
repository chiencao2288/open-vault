import { reactive } from 'vue';
import type { BrowserEngineConfig } from '../../core';

/** Default landing page opened by the Built-in Browser when no target URL is configured. */
export const DEFAULT_BROWSER_URL = 'https://duckduckgo.com';

/** Plugin identifier for the Built-in Embedded Browser. */
export const BROWSER_PLUGIN_ID = 'builtin.browser';

/** Virtual tab view identifier registered into Slot 2 (`VirtualTabSlot`). */
export const BROWSER_VIEW_ID = 'web';

/** Virtual tab URI path matching `vs-view://<pluginId>/<viewId>`. */
export const BROWSER_TAB_PATH = `vs-view://${BROWSER_PLUGIN_ID}/${BROWSER_VIEW_ID}`;

/** Supported omnibox search engines. */
export type SearchEngineId = 'duckduckgo' | 'google' | 'brave' | 'bing' | 'startpage';

/** Supported User-Agent identity presets for embedded child webviews. */
export type UserAgentPreset = 'system' | 'chrome_desktop' | 'firefox_desktop' | 'safari_mobile';

/**
 * Persisted remote filter list subscription downloaded and cached by the Rust Shield engine.
 */
export interface BrowserFilterSubscription {
  /** Stable normalized subscription URL acting as the unique key. */
  url: string;
  /** Display title extracted from `! Title:` or derived from URL. */
  name: string;
  /** Whether this filter list is actively compiled into the Shield engine. */
  enabled: boolean;
  /** Number of parsed rules in the cached file. */
  ruleCount: number;
  /** Unix epoch timestamp (ms) of the last successful download, or `null`. */
  lastUpdatedAt: number | null;
  /** Optional last download error message. */
  lastError?: string | null;
}

/**
 * Curated popular community adblock filter lists offered as 1-click suggestions.
 */
export interface RecommendedFilterList {
  name: string;
  url: string;
  labelVi: string;
  labelEn: string;
}

/** Well-known community filter lists users can subscribe to with one click. */
export const RECOMMENDED_FILTER_LISTS: RecommendedFilterList[] = [
  {
    name: 'ABPVN List',
    url: 'https://abpvn.com/android/abpvn.txt',
    labelVi: 'ABPVN (Việt Nam)',
    labelEn: 'ABPVN (Vietnam)',
  },
  {
    name: 'EasyList',
    url: 'https://easylist.to/easylist/easylist.txt',
    labelVi: 'EasyList',
    labelEn: 'EasyList',
  },
  {
    name: 'EasyPrivacy',
    url: 'https://easylist.to/easylist/easyprivacy.txt',
    labelVi: 'EasyPrivacy',
    labelEn: 'EasyPrivacy',
  },
  {
    name: 'uBlock Filters',
    url: 'https://ublockorigin.github.io/uAssets/filters/filters.txt',
    labelVi: 'uBlock Filters',
    labelEn: 'uBlock Filters',
  },
];

/**
 * Full configuration schema persisted for `builtin.browser` in `.vaultshell/builtins/builtin.browser.json`.
 */
export interface BrowserPluginSettings {
  homepage: string;
  searchEngine: SearchEngineId;
  openExternalLinks: boolean;
  adblockEnabled: boolean;
  easyListEnabled: boolean;
  easyPrivacyEnabled: boolean;
  cosmeticFilteringEnabled: boolean;
  blockPopups: boolean;
  incognito: boolean;
  userAgentPreset: UserAgentPreset;
  allowlistedDomains: string[];
  customRules: string;
  filterLists: BrowserFilterSubscription[];
}

/**
 * Result returned by {@link normalizeBrowserInput} after validating and normalizing
 * omnibox text or external URL payloads.
 */
export interface NormalizedUrlResult {
  /** `true` when validation succeeded and a safe `http(s)` URL was produced. */
  ok: boolean;
  /** Normalized `http://` or `https://` URL string when `ok` is `true`. */
  url?: string;
  /** Human-readable explanation of why navigation was blocked when `ok` is `false`. */
  reason?: string;
}

/**
 * Live per-session Ad & Tracker Shield counters emitted by the native Rust backend.
 */
export interface BrowserShieldStats {
  /** Logical browser tab session identifier. */
  sessionId: string;
  /** Total blocked requests, scripts, YouTube ad payloads, and hidden cosmetic slots. */
  totalBlocked: number;
  /** Native network and popup requests blocked by WebKit Content Blocker / Rust navigation guard. */
  networkBlocked: number;
  /** Script-level blocked fetch, XHR, sendBeacon, and DOM subresources. */
  scriptBlocked: number;
  /** Cosmetic ad containers collapsed on the active page. */
  cosmeticBlocked: number;
  /** YouTube ad placements, enforcement walls, and ad streams stripped or skipped. */
  youtubeBlocked: number;
  /** Whether native WebKit content filters have finished compiling/attaching. */
  filtersReady: boolean;
}

/**
 * Live per-session navigation and load-progress event emitted by the native Rust backend.
 */
export interface BrowserNavState {
  /** Logical browser tab session identifier. */
  sessionId: string;
  /** Active `http://` or `https://` URL. */
  url: string;
  /** Optional document title reported by the webview. */
  title: string | null;
  /** Whether the page is currently loading. */
  isLoading: boolean;
  /** Estimated load progress in `[0, 1]`. */
  progress: number;
}

/**
 * Creates a zeroed {@link BrowserShieldStats} record for a browser session.
 *
 * @param  sessionId
 *         Logical browser session identifier.
 * @returns Initialized {@link BrowserShieldStats}.
 */
export function createEmptyShieldStats(sessionId = ''): BrowserShieldStats {
  return {
    sessionId,
    totalBlocked: 0,
    networkBlocked: 0,
    scriptBlocked: 0,
    cosmeticBlocked: 0,
    youtubeBlocked: 0,
    filtersReady: false,
  };
}

/**
 * Formats a compact numeric badge label for the toolbar Shield counter.
 *
 * @param  count
 *         Total blocked items on the current page.
 * @returns Compact badge string (`""` when zero, `"999+"` when over 999).
 */
export function formatBlockedBadge(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  if (count > 999) return '999+';
  return String(Math.floor(count));
}

/**
 * Shared reactive navigation & configuration state synchronizing the Built-in Browser plugin,
 * `BrowserTabView.vue`, and `BrowserSettingsView.vue`.
 */
export interface BrowserSharedState {
  /** Most recently requested safe `http(s)` URL. */
  currentUrl: string;
  /** Monotonic counter incremented on every programmatic navigation request. */
  navigationNonce: number;
  /** Monotonic counter incremented whenever Shield rules or filter subscriptions change. */
  shieldVersion: number;
  /** Latest per-session Shield block counters received from the native backend. */
  shieldStats: BrowserShieldStats;
  /** Whether the native Rust/WebKit Shield engine has been lazily configured for this Vault. */
  engineConfigured: boolean;
  /** Active normalized browser configuration. */
  settings: BrowserPluginSettings;
}

const SEARCH_ENGINE_URLS: Record<SearchEngineId, (q: string) => string> = {
  duckduckgo: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`,
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  brave: (q) => `https://search.brave.com/search?q=${encodeURIComponent(q)}`,
  bing: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
  startpage: (q) => `https://www.startpage.com/do/dsearch?query=${encodeURIComponent(q)}`,
};

const USER_AGENT_STRINGS: Record<UserAgentPreset, string | null> = {
  system: null,
  chrome_desktop:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
  firefox_desktop:
    'Mozilla/5.0 (X11; Linux x86_64; rv:136.0) Gecko/20100101 Firefox/136.0',
  safari_mobile:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
};

const BLOCKED_SCHEME_PATTERN =
  /^(javascript|file|data|vbscript|blob|tauri|about|chrome|edge|view-source|filesystem):/i;
const EXPLICIT_HTTP_PATTERN = /^https?:\/\//i;
const OTHER_SCHEME_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const LOCALHOST_HOST_PATTERN =
  /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d{1,5})?(?:[/?#].*)?$/i;
const DOMAIN_OR_IP_PATTERN =
  /^(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?::\d{1,5})?(?:[/?#].*)?$|^(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?:[/?#].*)?$/;

let activeSaver: ((next: BrowserPluginSettings) => Promise<void>) | null = null;

/**
 * Returns a fresh copy of the privacy-first default browser plugin settings.
 *
 * @returns Default {@link BrowserPluginSettings}.
 */
export function getDefaultBrowserSettings(): BrowserPluginSettings {
  return {
    homepage: DEFAULT_BROWSER_URL,
    searchEngine: 'duckduckgo',
    openExternalLinks: true,
    adblockEnabled: true,
    easyListEnabled: true,
    easyPrivacyEnabled: true,
    cosmeticFilteringEnabled: true,
    blockPopups: true,
    incognito: false,
    userAgentPreset: 'system',
    allowlistedDomains: [],
    customRules: '',
    filterLists: [],
  };
}

/**
 * Normalizes an arbitrary saved data record into safe, complete {@link BrowserPluginSettings}.
 *
 * @param  raw
 *         Persisted dictionary loaded from `.vaultshell/builtins/builtin.browser.json`.
 * @returns Normalized {@link BrowserPluginSettings}.
 */
export function normalizeBrowserSettings(
  raw: Record<string, unknown> | null | undefined
): BrowserPluginSettings {
  const defaults = getDefaultBrowserSettings();
  if (!raw || typeof raw !== 'object') return defaults;

  const searchEngine =
    raw.searchEngine === 'google' ||
    raw.searchEngine === 'brave' ||
    raw.searchEngine === 'bing' ||
    raw.searchEngine === 'startpage' ||
    raw.searchEngine === 'duckduckgo'
      ? raw.searchEngine
      : defaults.searchEngine;

  const userAgentPreset =
    raw.userAgentPreset === 'chrome_desktop' ||
    raw.userAgentPreset === 'firefox_desktop' ||
    raw.userAgentPreset === 'safari_mobile' ||
    raw.userAgentPreset === 'system'
      ? raw.userAgentPreset
      : defaults.userAgentPreset;

  let homepage = defaults.homepage;
  if (typeof raw.homepage === 'string' && raw.homepage.trim()) {
    const checked = normalizeBrowserInput(raw.homepage.trim(), {
      homepage: defaults.homepage,
      searchEngine,
    });
    if (checked.ok && checked.url && EXPLICIT_HTTP_PATTERN.test(checked.url)) {
      homepage = checked.url;
    }
  }

  const allowlistedDomains = Array.isArray(raw.allowlistedDomains)
    ? Array.from(
        new Set(
          raw.allowlistedDomains
            .map((d) => String(d ?? '').trim().toLowerCase().replace(/^\.+|\.+$/g, ''))
            .filter((d) => d.includes('.') && !/\s/.test(d))
        )
      )
    : [];

  const seenFilterUrls = new Set<string>();
  const filterLists: BrowserFilterSubscription[] = [];
  if (Array.isArray(raw.filterLists)) {
    for (const item of raw.filterLists) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const rawUrl = String(rec.url ?? '').trim();
      if (!EXPLICIT_HTTP_PATTERN.test(rawUrl) || seenFilterUrls.has(rawUrl)) continue;
      seenFilterUrls.add(rawUrl);
      filterLists.push({
        url: rawUrl,
        name: String(rec.name ?? '').trim() || rawUrl,
        enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
        ruleCount:
          typeof rec.ruleCount === 'number' && Number.isFinite(rec.ruleCount)
            ? Math.max(0, Math.floor(rec.ruleCount))
            : 0,
        lastUpdatedAt:
          typeof rec.lastUpdatedAt === 'number' && Number.isFinite(rec.lastUpdatedAt)
            ? rec.lastUpdatedAt
            : null,
        lastError: typeof rec.lastError === 'string' && rec.lastError ? rec.lastError : null,
      });
    }
  }

  return {
    homepage,
    searchEngine,
    openExternalLinks:
      typeof raw.openExternalLinks === 'boolean'
        ? raw.openExternalLinks
        : defaults.openExternalLinks,
    adblockEnabled:
      typeof raw.adblockEnabled === 'boolean' ? raw.adblockEnabled : defaults.adblockEnabled,
    easyListEnabled:
      typeof raw.easyListEnabled === 'boolean' ? raw.easyListEnabled : defaults.easyListEnabled,
    easyPrivacyEnabled:
      typeof raw.easyPrivacyEnabled === 'boolean'
        ? raw.easyPrivacyEnabled
        : defaults.easyPrivacyEnabled,
    cosmeticFilteringEnabled:
      typeof raw.cosmeticFilteringEnabled === 'boolean'
        ? raw.cosmeticFilteringEnabled
        : defaults.cosmeticFilteringEnabled,
    blockPopups: typeof raw.blockPopups === 'boolean' ? raw.blockPopups : defaults.blockPopups,
    incognito: typeof raw.incognito === 'boolean' ? raw.incognito : defaults.incognito,
    userAgentPreset,
    allowlistedDomains,
    customRules: typeof raw.customRules === 'string' ? raw.customRules : '',
    filterLists,
  };
}

/**
 * Resolves a {@link UserAgentPreset} into the actual header string sent to Tauri's WebView builder.
 *
 * @param  preset
 *         Selected User-Agent preset.
 * @returns Header string, or `null` to keep the OS default WebView User-Agent.
 */
export function resolveUserAgentString(preset: UserAgentPreset): string | null {
  return USER_AGENT_STRINGS[preset] ?? null;
}

/**
 * Converts frontend {@link BrowserPluginSettings} into the exact Rust `BrowserEngineConfig`
 * payload expected by `configureEmbeddedBrowser`.
 *
 * @param  settings
 *         Normalized browser settings.
 * @returns {@link BrowserEngineConfig} IPC object.
 */
export function toBrowserEngineConfig(settings: BrowserPluginSettings): BrowserEngineConfig {
  return {
    adblockEnabled: settings.adblockEnabled,
    easyListEnabled: settings.easyListEnabled,
    easyPrivacyEnabled: settings.easyPrivacyEnabled,
    cosmeticFilteringEnabled: settings.cosmeticFilteringEnabled,
    blockPopups: settings.blockPopups,
    incognito: settings.incognito,
    userAgent: resolveUserAgentString(settings.userAgentPreset),
    allowlistedDomains: [...settings.allowlistedDomains],
    customRules: settings.customRules,
    filterListUrls: settings.filterLists.filter((f) => f.enabled).map((f) => f.url),
  };
}

/**
 * Checks whether a hostname matches any domain (or parent domain) inside `allowlistedDomains`.
 *
 * @param  hostname
 *         Target page hostname (e.g. `news.example.com`).
 * @param  allowlistedDomains
 *         Configured exception domains (e.g. `['example.com']`).
 * @returns `true` if filtering is paused for `hostname`.
 */
export function isHostnameAllowlisted(
  hostname: string,
  allowlistedDomains: string[]
): boolean {
  const norm = hostname.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!norm) return false;
  return allowlistedDomains.some((dom) => {
    const clean = dom.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
    return Boolean(clean) && (norm === clean || norm.endsWith(`.${clean}`));
  });
}

/**
 * Registers the persistence handler invoked when quick toolbar controls modify browser settings.
 *
 * @param  saver
 *         Async persistence callback bound during plugin activation, or `null` on teardown.
 */
export function bindBrowserSettingsSaver(
  saver: ((next: BrowserPluginSettings) => Promise<void>) | null
): void {
  activeSaver = saver;
}

/**
 * Applies partial updates to {@link browserState.settings} and persists via the bound saver.
 *
 * @param  next
 *         Updated complete {@link BrowserPluginSettings}.
 */
export async function applyAndPersistBrowserSettings(
  next: BrowserPluginSettings
): Promise<void> {
  browserState.settings = normalizeBrowserSettings(
    next as unknown as Record<string, unknown>
  );
  if (activeSaver) {
    await activeSaver(browserState.settings);
  }
}

/**
 * Shared reactive state singleton for the Built-in Browser virtual tab.
 */
export const browserState: BrowserSharedState = reactive({
  currentUrl: DEFAULT_BROWSER_URL,
  navigationNonce: 0,
  shieldVersion: 0,
  shieldStats: createEmptyShieldStats(),
  engineConfigured: false,
  settings: getDefaultBrowserSettings(),
});

/**
 * Normalizes raw omnibox or provider input into a safe `http://` or `https://` URL.
 *
 * - Empty input resolves to the configured homepage (`DEFAULT_BROWSER_URL` fallback).
 * - Dangerous schemes (`javascript:`, `file:`, `data:`, `tauri:`, etc.) are strictly rejected.
 * - Bare hostnames (e.g. `github.com`) normalize to `https://github.com`.
 * - Localhost/loopback addresses (e.g. `localhost:3000`) normalize to `http://localhost:3000`.
 * - Free-form search terms redirect to the configured {@link SearchEngineId}.
 *
 * @param  rawInput
 *         Raw URL or search query entered by the user or passed by a plugin provider call.
 * @param  overrides
 *         Optional homepage and search engine overrides (defaults to {@link browserState.settings}).
 * @returns {@link NormalizedUrlResult} indicating either a safe URL or a rejection reason.
 */
export function normalizeBrowserInput(
  rawInput: string,
  overrides?: Pick<BrowserPluginSettings, 'homepage' | 'searchEngine'>
): NormalizedUrlResult {
  const effectiveHomepage =
    overrides?.homepage?.trim() || browserState.settings.homepage || DEFAULT_BROWSER_URL;
  const effectiveEngine =
    overrides?.searchEngine || browserState.settings.searchEngine || 'duckduckgo';

  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) {
    return { ok: true, url: effectiveHomepage };
  }

  if (BLOCKED_SCHEME_PATTERN.test(trimmed)) {
    return {
      ok: false,
      reason: 'Blocked URL scheme. Only http:// and https:// addresses are permitted.',
    };
  }

  let candidate: string;
  if (EXPLICIT_HTTP_PATTERN.test(trimmed)) {
    candidate = trimmed;
  } else if (OTHER_SCHEME_PATTERN.test(trimmed)) {
    return {
      ok: false,
      reason: 'Unsupported URL scheme. Only http:// and https:// addresses are permitted.',
    };
  } else if (!/\s/.test(trimmed) && LOCALHOST_HOST_PATTERN.test(trimmed)) {
    candidate = `http://${trimmed}`;
  } else if (!/\s/.test(trimmed) && DOMAIN_OR_IP_PATTERN.test(trimmed)) {
    candidate = `https://${trimmed}`;
  } else {
    const engineBuilder = SEARCH_ENGINE_URLS[effectiveEngine] || SEARCH_ENGINE_URLS.duckduckgo;
    candidate = engineBuilder(trimmed);
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        ok: false,
        reason: `Disallowed URL protocol "${parsed.protocol}". Only http:// and https:// are permitted.`,
      };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return {
      ok: false,
      reason: 'Invalid URL format.',
    };
  }
}

/**
 * Derives a deterministic, Rust-safe embedded browser session ID (`[A-Za-z0-9_-]{1,64}`)
 * from a workspace tab path.
 *
 * @param  tabPath
 *         Virtual tab path (e.g. `vs-view://builtin.browser/web`).
 * @returns Validated ASCII session identifier accepted by Tauri's `browser_*` commands.
 */
export function deriveBrowserSessionId(tabPath: string): string {
  const cleaned = tabPath
    .replace(/^vs-view:\/\//i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || 'main-web';
}

/**
 * Formats a concise workspace tab title from a navigated `http(s)` URL.
 *
 * @param  url
 *         Active `http://` or `https://` URL.
 * @param  fallbackTitle
 *         Fallback title used when the hostname cannot be extracted.
 * @returns Hostname-based tab label (e.g. `github.com`).
 */
export function formatBrowserTabTitle(url: string, fallbackTitle: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, '');
    return host || fallbackTitle;
  } catch {
    return fallbackTitle;
  }
}

/**
 * Validates `rawInput` and updates {@link browserState} to trigger navigation inside the
 * active `BrowserTabView` instance.
 *
 * @param  rawInput
 *         Target URL or search query.
 * @returns {@link NormalizedUrlResult} describing the validated URL or blocking reason.
 */
export function requestBrowserUrl(rawInput: string): NormalizedUrlResult {
  const result = normalizeBrowserInput(rawInput);
  if (result.ok && result.url) {
    browserState.currentUrl = result.url;
    browserState.navigationNonce += 1;
  }
  return result;
}

/**
 * Resets shared browser navigation and configuration state on plugin teardown.
 */
export function resetBrowserState(): void {
  activeSaver = null;
  browserState.settings = getDefaultBrowserSettings();
  browserState.currentUrl = DEFAULT_BROWSER_URL;
  browserState.navigationNonce = 0;
  browserState.shieldVersion = 0;
  browserState.shieldStats = createEmptyShieldStats();
  browserState.engineConfigured = false;
}
