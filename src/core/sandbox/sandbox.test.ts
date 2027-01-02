import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildIsolatedPluginStylesheet,
  isolatePluginCss,
  stripDangerousPluginCss,
} from './cssIsolation';
import {
  extractClaimedExtensionsFromCode,
  findExtensionConflict,
  normalizeFileExtensions,
} from './extensionConflicts';
import { parseGitRepoUrl } from './gitInstaller';
import { parsePluginManifest } from './manifest';
import { launchPluginSandbox, sanitizeRpcValue } from './sandboxHost';
import { buildSandboxedViewSrcdoc } from './sandboxView';
import { buildPluginVaultApi, clearPluginVaultRefreshTimer } from './vaultApi';
import { unpackZipArchive } from './zipExtractor';
import { isReservedVaultShellPath, sanitizeRelPath } from '../vault/paths';
import type { VaultFileSystemAdapter } from '../vault/types';

// ============================================================================
// parsePluginManifest Tests
// ============================================================================

test('parsePluginManifest parses secrets:storage, clipboard:access, and providers export/request', () => {
  const manifest = parsePluginManifest(
    JSON.stringify({
      id: 'ai-copilot',
      name: 'AI Copilot',
      version: '1.2.0',
      author: 'Open Vault Community',
      description: 'AI helper using encrypted keystore and shared providers.',
      main: 'dist/main.js',
      styles: 'dist/styles.css',
      permissions: {
        required: ['secrets:storage', 'net:fetch', 'ui:view', 'invalid:perm'],
        optional: ['clipboard:access', 'secrets:storage'],
        reasons: {
          'secrets:storage': 'Store API key in encrypted keystore.',
          'clipboard:access': 'Copy generated answers.',
        },
      },
      providers: {
        export: [
          {
            id: 'ai.chat',
            label: 'Copilot Chat',
            description: 'General purpose LLM chat completion',
            methods: ['complete', 'models'],
          },
        ],
        request: [
          {
            slot: 'parser',
            providerId: 'markdown.parser',
            label: 'Markdown Parser',
            required: false,
          },
        ],
      },
      themeTokens: [
        { variable: '--vs-bg-app', label: 'Blocked Core Token', type: 'color', defaultValue: '#000' },
        { variable: '--ai-bubble-bg', label: 'Bubble BG', type: 'color', defaultValue: '#1e293b' },
      ],
    })
  );

  assert.equal(manifest.id, 'ai-copilot');
  assert.equal(manifest.main, 'dist/main.js');
  assert.equal(manifest.styles, 'dist/styles.css');
  assert.deepEqual(manifest.permissions.required, ['secrets:storage', 'net:fetch', 'ui:view']);
  assert.deepEqual(manifest.permissions.optional, ['clipboard:access']);
  assert.equal(manifest.providers?.export?.length, 1);
  assert.equal(manifest.providers?.export?.[0].id, 'ai.chat');
  assert.equal(manifest.providers?.request?.length, 1);
  assert.equal(manifest.providers?.request?.[0].slot, 'parser');
  // Core --vs-* token must be filtered out while custom token is preserved
  assert.deepEqual(
    manifest.themeTokens?.map((t) => t.variable),
    ['--ai-bubble-bg']
  );
});

test('parsePluginManifest rejects path traversal in main/styles and reserved builtin prefix', () => {
  assert.throws(
    () =>
      parsePluginManifest(
        JSON.stringify({ id: 'bad', name: 'Bad', main: '../outside.js' })
      ),
    /path traversal/i
  );
  assert.throws(
    () =>
      parsePluginManifest(
        JSON.stringify({ id: 'bad', name: 'Bad', main: 'main.js', styles: '../../theme.css' })
      ),
    /path traversal/i
  );
  assert.throws(
    () =>
      parsePluginManifest(
        JSON.stringify({ id: 'bad', name: 'Bad', main: 'main.js', styles: '/etc/passwd' })
      ),
    /relative/i
  );
  assert.throws(
    () =>
      parsePluginManifest(
        JSON.stringify({ id: 'builtin.spoof', name: 'Spoof', main: 'main.js' })
      ),
    /builtin/i
  );
});

// ============================================================================
// cssIsolation Tests
// ============================================================================

