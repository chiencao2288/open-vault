import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CommandRegistry,
  formatKeyboardEventShortcut,
  normalizeShortcutString,
  parseShortcutString,
  resolveCommandText,
} from './commandRegistry';
import { eventBus } from './eventBus';
import { resolvePluginIcon } from './pluginIcons';
import { PluginKernel } from './pluginKernel';
import { ProviderBroker } from './providerBroker';
import { SlotRegistry, slotRegistry } from './slotRegistry';
import { commandRegistry } from './commandRegistry';
import { providerBroker } from './providerBroker';
import type { OpenTab } from '../types';

function makeTab(name: string, kind: OpenTab['kind'] = 'markdown'): OpenTab {
  return {
    path: name,
    name,
    kind,
    content: '',
    savedContent: '',
    size: 0,
    lastModified: 0,
    isDirty: false,
    mdMode: 'split',
  };
}

// ============================================================================
// SlotRegistry Tests
// ============================================================================

test('SlotRegistry lets External FileViewer (priority >= 100) override Built-in (priority 0..50)', () => {
  const registry = new SlotRegistry();

  registry.registerFileViewer({
    id: 'builtin.markdown:viewer',
    pluginId: 'builtin.markdown',
    pluginName: 'Markdown',
    label: 'Built-in Markdown',
    extensions: ['.md', '.markdown'],
    priority: 20,
  });

  const mdTab = makeTab('notes/readme.md');
  assert.equal(registry.resolveFileViewer(mdTab)?.pluginId, 'builtin.markdown');
  assert.equal(registry.hasExternalFileViewerForFilename('notes/readme.md'), false);

  const extDisposable = registry.registerFileViewer({
    id: 'ext.md-pro:viewer',
    pluginId: 'ext.md-pro',
    pluginName: 'Markdown Pro',
    label: 'Markdown Pro Viewer',
    extensions: ['MD'],
    priority: 100,
  });

  assert.equal(registry.resolveFileViewer(mdTab)?.pluginId, 'ext.md-pro');
  assert.equal(registry.hasExternalFileViewerForFilename('notes/readme.md'), true);
  assert.equal(registry.getExternalFileViewers().length, 1);

  // Disposing external viewer falls back seamlessly to built-in
  extDisposable.dispose();
  assert.equal(registry.resolveFileViewer(mdTab)?.pluginId, 'builtin.markdown');
  assert.equal(registry.hasExternalFileViewerForFilename('notes/readme.md'), false);
});

test('SlotRegistry.unregisterByPlugin purges all 6 slots owned by a plugin cleanly', () => {
  const registry = new SlotRegistry();

  registry.registerFileViewer({
    id: 'p1:fv',
    pluginId: 'p1',
    pluginName: 'P1',
    label: 'P1 Viewer',
    extensions: ['.foo'],
    priority: 100,
  });
  registry.registerVirtualTab({
    id: 'p1:tab',
    pluginId: 'p1',
    pluginName: 'P1',
    viewId: 'tab',
    title: 'P1 Tab',
  });
  registry.registerSidebarPanel({
    id: 'p1:side',
    pluginId: 'p1',
    side: 'right',
    title: 'P1 Panel',
    order: 50,
  });
  registry.registerRibbonAction({
    id: 'p1:rib',
    pluginId: 'p1',
    side: 'left',
    label: 'P1 Ribbon',
    order: 50,
    onClick: () => {},
  });
  registry.registerActionBarItem({
    id: 'p1:ab',
    pluginId: 'p1',
    align: 'right',
    priority: 50,
    label: 'P1 Action',
    extensions: ['.foo'],
  });
  registry.registerStatusBarItem({
    id: 'p1:sb',
    pluginId: 'p1',
    align: 'left',
    priority: 50,
    label: 'P1 Status',
  });

  // Register a second plugin to confirm isolation
  registry.registerStatusBarItem({
    id: 'p2:sb',
    pluginId: 'p2',
    align: 'left',
    priority: 60,
    label: 'P2 Status',
  });

  assert.equal(registry.getActionBarItemsForTab(makeTab('a.foo', 'text')).length, 1);
  assert.equal(registry.getActionBarItemsForTab(makeTab('a.md', 'markdown')).length, 0);

  registry.unregisterByPlugin('p1');

  assert.equal(registry.fileViewers.value.length, 0);
  assert.equal(registry.virtualTabs.value.length, 0);
  assert.equal(registry.sidebarPanels.value.length, 0);
  assert.equal(registry.ribbonActions.value.length, 0);
  assert.equal(registry.actionBarItems.value.length, 0);
  assert.equal(registry.statusBarItems.value.length, 1);
  assert.equal(registry.statusBarItems.value[0].pluginId, 'p2');
});

// ============================================================================
// ProviderBroker Tests
// ============================================================================

