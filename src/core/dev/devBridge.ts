import { commandRegistry, resolveCommandText } from '../kernel/commandRegistry';
import { getTauriInternals } from '../platform/capabilities';
import { ALL_PLUGIN_PERMISSIONS } from '../sandbox/permissions';
import { usePluginsStore } from '../stores/plugins.store';
import { useShellStore } from '../stores/shell.store';
import { useTabsStore } from '../stores/tabs.store';
import { useThemeStore } from '../stores/theme.store';
import { useVaultStore } from '../stores/vault.store';
import type {
  AppLanguage,
  AppearanceModePreference,
  InstalledPluginRecord,
  PluginPermission,
  SettingsTabId,
} from '../types';
import {
  captureDevScreenshot,
  type CaptureDevScreenshotOptions,
  type DevScreenshotResult,
} from './captureScreenshot';

export { captureDevScreenshot, type CaptureDevScreenshotOptions, type DevScreenshotResult };

interface DevRpcEventDetail {
  reqId?: number;
  action: string;
  args?: Record<string, unknown>;
}

function serializePluginSummary(p: InstalledPluginRecord) {
  return {
    id: p.manifest.id,
    name: p.manifest.name,
    version: p.manifest.version,
    author: p.manifest.author,
    enabled: p.enabled,
    status: p.status,
    grantedPermissions: [...p.grantedPermissions],
    requiredPermissions: [...p.manifest.permissions.required],
    optionalPermissions: [...(p.manifest.permissions.optional ?? [])],
    errorMessage: p.errorMessage ?? null,
  };
}

function normalizePermissionList(raw: unknown): PluginPermission[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<string>(ALL_PLUGIN_PERMISSIONS);
  const out: PluginPermission[] = [];
  for (const item of raw) {
    const s = String(item ?? '').trim();
    if (valid.has(s) && !out.includes(s as PluginPermission)) {
      out.push(s as PluginPermission);
    }
  }
  return out;
}

/**
 * Installs the single-window Developer CLI RPC bridge (`vaultshell:dev-rpc` / `openvault:dev-rpc`)
 * allowing the native CLI to inspect state, hot-reload plugins/themes, execute commands,
 * and capture screenshots whenever Developer CLI Mode is enabled.
 *
 * @returns Cleanup function removing all DOM event listeners.
 */