test('stripDangerousPluginCss blocks @import, --vs-* overrides, hex-escape bypasses, and javascript urls', () => {
  const hostile = `
    @import url("https://evil.example/global.css");
    :root {
      --vs-bg-app: #ff00ff !important;
      --\\76 s-accent: #ff0000;
      --my-plugin-accent: #22c55e;
    }
    .card { background: url(javascript:alert(1)); color: red; }
  `;
  const cleaned = stripDangerousPluginCss(hostile);
  assert.equal(cleaned.includes('@import'), false);
  assert.equal(cleaned.includes('--vs-bg-app'), false);
  assert.equal(cleaned.includes('--vs-accent'), false);
  assert.equal(cleaned.includes('javascript:'), false);
  assert.equal(cleaned.includes('--my-plugin-accent: #22c55e'), true);
});

test('isolatePluginCss remaps html/body/:root and prefixes global selectors', () => {
  const css = `
    body { display: none !important; }
    button, .pill { border-radius: 99px; }
    @media (min-width: 600px) {
      h1 { font-size: 20px; }
    }
  `;
  const scoped = isolatePluginCss('demo-plugin', css);
  assert.equal(
    scoped.includes('[data-vs-plugin-root="demo-plugin"] { display: none !important; }'),
    true
  );
  assert.equal(
    scoped.includes(
      '[data-vs-plugin-root="demo-plugin"] button, [data-vs-plugin-root="demo-plugin"] .pill'
    ),
    true
  );
  assert.equal(scoped.includes('@media (min-width: 600px)'), true);
  assert.equal(scoped.includes('[data-vs-plugin-root="demo-plugin"] h1'), true);
});

test('buildIsolatedPluginStylesheet blocks variable key injection, hex escapes, and --vs-* tokens', () => {
  const sheet = buildIsolatedPluginStylesheet(
    'probe',
    'body { background: hotpink; } .badge { color: var(--probe-color); }',
    {
      variables: {
        '--vs-bg-app': '#000',
        '--ok; } body { display: none': 'red',
        '--hex-attack': '\\6a avascript:alert(1)',
        '--probe-color': '#38bdf8',
      },
      customCss: 'p { margin: 0; }',
    }
  );
  assert.equal(sheet.includes('--vs-bg-app'), false);
  assert.equal(sheet.includes('body { display: none'), false);
  assert.equal(sheet.includes('javascript:'), false);
  assert.equal(sheet.includes('--probe-color: #38bdf8;'), true);
  assert.equal(sheet.includes('[data-vs-plugin-root="probe"] .badge'), true);
  assert.equal(sheet.includes('[data-vs-plugin-root="probe"] p'), true);
});

// ============================================================================
// extensionConflicts Tests
// ============================================================================

test('normalizeFileExtensions lowercases, prefixes dot, deduplicates', () => {
  assert.deepEqual(normalizeFileExtensions(['.MD', 'md', ' quote ', '*']), [
    '.md',
    '.quote',
    '*',
  ]);
});

test('extractClaimedExtensionsFromCode extracts extensions from registerFileView', () => {
  const code = `
    ctx.workspace.registerFileView({
      label: 'Quote Viewer',
      extensions: ['.quote', 'QT'],
      view: { html: '' }
    });
  `;
  assert.deepEqual(extractClaimedExtensionsFromCode(code), ['.quote', '.qt']);
});

test('findExtensionConflict blocks another external plugin but ignores same plugin id', () => {
  const owners = [
    { pluginId: 'notebook-quote', pluginName: 'Notebook Quote', extensions: ['.quote'] },
  ];
  assert.equal(findExtensionConflict(['.md'], owners, 'other-plugin'), null);
  assert.equal(findExtensionConflict(['.quote'], owners, 'notebook-quote'), null);
  assert.deepEqual(findExtensionConflict(['quote'], owners, 'other-plugin'), {
    extension: '.quote',
    pluginId: 'notebook-quote',
    pluginName: 'Notebook Quote',
  });
});

// ============================================================================
// parseGitRepoUrl Tests
// ============================================================================

test('parseGitRepoUrl parses owner/repo shorthand and slash-containing branch refs', () => {
  assert.deepEqual(parseGitRepoUrl('openvault/kanban-plugin'), {
    provider: 'github',
    owner: 'openvault',
    repo: 'kanban-plugin',
    ref: undefined,
  });

  assert.deepEqual(
    parseGitRepoUrl('https://github.com/acme/open-vault-plugin/tree/dev/v0.0.1'),
    {
      provider: 'github',
      owner: 'acme',
      repo: 'open-vault-plugin',
      ref: 'dev/v0.0.1',
    }
  );
});

