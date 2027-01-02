import { defineAsyncComponent } from 'vue';
import { Globe } from 'lucide-vue-next';
import {
  closeAllEmbeddedBrowsers,
  useTabsStore,
  type BuiltinPluginContext,
  type BuiltinPluginDefinition,
} from '../../core';
import {
  bindBrowserSettingsSaver,
  BROWSER_TAB_PATH,
  BROWSER_VIEW_ID,
  browserState,
  DEFAULT_BROWSER_URL,
  formatBrowserTabTitle,
  normalizeBrowserSettings,
  requestBrowserUrl,
  resetBrowserState,
} from './browserState';

/**
 * Lazy-loaded Embedded Browser virtual tab view component.
 */
const AsyncBrowserTabView = defineAsyncComponent(() => import('./BrowserTabView.vue'));

/**
 * Lazy-loaded Built-in Browser Settings page component.
 */
const AsyncBrowserSettingsView = defineAsyncComponent(() => import('./BrowserSettingsView.vue'));

/**
 * Payload accepted by the `web.browser` shared provider methods.
 */
export interface OpenBrowserUrlPayload {
  /** Target `http://` or `https://` URL (or search query) to open. */
  url?: string;
}

/**
 * Response returned by `web.browser.openUrl` and `web.browser.openExternalLink`.
 */
export interface OpenBrowserUrlResult {
  /** Indicates the request completed without validation errors. */
  ok: true;
  /** Whether the link was opened in the Built-in Browser (`false` delegates to OS browser). */
  handled?: boolean;
  /** Normalized `http://` or `https://` URL navigated to when handled. */
  url?: string;
}

/**
 * Built-in Embedded Browser plugin (`builtin.browser`).
 *
 * Registers:
 * - Slot 2 (`VirtualTabSlot`): `'web'` interactive browser tab backed by Tauri v2's
 *   unprivileged native child webview (with EasyList / EasyPrivacy / Popup Shield) on desktop
 *   and an external browser launcher fallback on mobile/web runtimes.
 * - Slot 4 (`RibbonActionSlot`): Left dock Globe button to open or focus the browser tab.
 * - Settings page (`BrowserSettingsView`): Homepage, search engine, Ad/Tracker Shield,
 *   custom filter rules, allowlisted domains, incognito mode, and User-Agent presets.
 * - Global Command (`Ctrl+Shift+O`): Open or focus the Embedded Browser.
 * - Shared Provider (`web.browser` -> `openUrl`, `openExternalLink`).
 */
export const browserBuiltinPlugin: BuiltinPluginDefinition = {
  id: 'builtin.browser',
  nameKey: 'builtin.browser.name',
  descKey: 'builtin.browser.desc',
  version: '1.0.0',
  defaultEnabled: true,
  settingsComponent: AsyncBrowserSettingsView,
  providers: {
    export: [
      {
        id: 'web.browser',
        label: 'Open Vault Built-in Browser',
        description: 'Opens http(s) links inside an integrated Open Vault workspace tab.',
        methods: ['openUrl', 'openExternalLink'],
      },
    ],
  },
  activate(ctx: BuiltinPluginContext) {
    const initialSettings = normalizeBrowserSettings(ctx.getData());
    browserState.settings = initialSettings;
    browserState.currentUrl = initialSettings.homepage || DEFAULT_BROWSER_URL;

    bindBrowserSettingsSaver(async (next) => {
      await ctx.saveData(next as unknown as Record<string, unknown>);
    });

    // Defer native WebKit adblock filter compilation until the user actually opens a Browser tab
    // so note-taking sessions incur zero idle browser-shield memory overhead.
    browserState.engineConfigured = false;

    /**
     * Opens the Built-in Browser virtual tab, optionally navigating to `rawUrl`.
     * When `rawUrl` is omitted and the browser tab is already open, focuses it without
     * overwriting the user's current page.
     */
    const openBrowserUrl = (rawUrl?: string): OpenBrowserUrlResult | null => {
      const tabs = useTabsStore();
      const alreadyOpen = tabs.openTabs.some((t) => t.path === BROWSER_TAB_PATH);

      if (rawUrl === undefined && alreadyOpen) {
        ctx.openVirtualTab(BROWSER_VIEW_ID);
        return { ok: true, handled: true, url: browserState.currentUrl };
      }

      const targetInput =
        rawUrl ?? (browserState.settings.homepage || DEFAULT_BROWSER_URL);
      const normalized = requestBrowserUrl(targetInput);
      if (!normalized.ok || !normalized.url) {
        ctx.notify({
          level: 'warning',
          title: ctx.t('builtin.browser.name'),
          message: normalized.reason || 'Blocked URL.',
        });
        return null;
      }

      const tabTitle = formatBrowserTabTitle(normalized.url, ctx.t('builtin.browser.name'));
      ctx.openVirtualTab(BROWSER_VIEW_ID, tabTitle);
      return { ok: true, handled: true, url: normalized.url };
    };

    const parsePayloadUrl = (payload: unknown): string =>
      typeof payload === 'string'
        ? payload
        : payload && typeof payload === 'object' && 'url' in payload
          ? String((payload as OpenBrowserUrlPayload).url ?? '')
          : '';

    ctx.registerVirtualTab({
      viewId: BROWSER_VIEW_ID,
      title: ctx.t('builtin.browser.name'),
      icon: Globe,
      component: AsyncBrowserTabView,
    });

    ctx.registerRibbonAction({
      id: 'open-web',
      side: 'left',
      label: () => ctx.t('builtin.browser.name'),
      icon: Globe,
      order: 40,
      onClick: () => {
        openBrowserUrl();
      },
    });

    ctx.registerCommand({
      id: 'open-browser',
      title: () => ctx.t('builtin.browser.name'),
      shortcut: 'Ctrl+Shift+O',
      run: () => {
        openBrowserUrl();
      },
    });

    ctx.registerProvider({
      id: 'web.browser',
      label: 'Open Vault Built-in Browser',
      description: 'Opens http(s) links inside an integrated Open Vault workspace tab.',
      methods: {
        openUrl: async (payload: unknown): Promise<OpenBrowserUrlResult> => {
          const rawUrl = parsePayloadUrl(payload);
          const normalized = requestBrowserUrl(
            rawUrl || browserState.settings.homepage || DEFAULT_BROWSER_URL
          );
          if (!normalized.ok || !normalized.url) {
            throw new Error(normalized.reason || 'Blocked URL.');
          }

          const tabTitle = formatBrowserTabTitle(normalized.url, ctx.t('builtin.browser.name'));
          ctx.openVirtualTab(BROWSER_VIEW_ID, tabTitle);
          return { ok: true, handled: true, url: normalized.url };
        },
        openExternalLink: async (payload: unknown): Promise<OpenBrowserUrlResult> => {
          if (!browserState.settings.openExternalLinks) {
            return { ok: true, handled: false };
          }
          const rawUrl = parsePayloadUrl(payload);
          const normalized = requestBrowserUrl(
            rawUrl || browserState.settings.homepage || DEFAULT_BROWSER_URL
          );
          if (!normalized.ok || !normalized.url) {
            throw new Error(normalized.reason || 'Blocked URL.');
          }

          const tabTitle = formatBrowserTabTitle(normalized.url, ctx.t('builtin.browser.name'));
          ctx.openVirtualTab(BROWSER_VIEW_ID, tabTitle);
          return { ok: true, handled: true, url: normalized.url };
        },
      },
    });

    return async () => {
      ctx.closeVirtualTab(BROWSER_VIEW_ID);
      resetBrowserState();
      await closeAllEmbeddedBrowsers();
    };
  },
};