test('ProviderBroker enforces structured-clone isolation across provider calls', async () => {
  const broker = new ProviderBroker();
  const providerInternalSecret = { nested: { apiKey: 'sk-live-secret' } };

  broker.registerProvider({
    ownerPluginId: 'openai-provider',
    ownerName: 'OpenAI Provider',
    providerId: 'ai.chat',
    label: 'OpenAI GPT',
    methods: ['complete'],
    invoke: async (_method, payload) => {
      // Mutate received payload inside provider; caller's object must remain untouched
      const req = payload as { prompt: string; meta: { tag: string } };
      req.meta.tag = 'mutated-by-provider';
      return {
        reply: `Echo: ${req.prompt}`,
        state: providerInternalSecret,
      };
    },
  });

  broker.registerConsumerRequests('ai-assistant', [
    { slot: 'llm', providerId: 'ai.chat', label: 'AI Model', required: true },
  ]);
  broker.setBinding('ai-assistant', 'llm', 'openai-provider:ai.chat');

  const callerInput = { prompt: 'Hello', meta: { tag: 'original' } };
  const result = await broker.callProvider<{
    reply: string;
    state: { nested: { apiKey: string } };
  }>('ai-assistant', 'llm', 'complete', callerInput);

  assert.equal(result.reply, 'Echo: Hello');
  // Input mutation in provider must NOT affect caller object
  assert.equal(callerInput.meta.tag, 'original');
  // Output mutation in consumer must NOT mutate provider internal object
  result.state.nested.apiKey = 'tampered';
  assert.equal(providerInternalSecret.nested.apiKey, 'sk-live-secret');
});

test('ProviderBroker rejects undeclared slots, unbound slots, and cleans up on deactivation', async () => {
  const broker = new ProviderBroker();

  broker.registerProvider({
    ownerPluginId: 'local-llm',
    ownerName: 'Local LLM',
    providerId: 'ai.chat',
    label: 'Ollama',
    methods: ['complete'],
    invoke: async () => ({ text: 'ok' }),
  });

  broker.registerConsumerRequests('summarizer', [
    { slot: 'llm', providerId: 'ai.chat', label: 'Summarizer Model', required: true },
  ]);

  // Undeclared slot must throw
  await assert.rejects(
    () => broker.callProvider('summarizer', 'undeclared', 'complete', {}),
    /undeclared provider slot/i
  );

  // Unbound slot must throw
  await assert.rejects(
    () => broker.callProvider('summarizer', 'llm', 'complete', {}),
    /no provider is connected/i
  );

  // Bind and verify call succeeds
  broker.setBinding('summarizer', 'llm', 'local-llm:ai.chat');
  const okRes = await broker.callProvider<{ text: string }>('summarizer', 'llm', 'complete', {});
  assert.equal(okRes.text, 'ok');

  // Deactivate provider -> removed from catalog & subsequent calls fail
  broker.unregisterByPlugin('local-llm');
  assert.equal(broker.listExportedProviders('ai.chat').length, 0);
  await assert.rejects(
    () => broker.callProvider('summarizer', 'llm', 'complete', {}),
    /not currently active/i
  );
});

// ============================================================================
// CommandRegistry Tests
// ============================================================================

test('parseShortcutString parses modifiers and keys accurately', () => {
  assert.deepEqual(parseShortcutString('Ctrl+Shift+M'), {
    mod: true,
    shift: true,
    alt: false,
    key: 'm',
  });
  assert.deepEqual(parseShortcutString('Mod+K'), {
    mod: true,
    shift: false,
    alt: false,
    key: 'k',
  });
  assert.deepEqual(parseShortcutString('Alt+Space'), {
    mod: false,
    shift: false,
    alt: true,
    key: ' ',
  });
  assert.equal(parseShortcutString(''), null);
  assert.equal(parseShortcutString('Ctrl+Shift'), null);
});

test('CommandRegistry registers, resolves dynamic text, and disposes commands cleanly', () => {
  const registry = new CommandRegistry();
  let runs = 0;

  const handle = registry.register({
    id: 'demo:ping',
    title: () => 'Ping Action',
    category: 'Demo',
    shortcut: 'Ctrl+Shift+P',
    source: 'demo',
    run: () => {
      runs++;
    },
  });

  const cmd = registry.get('demo:ping');
  assert.ok(cmd);
  assert.equal(resolveCommandText(cmd.title), 'Ping Action');
  assert.equal(resolveCommandText(cmd.category), 'Demo');

  void cmd.run();
  assert.equal(runs, 1);

  handle.dispose();
  assert.equal(registry.get('demo:ping'), undefined);

  registry.register({
    id: 'demo:a',
    title: 'A',
    category: 'Demo',
    source: 'demo',
    run: () => {},
  });
  registry.register({
    id: 'other:b',
    title: 'B',
    category: 'Other',
    source: 'other',
    run: () => {},
  });
  registry.unregisterBySource('demo');
  assert.equal(registry.commands.value.length, 1);
  assert.equal(registry.commands.value[0].id, 'other:b');
});

import {
  readVaultConfigFile,
  VAULT_APP_CONFIG_PATH,
  VAULT_APPEARANCE_CONFIG_PATH,
  VAULT_LEGACY_CONFIG_PATH,
  VAULT_PLUGINS_CONFIG_PATH,
  VAULT_SHORTCUTS_CONFIG_PATH,
  writeShortcutsConfigFile,
} from './storageService';
import type { VaultFileSystemAdapter } from '../vault/types';