test('parseGitRepoUrl parses GitLab HTTPS, slash-branches, and SSH URLs', () => {
  assert.deepEqual(
    parseGitRepoUrl('https://gitlab.com/team/md-export/-/tree/release/v2.0'),
    {
      provider: 'gitlab',
      owner: 'team',
      repo: 'md-export',
      ref: 'release/v2.0',
    }
  );

  assert.deepEqual(
    parseGitRepoUrl('https://gitlab.com/team/md-export.git', 'develop'),
    {
      provider: 'gitlab',
      owner: 'team',
      repo: 'md-export',
      ref: 'develop',
    }
  );

  assert.deepEqual(parseGitRepoUrl('git@gitlab.com:team/md-export.git'), {
    provider: 'gitlab',
    owner: 'team',
    repo: 'md-export',
    ref: undefined,
  });
});

test('parseGitRepoUrl rejects unsupported hosts and malformed input', () => {
  assert.throws(() => parseGitRepoUrl(''));
  assert.throws(() => parseGitRepoUrl('https://bitbucket.org/a/b'));
});

// ============================================================================
// VaultApi & Sandbox Disposal Tests
// ============================================================================

test('buildPluginVaultApi blocks .vaultshell and propagates rename/delete callbacks cleanly', async () => {
  const renamed: Array<[string, string]> = [];
  const deleted: string[] = [];
  const files = new Map<string, string>([['notes/a.md', '# A']]);

  const mockAdapter = {
    session: { id: 'm', name: 'M', adapterKind: 'tauri-rust' as const, locationLabel: '/m' },
    ensureVaultShellStructure: async () => {},
    listTree: async () => [],
    readTextFile: async (p: string) => files.get(p) ?? '',
    readBinaryBytes: async () => new Uint8Array(),
    readBinaryUrl: async () => '',
    readFileMeta: async () => ({ size: 3, lastModified: 1 }),
    writeTextFile: async (p: string, c: string) => {
      files.set(p, c);
    },
    writeBinaryFile: async () => {},
    createFile: async () => {},
    createDirectory: async () => {},
    renameEntry: async (oldPath: string, newName: string) => {
      const next = oldPath.replace(/[^/]+$/, newName);
      files.set(next, files.get(oldPath) ?? '');
      files.delete(oldPath);
      return next;
    },
    moveEntry: async (src: string, destDir: string) => `${destDir}/${src.split('/').pop()}`,
    deleteEntry: async (p: string) => {
      files.delete(p);
    },
    exists: async (p: string) => files.has(p),
    listDirectoryEntries: async () => [],
  } as VaultFileSystemAdapter;

  const api = buildPluginVaultApi(
    {
      getAdapter: () => mockAdapter,
      getTree: () => [],
      listAllFiles: async () => [],
      refreshTree: async () => {},
      onEntryRenamed: (o, n) => renamed.push([o, n]),
      onEntryDeleted: (p) => deleted.push(p),
    },
    'demo-plugin',
    new Set(['vault:read', 'vault:write'])
  );

  await assert.rejects(() => api.readFile('.openvault/app.json'), /forbidden/i);
  await assert.rejects(() => api.remove('.openvault/plugins'), /forbidden/i);
  await assert.rejects(() => api.readFile('.vaultshell/config.json'), /forbidden/i);
  await assert.rejects(() => api.remove('.vaultshell/plugins'), /forbidden/i);

  await api.rename('notes/a.md', 'notes/b.md');
  assert.deepEqual(renamed, [['notes/a.md', 'notes/b.md']]);

  await api.remove('notes/b.md');
  assert.deepEqual(deleted, ['notes/b.md']);

  clearPluginVaultRefreshTimer();
});