export function installDevInspectionBridge(): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const vault = useVaultStore();
  const pluginsStore = usePluginsStore();
  const shell = useShellStore();
  const tabs = useTabsStore();
  const theme = useThemeStore();

  async function dispatchAction(
    action: string,
    args: Record<string, unknown> = {}
  ): Promise<unknown> {
    switch (action) {
      case 'screenshot':
        return captureDevScreenshot({
          targetWindow: typeof args.window === 'string' ? args.window : undefined,
          fullDocument: Boolean(args.fullDocument),
          tag: typeof args.tag === 'string' ? args.tag : undefined,
          outPath: typeof args.outPath === 'string' ? args.outPath : undefined,
          silent: args.silent !== false,
        });
      case 'getState':
        return {
          hasVault: Boolean(vault.session),
          vaultName: vault.session?.name ?? null,
          vaultPath: vault.session?.locationLabel ?? null,
          activeTab: tabs.activeTabPath,
          openTabs: tabs.openTabs.map((t) => t.path),
          baseMode: theme.effectiveBaseMode,
          activeThemeId: theme.appearance.activeThemeId,
          sidebarOpen: shell.sidebarOpen,
          rightSidebarOpen: shell.rightSidebarOpen,
          commandPaletteOpen: shell.commandPaletteOpen,
          settingsOpen: shell.settingsOpen,
          pluginCount: pluginsStore.externalPlugins.length,
          activePluginCount: pluginsStore.activeExternalPlugins.length,
          builtinCount: pluginsStore.builtinPlugins.length,
        };
      case 'listPlugins': {
        if (!vault.session) throw new Error('No Vault is currently open.');
        return pluginsStore.externalPlugins.map(serializePluginSummary);
      }
      case 'pluginReload': {
        const pluginId =
          typeof args.pluginId === 'string' && args.pluginId.trim()
            ? args.pluginId.trim()
            : undefined;
        const updated = await vault.devReloadPlugins(pluginId);
        return Array.isArray(updated)
          ? updated.map(serializePluginSummary)
          : serializePluginSummary(updated);
      }
      case 'pluginInstallBundle': {
        const manifestRaw = String(args.manifestRaw ?? '');
        const mainJs = String(args.mainJs ?? '');
        const stylesCss = typeof args.stylesCss === 'string' ? args.stylesCss : undefined;
        const rec = await vault.devInstallPluginBundle({
          manifestRaw,
          mainJs,
          stylesCss,
          enable: Boolean(args.enable),
          grantRequired: Boolean(args.grantRequired),
          grantPermissions: normalizePermissionList(args.grantPermissions),
        });
        return serializePluginSummary(rec);
      }
      case 'pluginSetEnabled': {
        const pluginId = String(args.pluginId ?? '').trim();
        if (!pluginId) throw new Error('Missing pluginId');
        const rec = await vault.devSetPluginEnabled({
          pluginId,
          enabled: Boolean(args.enabled),
          grantRequired: Boolean(args.grantRequired),
          grantPermissions: normalizePermissionList(args.grantPermissions),
        });
        return serializePluginSummary(rec);
      }
      case 'themeReload': {
        await vault.rescanAppearance();
        return {
          activeThemeId: theme.appearance.activeThemeId,
          baseMode: theme.effectiveBaseMode,
          themes: theme.installedThemes.map((t) => ({
            id: t.id,
            name: t.name,
            version: t.version,
          })),
          snippets: theme.installedSnippets.map((s) => ({
            id: s.id,
            name: s.name,
            enabled: s.enabled,
          })),
        };
      }
      case 'listCommands':
        return vault.allCommands.map((c) => ({
          id: c.id,
          title: resolveCommandText(c.title),
          category: resolveCommandText(c.category),
          shortcut: commandRegistry.getEffectiveShortcut(c) ?? null,
          source: c.source,
        }));
      case 'runCommand': {
        const id = String(args.id ?? '').trim();
        const cmd = vault.allCommands.find((c) => c.id === id);
        if (!cmd) throw new Error(`Command not found: '${id}'`);
        await cmd.run();
        return { id: cmd.id, title: resolveCommandText(cmd.title) };
      }
      case 'openVaultPath': {
        const rootPath = String(args.path ?? '').trim();
        if (!rootPath) throw new Error('Missing args.path for openVaultPath');
        const name =
          (typeof args.name === 'string' && args.name.trim()) ||
          rootPath.split(/[\\/]/).filter(Boolean).pop() ||
          'Vault';
        await vault.reopenVault({
          id: `tauri:${rootPath}`,
          name,
          adapterKind: 'tauri-rust',
          locationLabel: rootPath,
          lastOpenedAt: Date.now(),
        });
        return { rootPath, name };
      }
      case 'closeVault': {
        if (args.force) {
          for (const tab of [...tabs.openTabs]) {
            tab.isDirty = false;
          }
        }
        await vault.closeVault();
        return true;
      }
      case 'openFile': {
        const relPath = String(args.path ?? '').trim();
        if (!relPath) throw new Error('Missing args.path for openFile');
        await vault.openFile(relPath);
        return relPath;
      }
      case 'setMarkdownMode': {
        const mode = args.mode === 'write' || args.mode === 'split' ? args.mode : 'read';
        const target = tabs.activeTab;
        if (target) target.mdMode = mode;
        return mode;
      }
      case 'setBaseMode': {
        const mode: AppearanceModePreference =
          args.mode === 'light' || args.mode === 'auto' ? args.mode : 'dark';
        await vault.setBaseMode(mode);
        return mode;
      }
      case 'setActiveTheme': {
        const themeId = String(args.themeId ?? 'default');
        await vault.setActiveTheme(themeId);
        return themeId;
      }
      case 'setLanguage': {
        const lang: AppLanguage = args.lang === 'en' ? 'en' : 'vi';
        await vault.setLanguage(lang);
        return lang;
      }
      case 'setCommandPalette': {
        shell.commandPaletteOpen = Boolean(args.open);
        return shell.commandPaletteOpen;
      }
      case 'openSettings': {
        const tab = (typeof args.tab === 'string' ? args.tab : 'general') as SettingsTabId;
        shell.openSettings(tab);
        return tab;
      }
      case 'closeSettings': {
        shell.closeSettings();
        return true;
      }
      case 'setSidebars': {
        if (typeof args.left === 'boolean') shell.sidebarOpen = args.left;
        if (typeof args.right === 'boolean') shell.rightSidebarOpen = args.right;
        return { left: shell.sidebarOpen, right: shell.rightSidebarOpen };
      }
      case 'clickSelector': {
        const selector = String(args.selector ?? '');
        const el = selector ? document.querySelector<HTMLElement>(selector) : null;
        if (!el) throw new Error(`Selector not found: ${selector}`);
        el.click();
        return true;
      }
      case 'scrollSelector': {
        const selector = String(args.selector ?? '');
        const el = selector ? document.querySelector<HTMLElement>(selector) : null;
        if (!el) throw new Error(`Selector not found: ${selector}`);
        const top =
          args.position === 'bottom'
            ? el.scrollHeight
            : typeof args.top === 'number'
              ? args.top
              : 0;
        el.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
        return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight };
      }
      default:
        throw new Error(`Unknown dev action: ${action}`);
    }
  }

  function onDevRpcEvent(event: Event): void {
    const custom = event as CustomEvent<DevRpcEventDetail>;
    const detail = custom.detail;
    if (!detail || typeof detail.action !== 'string') return;
    const reqId = typeof detail.reqId === 'number' ? detail.reqId : null;
    const tauri = getTauriInternals();

    void dispatchAction(detail.action, detail.args ?? {})
      .then((result) => {
        if (reqId !== null && tauri) {
          void tauri.invoke('dev_rpc_reply', {
            reqId,
            ok: true,
            result: result === undefined ? null : result,
            error: null,
          });
        }
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        if (reqId !== null && tauri) {
          void tauri.invoke('dev_rpc_reply', {
            reqId,
            ok: false,
            result: null,
            error: message,
          });
        } else {
          console.error('[open-vault-dev] action failed:', detail.action, err);
        }
      });
  }

  window.addEventListener('vaultshell:dev-rpc', onDevRpcEvent);
  window.addEventListener('vaultshell:dev-action', onDevRpcEvent);
  window.addEventListener('openvault:dev-rpc', onDevRpcEvent);

  return () => {
    window.removeEventListener('vaultshell:dev-rpc', onDevRpcEvent);
    window.removeEventListener('vaultshell:dev-action', onDevRpcEvent);
    window.removeEventListener('openvault:dev-rpc', onDevRpcEvent);
  };
}