test('storageService splits config into modular .openvault/*.json files and auto-migrates legacy config.json', async () => {
  const files = new Map<string, string>();
  const mockAdapter: VaultFileSystemAdapter = {
    session: { id: 'test:vault', name: 'Test', adapterKind: 'tauri-rust', locationLabel: '/tmp/test' },
    async ensureVaultShellStructure() {},
    async listTree() { return []; },
    async readTextFile(p) {
      const val = files.get(p);
      if (val === undefined) throw new Error(`ENOENT: ${p}`);
      return val;
    },
    async readBinaryBytes() { return new Uint8Array(); },
    async readBinaryUrl() { return ''; },
    async readFileMeta() { return { size: 0, lastModified: 0 }; },
    async writeTextFile(p, c) { files.set(p, c); },
    async writeBinaryFile() {},
    async createFile(p, c = '') { files.set(p, c); },
    async createDirectory() {},
    async renameEntry(o) { return o; },
    async moveEntry(s) { return s; },
    async deleteEntry(p) { files.delete(p); },
    async exists(p) { return files.has(p); },
    async listDirectoryEntries() { return []; },
  };

  // 1. Legacy monolithic `.openvault/config.json` migrates cleanly to 4 modular files and is removed
  files.set(
    VAULT_LEGACY_CONFIG_PATH,
    JSON.stringify({
      version: 3,
      appearance: { baseMode: 'light', activeThemeId: 'nord', enabledSnippets: ['compact'] },
      systemPrefs: { language: 'en', autoSave: false, autoSaveDelayMs: 1200 },
      builtins: { 'builtin.browser': { enabled: true } },
      plugins: { 'notebook-sync': { enabled: true, grantedPermissions: ['vault:read'] } },
      shortcutOverrides: { 'core:save-active': 'Ctrl+Alt+S' },
    })
  );

  const migrated = await readVaultConfigFile(mockAdapter, 'vi');
  assert.equal(migrated.appearance.baseMode, 'light');
  assert.equal(migrated.appearance.activeThemeId, 'nord');
  assert.equal(migrated.systemPrefs.language, 'en');
  assert.equal(migrated.systemPrefs.autoSave, false);
  assert.equal(migrated.plugins['notebook-sync']?.enabled, true);
  assert.equal(migrated.shortcutOverrides?.['core:save-active'], 'Ctrl+Alt+S');

  assert.equal(files.has(VAULT_LEGACY_CONFIG_PATH), false);
  assert.equal(files.has(VAULT_APP_CONFIG_PATH), true);
  assert.equal(files.has(VAULT_APPEARANCE_CONFIG_PATH), true);
  assert.equal(files.has(VAULT_PLUGINS_CONFIG_PATH), true);
  assert.equal(files.has(VAULT_SHORTCUTS_CONFIG_PATH), true);

  // 2. Granular write updates only shortcuts.json without touching app.json
  const appBefore = files.get(VAULT_APP_CONFIG_PATH);
  await writeShortcutsConfigFile(mockAdapter, { 'core:open-settings': 'Ctrl+Shift+,' });
  assert.equal(files.get(VAULT_APP_CONFIG_PATH), appBefore);
  const reloaded = await readVaultConfigFile(mockAdapter, 'vi');
  assert.equal(reloaded.shortcutOverrides?.['core:open-settings'], 'Ctrl+Shift+,');
});

test('CommandRegistry customizes, clears, and resets command shortcut overrides', () => {
  const registry = new CommandRegistry();
  const cmd = {
    id: 'core:save-active',
    title: 'Save',
    category: 'File',
    shortcut: 'Ctrl+S',
    source: 'core',
    run: () => {},
  };
  registry.register(cmd);

  assert.equal(registry.getEffectiveShortcut(cmd), 'Ctrl+S');
  registry.setCommandShortcut('core:save-active', 'Ctrl+Shift+S');
  assert.equal(registry.getEffectiveShortcut(cmd), 'Ctrl+Shift+S');

  registry.setCommandShortcut('core:save-active', '');
  assert.equal(registry.getEffectiveShortcut(cmd), undefined);

  registry.resetShortcutOverrides();
  assert.equal(registry.getEffectiveShortcut(cmd), 'Ctrl+S');
});

test('ProviderBroker.invokeFirstExported invokes first active matching provider safely', async () => {
  const broker = new ProviderBroker();
  const none = await broker.invokeFirstExported('web.browser', 'openExternalLink', {
    url: 'https://example.com',
  });
  assert.equal(none.handled, false);

  broker.registerProvider({
    ownerPluginId: 'builtin.browser',
    ownerName: 'Browser',
    providerId: 'web.browser',
    label: 'Built-in Browser',
    methods: ['openUrl', 'openExternalLink'],
    invoke: async (method, payload) => {
      assert.equal(method, 'openExternalLink');
      return { ok: true, handled: true, url: (payload as { url: string }).url };
    },
  });

  const res = await broker.invokeFirstExported<{ ok: boolean; handled: boolean; url: string }>(
    'web.browser',
    'openExternalLink',
    { url: 'https://duckduckgo.com' }
  );
  assert.equal(res.handled, true);
  if (res.handled) {
    assert.equal(res.result.url, 'https://duckduckgo.com');
  }
});

// ============================================================================
// Shortcut Matching, Editable Guard, Normalization & Conflict Tests
// ============================================================================

test('parseShortcutString and normalizeShortcutString handle Plus key, aliases, and canonical order', () => {
  assert.deepEqual(parseShortcutString('Ctrl++'), {
    mod: true,
    shift: false,
    alt: false,
    key: '+',
  });
  assert.deepEqual(parseShortcutString('Ctrl+Plus'), {
    mod: true,
    shift: false,
    alt: false,
    key: '+',
  });
  assert.deepEqual(parseShortcutString('Ctrl+Esc'), {
    mod: true,
    shift: false,
    alt: false,
    key: 'escape',
  });
  assert.equal(normalizeShortcutString('shift+mod+k'), 'Ctrl+Shift+K');
  assert.equal(normalizeShortcutString('ctrl++'), 'Ctrl+Plus');
  assert.equal(
    formatKeyboardEventShortcut({
      key: '+',
      code: 'Equal',
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    } as KeyboardEvent),
    'Ctrl+Plus'
  );
});