test('launchPluginSandbox cleans up message listeners, rejects pending callbacks, and settles deactivate on dispose', async () => {
  const listeners = new Set<(ev: MessageEvent) => void>();
  let removedIframe = false;
  let capturedNonce = '';
  const postedMessages: unknown[] = [];

  const fakeContentWindow = {
    postMessage(msg: unknown) {
      postedMessages.push(msg);
    },
  };

  const fakeIframe = {
    style: { cssText: '' },
    contentWindow: fakeContentWindow,
    setAttribute() {},
    remove() {
      removedIframe = true;
    },
    set srcdoc(html: string) {
      const m = /const NONCE = "([^"]+)";/.exec(html);
      if (m) capturedNonce = m[1];
      // Simulate immediate __ready handshake from sandboxed iframe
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
    body: {
      appendChild() {},
    },
  };

  try {
    const handle = await launchPluginSandbox({
      pluginId: 'test-sb',
      manifest: {
        id: 'test-sb',
        name: 'Test SB',
        version: '1.0.0',
        author: 'Test',
        description: 'Test',
        main: 'main.js',
        permissions: { required: [] },
      },
      pluginDir: '.vaultshell/plugins/test-sb',
      mainJs: 'export default {};',
      onRpc: async () => null,
    });

    assert.equal(listeners.size, 1);

    // Timeout rejects cleanly
    await assert.rejects(() => handle.invokeCallback('cb_missing', [], 20), /timed out/i);

    // Start pending callback + deactivate, then force dispose -> neither may hang or leak listeners
    const pendingCb = handle.invokeCallback('cb_slow', [], 10_000);
    const pendingDeact = handle.deactivate();
    handle.dispose();

    await assert.rejects(() => pendingCb, /disposed/i);
    await pendingDeact;
    assert.equal(listeners.size, 0);
    assert.equal(removedIframe, true);
    assert.ok(postedMessages.length > 0);
  } finally {
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).document = origDocument;
  }
});