test('CommandRegistry prevents hijacking editable inputs, respects recording/IME guards, and detects conflicts', () => {
  const registry = new CommandRegistry();
  let saveRuns = 0;
  let altRuns = 0;
  let shiftDigitRuns = 0;

  registry.register({
    id: 'core:save',
    title: 'Save',
    category: 'File',
    shortcut: 'Ctrl+S',
    source: 'core',
    run: () => {
      saveRuns++;
    },
  });
  registry.register({
    id: 'plugin:alt-p',
    title: 'Alt Action',
    category: 'Plugin',
    shortcut: 'Alt+P',
    source: 'ext',
    run: () => {
      altRuns++;
    },
  });
  registry.register({
    id: 'plugin:shift-1',
    title: 'Shift Digit',
    category: 'Plugin',
    shortcut: 'Ctrl+Shift+1',
    source: 'ext',
    run: () => {
      shiftDigitRuns++;
    },
  });

  // Conflict detection matches Mod+S against Ctrl+S while excluding self
  assert.equal(registry.findConflictingCommands('Mod+S').length, 1);
  assert.equal(registry.findConflictingCommands('Mod+S', 'core:save').length, 0);

  const makeEvent = (overrides: Partial<Omit<KeyboardEvent, 'target'>> & { target?: unknown }) => {
    let prevented = false;
    return {
      key: '',
      code: '',
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      isComposing: false,
      keyCode: 0,
      defaultPrevented: false,
      target: null,
      preventDefault() {
        prevented = true;
      },
      get wasPrevented() {
        return prevented;
      },
      ...overrides,
    } as unknown as KeyboardEvent & { wasPrevented: boolean };
  };

  // Recording mode blocks all global shortcuts
  registry.isRecordingShortcut.value = true;
  assert.equal(
    registry.matchAndRunShortcut(makeEvent({ key: 's', code: 'KeyS', ctrlKey: true })),
    false
  );
  assert.equal(saveRuns, 0);
  registry.isRecordingShortcut.value = false;

  // IME composition blocks shortcuts
  assert.equal(
    registry.matchAndRunShortcut(
      makeEvent({ key: 's', code: 'KeyS', ctrlKey: true, isComposing: true })
    ),
    false
  );
  assert.equal(saveRuns, 0);

  // Shifted digit matches via event.code fallback (`!` + `Digit1`)
  const shiftDigitEv = makeEvent({
    key: '!',
    code: 'Digit1',
    ctrlKey: true,
    shiftKey: true,
  });
  assert.equal(registry.matchAndRunShortcut(shiftDigitEv), true);
  assert.equal(shiftDigitRuns, 1);
  assert.equal(shiftDigitEv.wasPrevented, true);

  // Simulate editable element (`HTMLTextAreaElement`) in Node to verify input guard
  class MockHTMLElement {
    isContentEditable = false;
  }
  class MockTextArea extends MockHTMLElement {
    disabled = false;
    readOnly = false;
  }
  const origHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const origTextArea = (globalThis as Record<string, unknown>).HTMLTextAreaElement;
  const origInput = (globalThis as Record<string, unknown>).HTMLInputElement;
  (globalThis as Record<string, unknown>).HTMLElement = MockHTMLElement;
  (globalThis as Record<string, unknown>).HTMLTextAreaElement = MockTextArea;
  (globalThis as Record<string, unknown>).HTMLInputElement = class extends MockHTMLElement {};

  try {
    const textareaTarget = new MockTextArea();
    // Alt+P inside <textarea> must NOT fire global shortcut
    assert.equal(
      registry.matchAndRunShortcut(
        makeEvent({ key: 'p', code: 'KeyP', altKey: true, target: textareaTarget })
      ),
      false
    );
    assert.equal(altRuns, 0);

    // Ctrl+S inside <textarea> SHOULD still work cleanly
    assert.equal(
      registry.matchAndRunShortcut(
        makeEvent({ key: 's', code: 'KeyS', ctrlKey: true, target: textareaTarget })
      ),
      true
    );
    assert.equal(saveRuns, 1);
  } finally {
    (globalThis as Record<string, unknown>).HTMLElement = origHTMLElement;
    (globalThis as Record<string, unknown>).HTMLTextAreaElement = origTextArea;
    (globalThis as Record<string, unknown>).HTMLInputElement = origInput;
  }
});

// ============================================================================
// PluginKernel Lifecycle Race & Cleanup Tests
// ============================================================================