test('launchPluginSandbox srcdoc wires ctx.net.stream, bidirectional ctx.settings.registerTab, and ctx.workspace.openSettings', async () => {
  const listeners = new Set<(ev: MessageEvent) => void>();
  let capturedSrcdoc = '';

  const fakeContentWindow = {
    postMessage() {},
  };

  const fakeIframe = {
    style: { cssText: '' },
    contentWindow: fakeContentWindow,
    setAttribute() {},
    remove() {},
    set srcdoc(html: string) {
      capturedSrcdoc = html;
      const m = /const NONCE = "([^"]+)";/.exec(html);
      const nonce = m ? m[1] : '';
      queueMicrotask(() => {
        for (const fn of Array.from(listeners)) {
          fn({
            source: fakeContentWindow,
            data: {
              channel: 'vs-plugin-rpc',
              nonce,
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

  try {
    const handle = await launchPluginSandbox({
      pluginId: 'sdk-check',
      manifest: {
        id: 'sdk-check',
        name: 'SDK Check',
        version: '1.0.0',
        author: 'Test',
        description: 'Test',
        main: 'main.js',
        permissions: { required: ['net:fetch', 'settings:storage', 'ui:view'] },
      },
      pluginDir: '.vaultshell/plugins/sdk-check',
      mainJs: 'export default {};',
      onRpc: async () => null,
    });

    assert.equal(capturedSrcdoc.includes("rpc('net.stream'"), true);
    assert.equal(capturedSrcdoc.includes("rpc('net.streamAbort'"), true);
    assert.equal(capturedSrcdoc.includes("rpc('workspace.openSettings')"), true);
    assert.equal(capturedSrcdoc.includes("'settings:' + META.pluginId"), true);
    assert.equal(capturedSrcdoc.includes("rpc('settings.disposeTab')"), true);

    handle.dispose();
  } finally {
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).document = origDocument;
  }
});

// ============================================================================
// Security Hardening Tests (Paths, Manifest, ZIP, Git, Sandbox IPC)
// ============================================================================

test('sanitizeRelPath and isReservedVaultShellPath block traversal, drive prefixes, control chars, and case/trailing-dot bypasses', () => {
  assert.throws(() => sanitizeRelPath('../etc/passwd'), /traversal/i);
  assert.throws(() => sanitizeRelPath('notes\\..\\secret.md'), /traversal/i);
  assert.throws(() => sanitizeRelPath('C:\\Windows\\win.ini'), /drive/i);
  assert.throws(() => sanitizeRelPath('D:/secret.txt'), /drive/i);
  assert.throws(() => sanitizeRelPath('notes/bad\0.md'), /control/i);
  assert.throws(() => sanitizeRelPath('notes/bad\n.md'), /control/i);

  assert.equal(isReservedVaultShellPath('.openvault/app.json'), true);
  assert.equal(isReservedVaultShellPath('.OPENVAULT/app.json'), true);
  assert.equal(isReservedVaultShellPath('.openvault./app.json'), true);
  assert.equal(isReservedVaultShellPath('.vaultshell /config.json'), true);
  assert.equal(isReservedVaultShellPath('sub/.openvault/x.json'), true);
  assert.equal(isReservedVaultShellPath('notes/normal.md'), false);
});

test('parsePluginManifest rejects traversal, leading-dot/hyphen, control chars, and oversized IDs', () => {
  for (const badId of [
    '../evil',
    '..',
    '.openvault',
    '-flag',
    'a/b',
    'a\\b',
    'bad\nid',
    'a'.repeat(65),
  ]) {
    assert.throws(
      () => parsePluginManifest(JSON.stringify({ id: badId, name: 'Bad', main: 'main.js' })),
      /id/i,
      `expected manifest id ${JSON.stringify(badId)} to be rejected`
    );
  }
});

test('parseGitRepoUrl blocks flag injection, ext::, file://, http://, credentials, and ref traversal', () => {
  const rejected = [
    '-u/evil',
    '--upload-pack=sh/repo',
    'ext::sh -c id',
    'file:///etc/passwd',
    'http://github.com/owner/repo',
    'https://user:pass@github.com/owner/repo',
    'https://github.com/owner/repo?foo=bar',
    'https://github.com/owner/repo#frag',
    'git@github.com:owner/../../etc/passwd',
    'owner/repo/extra',
    '../repo',
    'owner/-badrepo',
  ];
  for (const bad of rejected) {
    assert.throws(() => parseGitRepoUrl(bad), `expected Git URL to be rejected: ${bad}`);
  }
  assert.throws(() => parseGitRepoUrl('owner/repo', '--upload-pack=sh'));
  assert.throws(() => parseGitRepoUrl('owner/repo', '../../main'));
  assert.throws(() => parseGitRepoUrl('owner/repo', 'branch@{1}'));
});

function buildMinimalTestZip(
  entryName: string,
  payload: Uint8Array,
  opts?: { versionMadeBy?: number; externalAttr?: number; flags?: number }
): Uint8Array {
  const nameBytes = new TextEncoder().encode(entryName);
  const localSize = 30 + nameBytes.length + payload.length;
  const cdSize = 46 + nameBytes.length;
  const total = localSize + cdSize + 22;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);

  // Local file header
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, opts?.flags ?? 0, true);
  view.setUint16(8, 0, true); // stored
  view.setUint32(18, payload.length, true);
  view.setUint32(22, payload.length, true);
  view.setUint16(26, nameBytes.length, true);
  out.set(nameBytes, 30);
  out.set(payload, 30 + nameBytes.length);

  // Central directory header
  const cdOff = localSize;
  view.setUint32(cdOff, 0x02014b50, true);
  view.setUint16(cdOff + 4, opts?.versionMadeBy ?? (3 << 8) | 20, true);
  view.setUint16(cdOff + 6, 20, true);
  view.setUint16(cdOff + 8, opts?.flags ?? 0, true);
  view.setUint16(cdOff + 10, 0, true);
  view.setUint32(cdOff + 20, payload.length, true);
  view.setUint32(cdOff + 24, payload.length, true);
  view.setUint16(cdOff + 28, nameBytes.length, true);
  view.setUint32(cdOff + 38, opts?.externalAttr ?? (0o100644 << 16), true);
  view.setUint32(cdOff + 42, 0, true);
  out.set(nameBytes, cdOff + 46);

  // EOCD
  const eocdOff = localSize + cdSize;
  view.setUint32(eocdOff, 0x06054b50, true);
  view.setUint16(eocdOff + 8, 1, true);
  view.setUint16(eocdOff + 10, 1, true);
  view.setUint32(eocdOff + 12, cdSize, true);
  view.setUint32(eocdOff + 16, cdOff, true);
  return out;
}

test('unpackZipArchive rejects Zip Slip traversal, absolute paths, Unix symlinks, and encrypted entries', async () => {
  const data = new TextEncoder().encode('hello');

  // Valid regular file succeeds
  const okZip = buildMinimalTestZip('manifest.json', data);
  const unpacked = await unpackZipArchive(okZip);
  assert.equal(unpacked.has('manifest.json'), true);

  // Zip Slip traversal rejected
  await assert.rejects(
    () => unpackZipArchive(buildMinimalTestZip('../evil.js', data)),
    /zip slip|traversal/i
  );

  // Absolute path rejected
  await assert.rejects(
    () => unpackZipArchive(buildMinimalTestZip('/etc/passwd', data)),
    /zip slip|absolute/i
  );

  // Unix symlink entry rejected (S_IFLNK = 0o120000)
  await assert.rejects(
    () =>
      unpackZipArchive(
        buildMinimalTestZip('link.js', new TextEncoder().encode('/etc/passwd'), {
          versionMadeBy: (3 << 8) | 20,
          externalAttr: (0o120777 << 16) >>> 0,
        })
      ),
    /symbolic link/i
  );

  // Encrypted entry rejected
  await assert.rejects(
    () => unpackZipArchive(buildMinimalTestZip('secret.js', data, { flags: 0x0001 })),
    /encrypted/i
  );
});

test('sanitizeRpcValue strips prototype pollution keys and buildSandboxedViewSrcdoc hardens CSS/listeners', () => {
  const malicious = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"x":1},"ok":"safe"}');
  const cleaned = sanitizeRpcValue(malicious) as Record<string, unknown>;
  assert.equal(cleaned.ok, 'safe');
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, 'constructor'), false);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  const srcdoc = buildSandboxedViewSrcdoc('nonce-1', {
    pluginId: 'demo',
    viewKey: 'k',
    kind: 'view',
    descriptor: {
      html: '<p>Hi</p>',
      css: '@import url("https://evil.test/x.css"); :root { --vs-bg-app: red; } .ok { color: blue; }',
    },
    pluginCss: '',
    themeTokens: { '--vs-bg-app': '#111', '--vs-bad': 'red; } body { display:none' },
  });

  assert.equal(srcdoc.includes('@import'), false);
  assert.equal(srcdoc.includes('--vs-bg-app: red'), false);
  assert.equal(srcdoc.includes('display:none'), false);
  assert.equal(srcdoc.includes('Object.create(null)'), true);
  assert.equal(srcdoc.includes('if (ev.source !== parent) return;'), true);
});