test('PluginKernel prevents rapid activate/deactivate races and closes owned virtual tabs on unload', async () => {
  const kernel = new PluginKernel();
  const closedVirtualTabs: string[] = [];

  kernel.bindHostBridge({
    getAdapter: () => null,
    getTree: () => [],
    listAllFiles: async () => [],
    refreshTree: async () => {},
    getActiveTab: () => null,
    openFile: async () => {},
    updateFileContent: () => {},
    saveFile: async () => {},
    openVirtualTab: () => {},
    closeVirtualTab: (pluginId, viewId) => {
      closedVirtualTabs.push(`${pluginId}:${viewId}`);
    },
    setVirtualTabTitle: () => {},
    notifyToast: () => {},
    showAlertDialog: async () => {},
    showConfirmDialog: async () => false,
    showPromptDialog: async () => null,
    showMenu: () => {},
    closeMenu: () => {},
    getPluginData: () => ({}),
    persistPluginData: async () => {},
    getThemeState: () => ({
      baseMode: 'dark',
      activeThemeId: 'default',
      tokens: {},
      wallpaperUrl: null,
    }),
    listThemes: () => [],
    setThemeMode: () => {},
    setActiveTheme: () => {},
    setPluginThemeTokens: () => {},
    setPluginWallpaper: () => {},
    clearPluginThemeOverrides: () => {},
    t: (key) => String(key),
    onRegistryChanged: () => {},
  });

  let releaseActivate!: () => void;
  let notifyStarted!: () => void;
  const activateGate = new Promise<void>((resolve) => {
    releaseActivate = resolve;
  });
  const startedActivate = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });

  let eventHits = 0;

  kernel.registerBuiltinDefinition({
    id: 'builtin.test-race',
    nameKey: 'builtin.explorer.name',
    descKey: 'builtin.explorer.desc',
    version: '1.0.0',
    defaultEnabled: false,
    async activate(ctx) {
      ctx.registerVirtualTab({ viewId: 'panel', title: 'Test Panel' });
      ctx.registerCommand({ id: 'ping', title: 'Ping', run: () => {} });
      ctx.registerStatusBarItem({ id: 'status', align: 'left', priority: 10, label: 'Ready' });
      ctx.onEvent('file:opened', () => {
        eventHits++;
      });
      notifyStarted();
      await activateGate;
    },
  });

  // Start slow activation, wait until it has registered slots mid-flight, then deactivate before it finishes
  const actPromise = kernel.activateBuiltin('builtin.test-race');
  await startedActivate;
  const deactPromise = kernel.deactivateBuiltin('builtin.test-race');
  releaseActivate();
  await Promise.all([actPromise, deactPromise]);

  // Everything registered by the superseded activation MUST be purged, virtual tab closed, and event listener unsubscribed
  eventBus.emit('file:opened', { path: 'test.md' });
  assert.equal(eventHits, 0);
  assert.equal(slotRegistry.virtualTabs.value.some((v) => v.pluginId === 'builtin.test-race'), false);
  assert.equal(slotRegistry.statusBarItems.value.some((s) => s.pluginId === 'builtin.test-race'), false);
  assert.equal(commandRegistry.commands.value.some((c) => c.source === 'builtin.test-race'), false);
  assert.equal(providerBroker.listExportedProviders().some((p) => p.ownerPluginId === 'builtin.test-race'), false);
  assert.equal(closedVirtualTabs.includes('builtin.test-race:panel'), true);
});

// ============================================================================
// External Plugin SDK Tests (net.stream, settings messaging, openSettings)
// ============================================================================

interface MockSandboxHarness {
  sendRpc: (method: string, ...args: unknown[]) => Promise<unknown>;
  events: Array<{ name: string; payload: unknown }>;
  restore: () => void;
}

function installMockSandboxDom(fetchImpl?: typeof globalThis.fetch): MockSandboxHarness {
  const listeners = new Set<(ev: MessageEvent) => void>();
  const events: Array<{ name: string; payload: unknown }> = [];
  const pendingRpc = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let rpcSeq = 0;
  let capturedNonce = '';

  const fakeContentWindow = {
    postMessage(msg: {
      channel?: string;
      nonce?: string;
      kind?: string;
      id?: number;
      ok?: boolean;
      result?: unknown;
      error?: string;
      name?: string;
      payload?: unknown;
    }) {
      if (!msg || msg.channel !== 'vs-plugin-rpc') return;
      if (msg.kind === 'res' && typeof msg.id === 'number') {
        const entry = pendingRpc.get(msg.id);
        if (!entry) return;
        pendingRpc.delete(msg.id);
        if (msg.ok) entry.resolve(msg.result);
        else entry.reject(new Error(msg.error || 'RPC error'));
      } else if (msg.kind === 'event') {
        events.push({ name: String(msg.name), payload: msg.payload });
        if (msg.name === '__deactivate') {
          const p = msg.payload as { replyId?: string };
          queueMicrotask(() => {
            for (const fn of Array.from(listeners)) {
              fn({
                source: fakeContentWindow,
                data: {
                  channel: 'vs-plugin-rpc',
                  nonce: capturedNonce,
                  kind: 'req',
                  id: 0,
                  method: '__deactivated',
                  args: [p?.replyId || ''],
                },
              } as unknown as MessageEvent);
            }
          });
        }
      }
    },
  };

  const fakeIframe = {
    style: { cssText: '' },
    contentWindow: fakeContentWindow,
    setAttribute() {},
    remove() {},
    set srcdoc(html: string) {
      const m = /const NONCE = "([^"]+)";/.exec(html);
      if (m) capturedNonce = m[1];
      queueMicrotask(() => {
        for (const fn of Array.from(listeners)) {
          fn({
            source: fakeContentWindow,
            data: {
              channel: 'vs-plugin-rpc',
              nonce: capturedNonce,
              kind: 'req',
              id: 0,
              method: '__ready',
              args: [],
            },
          } as unknown as MessageEvent);
        }
      });
    },
  };

  const origWindow = (globalThis as Record<string, unknown>).window;
  const origDocument = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).window = {
    fetch: fetchImpl ?? globalThis.fetch,
    addEventListener(type: string, fn: (ev: MessageEvent) => void) {
      if (type === 'message') listeners.add(fn);
    },
    removeEventListener(type: string, fn: (ev: MessageEvent) => void) {
      if (type === 'message') listeners.delete(fn);
    },
  };
  (globalThis as Record<string, unknown>).document = {
    createElement() {
      return fakeIframe;
    },
    body: { appendChild() {} },
  };

  return {
    events,
    sendRpc(method: string, ...args: unknown[]) {
      const id = ++rpcSeq;
      return new Promise((resolve, reject) => {
        pendingRpc.set(id, { resolve, reject });
        for (const fn of Array.from(listeners)) {
          fn({
            source: fakeContentWindow,
            data: {
              channel: 'vs-plugin-rpc',
              nonce: capturedNonce,
              kind: 'req',
              id,
              method,
              args,
            },
          } as unknown as MessageEvent);
        }
      });
    },
    restore() {
      (globalThis as Record<string, unknown>).window = origWindow;
      (globalThis as Record<string, unknown>).document = origDocument;
    },
  };
}

function makeTestBridge(overrides: Partial<Parameters<PluginKernel['bindHostBridge']>[0]> = {}) {
  return {
    getAdapter: () => null,
    getTree: () => [],
    listAllFiles: async () => [],
    refreshTree: async () => {},
    getActiveTab: () => null,
    openFile: async () => {},
    updateFileContent: () => {},
    saveFile: async () => {},
    openVirtualTab: () => {},
    closeVirtualTab: () => {},
    setVirtualTabTitle: () => {},
    notifyToast: () => {},
    showAlertDialog: async () => {},
    showConfirmDialog: async () => false,
    showPromptDialog: async () => null,
    showMenu: () => {},
    closeMenu: () => {},
    getPluginData: () => ({}),
    persistPluginData: async () => {},
    getThemeState: () => ({
      baseMode: 'dark' as const,
      activeThemeId: 'default',
      tokens: {},
      wallpaperUrl: null,
    }),
    listThemes: () => [],
    setThemeMode: () => {},
    setActiveTheme: () => {},
    setPluginThemeTokens: () => {},
    setPluginWallpaper: () => {},
    clearPluginThemeOverrides: () => {},
    t: (key: string) => String(key),
    onRegistryChanged: () => {},
    ...overrides,
  };
}

test('PluginKernel streams SSE chunks with UTF-8 boundary decoding and aborts active streams on abort() and deactivate()', async () => {
  const seenSignals: AbortSignal[] = [];
  let callIndex = 0;

  const mockFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const idx = callIndex++;
    if (init?.signal) seenSignals.push(init.signal);

    if (idx === 0) {
      // Split multibyte UTF-8 'é' (0xC3, 0xA9) across two chunks
      const full = new TextEncoder().encode('data: café\n\n');
      const splitAt = full.indexOf(0xc3) + 1;
      const chunk1 = full.slice(0, splitAt);
      const chunk2 = full.slice(splitAt);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(chunk1);
          controller.enqueue(chunk2);
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'text/event-stream' },
      });
    }

    // Long-lived SSE stream that stays open until aborted
    const signal = init?.signal;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        signal?.addEventListener(
          'abort',
          () => {
            controller.error(new DOMException('Aborted', 'AbortError'));
          },
          { once: true }
        );
      },
    });
    return new Response(stream, {
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'text/event-stream' },
    });
  }) as typeof globalThis.fetch;

  const harness = installMockSandboxDom(mockFetch);
  const kernel = new PluginKernel();
  kernel.bindHostBridge(makeTestBridge());

  try {
    await kernel.activateExternalPlugin(
      {
        id: 'sse-demo',
        name: 'SSE Demo',
        version: '1.0.0',
        author: 'Test',
        description: 'SSE test plugin',
        main: 'main.js',
        permissions: { required: ['net:fetch'] },
      },
      ['net:fetch'],
      'export default {};',
      '',
      { variables: {}, customCss: '' }
    );

    // 1. Completed SSE stream delivers onOpen, decoded UTF-8 onChunk(s), and onEnd
    const streamId1 = await harness.sendRpc('net.stream', 'https://sync.example.com/events', {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
      timeoutMs: 0,
      onOpenCbId: 'cb_open',
      onChunkCbId: 'cb_chunk',
      onEndCbId: 'cb_end',
      onErrorCbId: 'cb_err',
    });
    assert.equal(typeof streamId1, 'string');

    // Wait briefly for stream reader loop to drain
    await new Promise((r) => setTimeout(r, 30));

    const cbEvents = harness.events
      .filter((e) => e.name === '__callback')
      .map((e) => e.payload as { id: string; args: unknown[] });

    const openEv = cbEvents.find((e) => e.id === 'cb_open');
    assert.ok(openEv);
    const openMeta = openEv.args[0] as { status: number; headers: Array<[string, string]> };
    assert.equal(openMeta.status, 200);
    assert.equal(
      openMeta.headers.some(([k, v]) => k === 'content-type' && v.includes('text/event-stream')),
      true
    );

    const chunkText = cbEvents
      .filter((e) => e.id === 'cb_chunk')
      .map((e) => String(e.args[0]))
      .join('');
    assert.equal(chunkText, 'data: café\n\n');
    assert.equal(cbEvents.some((e) => e.id === 'cb_end'), true);
    assert.equal(cbEvents.some((e) => e.id === 'cb_err'), false);

    // 2. Manual net.streamAbort aborts the AbortController without firing onError
    const streamId2 = await harness.sendRpc('net.stream', 'https://sync.example.com/live', {
      timeoutMs: 0,
      onOpenCbId: 'cb_open2',
      onChunkCbId: 'cb_chunk2',
      onEndCbId: 'cb_end2',
      onErrorCbId: 'cb_err2',
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(seenSignals[1]?.aborted, false);
    const aborted = await harness.sendRpc('net.streamAbort', streamId2);
    assert.equal(aborted, true);
    assert.equal(seenSignals[1]?.aborted, true);
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(
      harness.events.some(
        (e) => e.name === '__callback' && (e.payload as { id: string }).id === 'cb_err2'
      ),
      false
    );

    // 3. Long-lived stream left open is automatically aborted on deactivateExternalPlugin()
    await harness.sendRpc('net.stream', 'https://sync.example.com/live2', {
      timeoutMs: 0,
      onOpenCbId: 'cb_open3',
      onChunkCbId: 'cb_chunk3',
      onEndCbId: 'cb_end3',
      onErrorCbId: 'cb_err3',
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(seenSignals[2]?.aborted, false);

    await kernel.deactivateExternalPlugin('sse-demo');
    assert.equal(seenSignals[2]?.aborted, true);
  } finally {
    await kernel.deactivateAll();
    harness.restore();
  }
});

test('PluginKernel routes bidirectional settings view messages and enforces workspace.openSettings permissions', async () => {
  const openedSettingsFor: string[] = [];
  const harness = installMockSandboxDom();
  const kernel = new PluginKernel();
  kernel.bindHostBridge(
    makeTestBridge({
      openPluginSettings: (id) => openedSettingsFor.push(id),
    })
  );

  const outboundSettingsMessages: Array<{ viewKey: string; event: string; payload: unknown }> = [];
  const unsubViewMsg = eventBus.on('plugin:view-message', (ev) => {
    if (ev.pluginId === 'sync-plugin' && !ev.viewKey.startsWith('incoming:')) {
      outboundSettingsMessages.push({
        viewKey: ev.viewKey,
        event: ev.event,
        payload: ev.payload,
      });
    }
  });

  try {
    await kernel.activateExternalPlugin(
      {
        id: 'sync-plugin',
        name: 'Sync Plugin',
        version: '1.0.0',
        author: 'Test',
        description: 'Settings messaging & openSettings test',
        main: 'main.js',
        permissions: { required: ['settings:storage'] },
      },
      ['settings:storage'],
      'export default {};',
      '',
      { variables: {}, customCss: '' }
    );

    // Permission check: net.stream must fail when net:fetch is not granted
    await assert.rejects(
      () => harness.sendRpc('net.stream', 'https://sync.example.com/events', {}),
      /permission/i
    );

    // workspace.openSettings succeeds with settings:storage
    await harness.sendRpc('workspace.openSettings');
    assert.deepEqual(openedSettingsFor, ['sync-plugin']);

    // Register settings tab with bidirectional onMessage callback
    await harness.sendRpc('settings.registerTab', {
      title: 'Sync Settings',
      view: { html: '<div id="root"></div>' },
      onMessageCbId: 'cb_settings_msg',
    });
    assert.equal(kernel.getExternalSettingsTab('sync-plugin')?.title, 'Sync Settings');

    // Inbound message from PluginSettingsView -> sandbox onMessage callback
    eventBus.emit('plugin:view-message', {
      pluginId: 'sync-plugin',
      viewKey: 'incoming:settings:sync-plugin',
      event: 'rpc',
      payload: { reqId: 7, action: 'getState' },
    });

    const delivered = harness.events.find(
      (e) =>
        e.name === '__callback' &&
        (e.payload as { id?: string }).id === 'cb_settings_msg'
    );
    assert.ok(delivered);
    assert.deepEqual((delivered.payload as { args: unknown[] }).args, [
      'rpc',
      { reqId: 7, action: 'getState' },
    ]);

    // Outbound message from sandbox -> settings:<pluginId>
    await harness.sendRpc('workspace.postViewMessage', 'settings:sync-plugin', 'state', {
      connected: true,
    });
    assert.deepEqual(outboundSettingsMessages, [
      { viewKey: 'settings:sync-plugin', event: 'state', payload: { connected: true } },
    ]);

    // Disposing tab clears registration & stops routing
    await harness.sendRpc('settings.disposeTab');
    assert.equal(kernel.getExternalSettingsTab('sync-plugin'), undefined);

    // Plugin with neither ui:view nor settings:storage cannot call workspace.openSettings
    await kernel.deactivateExternalPlugin('sync-plugin');
    await kernel.activateExternalPlugin(
      {
        id: 'minimal-plugin',
        name: 'Minimal',
        version: '1.0.0',
        author: 'Test',
        description: 'No perms',
        main: 'main.js',
        permissions: { required: [] },
      },
      [],
      'export default {};',
      '',
      { variables: {}, customCss: '' }
    );
    await assert.rejects(() => harness.sendRpc('workspace.openSettings'), /permission/i);
    assert.deepEqual(openedSettingsFor, ['sync-plugin']);
  } finally {
    unsubViewMsg();
    await kernel.deactivateAll();
    harness.restore();
  }
});

test('PluginKernel enforces reserved path blocking, prototype-pollution guards, and view ownership', async () => {
  const openedFiles: string[] = [];
  const closedViews: string[] = [];
  const renamedViews: string[] = [];
  const readBinaryPaths: string[] = [];

  const mockAdapter: VaultFileSystemAdapter = {
    session: { id: 'sec:vault', name: 'Sec', adapterKind: 'tauri-rust', locationLabel: '/tmp/sec' },
    async ensureVaultShellStructure() {},
    async listTree() { return []; },
    async readTextFile() { return ''; },
    async readBinaryBytes() { return new Uint8Array(); },
    async readBinaryUrl(p) {
      readBinaryPaths.push(p);
      return `blob:mock/${p}`;
    },
    async readFileMeta() { return { size: 0, lastModified: 0 }; },
    async writeTextFile() {},
    async writeBinaryFile() {},
    async createFile() {},
    async createDirectory() {},
    async renameEntry(o) { return o; },
    async moveEntry(s) { return s; },
    async deleteEntry() {},
    async exists() { return true; },
    async listDirectoryEntries() { return []; },
  };

  const harness = installMockSandboxDom();
  const kernel = new PluginKernel();
  kernel.bindHostBridge(
    makeTestBridge({
      getAdapter: () => mockAdapter,
      openFile: async (p) => {
        openedFiles.push(p);
      },
      closeVirtualTab: (pluginId, viewId) => {
        closedViews.push(`${pluginId}:${viewId}`);
      },
      setVirtualTabTitle: (pluginId, viewId, title) => {
        renamedViews.push(`${pluginId}:${viewId}=${title}`);
      },
    })
  );

  try {
    await kernel.activateExternalPlugin(
      {
        id: 'sec-test-plugin',
        name: 'Sec Test',
        version: '1.0.0',
        author: 'Test',
        description: 'Security guard verification',
        main: 'main.js',
        permissions: { required: ['vault:read', 'theme:global', 'ui:view'] },
        providers: { export: [{ id: 'demo.prov', label: 'Demo Provider' }] },
      },
      ['vault:read', 'theme:global', 'ui:view'],
      'export default {};',
      '',
      { variables: {}, customCss: '' }
    );

    // 1. workspace.openFile blocks reserved .openvault / .vaultshell paths, permits normal notes
    await assert.rejects(
      () => harness.sendRpc('workspace.openFile', '.openvault/app.json'),
      /reserved/i
    );
    await assert.rejects(
      () => harness.sendRpc('workspace.openFile', '.vaultshell/plugins/foo/data.json'),
      /reserved/i
    );
    await harness.sendRpc('workspace.openFile', 'notes/hello.md');
    assert.deepEqual(openedFiles, ['notes/hello.md']);

    // 2. theme.setWallpaper blocks reserved vault paths, permits normal vault assets
    await assert.rejects(
      () => harness.sendRpc('theme.setWallpaper', '.openvault/secret.png'),
      /reserved/i
    );
    await assert.rejects(
      () => harness.sendRpc('theme.setWallpaper', '.vaultshell/secret.png'),
      /reserved/i
    );
    await harness.sendRpc('theme.setWallpaper', 'assets/bg.png');
    assert.deepEqual(readBinaryPaths, ['assets/bg.png']);

    // 3. workspace.closeView and workspace.setViewTitle reject cross-plugin targets
    await assert.rejects(
      () => harness.sendRpc('workspace.closeView', 'web', 'builtin.browser'),
      /own virtual views/i
    );
    await assert.rejects(
      () => harness.sendRpc('workspace.setViewTitle', 'web', 'Hijacked', 'builtin.browser'),
      /own virtual views/i
    );
    await harness.sendRpc('workspace.setViewTitle', 'panel', 'My Title');
    await harness.sendRpc('workspace.closeView', 'panel');
    assert.deepEqual(renamedViews, ['sec-test-plugin:panel=My Title']);
    assert.deepEqual(closedViews, ['sec-test-plugin:panel']);

    // 4. plugins.call & providers.register reject prototype chain keys
    await harness.sendRpc('plugins.expose', { ping: 'cb_ping' });
    await assert.rejects(
      () => harness.sendRpc('plugins.call', 'sec-test-plugin', 'toString'),
      /not available/i
    );
    await assert.rejects(
      () => harness.sendRpc('plugins.call', 'sec-test-plugin', 'constructor'),
      /not available/i
    );
    await assert.rejects(
      () => harness.sendRpc('plugins.call', 'sec-test-plugin', '__proto__'),
      /not available/i
    );

    await harness.sendRpc('providers.register', {
      id: 'demo.prov',
      cbMap: { run: 'cb_run' },
    });
    providerBroker.registerConsumerRequests('consumer-p', [
      { slot: 's', providerId: 'demo.prov', label: 'Demo', required: true },
    ]);
    providerBroker.setBinding('consumer-p', 's', 'sec-test-plugin:demo.prov');
    await assert.rejects(
      () => providerBroker.callProvider('consumer-p', 's', 'toString', {}),
      /does not expose method|does not implement/i
    );
    await assert.rejects(
      () => providerBroker.callProvider('consumer-p', 's', 'constructor', {}),
      /does not expose method|does not implement/i
    );
  } finally {
    await kernel.deactivateAll();
    providerBroker.clearAll();
    harness.restore();
  }
});

test('resolvePluginIcon resolves curated aliases and kebab-case names without full icon barrel', () => {
  assert.ok(resolvePluginIcon('sync'));
  assert.ok(resolvePluginIcon('lucide-sparkles'));
  assert.ok(resolvePluginIcon('book-open'));
  assert.ok(resolvePluginIcon('layout-dashboard'));
  assert.equal(resolvePluginIcon('nonexistent-icon-xyz'), null);
  assert.equal(resolvePluginIcon(''), null);
});