test('launchPluginSandbox rejects non-opaque postMessage origins and strips __proto__ from RPC args', async () => {
  const listeners = new Set<(ev: MessageEvent) => void>();
  const receivedCalls: Array<{ method: string; args: unknown[] }> = [];
  let capturedNonce = '';

  const fakeContentWindow = {
    postMessage() {},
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
            origin: 'null',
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

  try {
    const handle = await launchPluginSandbox({
      pluginId: 'sec-sb',
      manifest: {
        id: 'sec-sb',
        name: 'Sec SB',
        version: '1.0.0',
        author: 'Test',
        description: 'Test',
        main: 'main.js',
        permissions: { required: [] },
      },
      pluginDir: '.openvault/plugins/sec-sb',
      mainJs: 'export default {};',
      onRpc: async (method, args) => {
        receivedCalls.push({ method, args });
        return true;
      },
    });

    // Non-'null' origin must be ignored
    for (const fn of Array.from(listeners)) {
      await fn({
        source: fakeContentWindow,
        origin: 'https://evil.example',
        data: {
          channel: 'vs-plugin-rpc',
          nonce: capturedNonce,
          kind: 'req',
          id: 1,
          method: 'vault.listFiles',
          args: [],
        },
      } as unknown as MessageEvent);
    }
    assert.equal(receivedCalls.length, 0);

    // Valid opaque origin ('null') delivers sanitized args without __proto__
    const payload = JSON.parse('{"__proto__":{"pwn":1},"safe":"yes"}');
    for (const fn of Array.from(listeners)) {
      await fn({
        source: fakeContentWindow,
        origin: 'null',
        data: {
          channel: 'vs-plugin-rpc',
          nonce: capturedNonce,
          kind: 'req',
          id: 2,
          method: 'settings.saveData',
          args: [payload],
        },
      } as unknown as MessageEvent);
    }
    assert.equal(receivedCalls.length, 1);
    const arg0 = receivedCalls[0].args[0] as Record<string, unknown>;
    assert.equal(arg0.safe, 'yes');
    assert.equal(Object.prototype.hasOwnProperty.call(arg0, '__proto__'), false);

    handle.dispose();
  } finally {
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).document = origDocument;
  }
});
