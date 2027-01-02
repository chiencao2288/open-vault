import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import type { PluginManifest } from '../types';
import { validateEntryName } from '../vault/paths';
import type { VaultFileSystemAdapter } from '../vault/types';
import { useOverlayStore } from './overlay.store';
import { useShellStore } from './shell.store';
import { useTabsStore } from './tabs.store';

const SAMPLE_MANIFEST: PluginManifest = {
  id: 'ai-note-summarizer',
  name: 'AI Note Summarizer',
  version: '1.0.4',
  author: 'Open Vault Community',
  description: 'Summarizes active notes using any connected ai.chat Provider.',
  main: 'main.js',
  permissions: {
    required: ['vault:read', 'ui:view'],
  },
  providers: {
    request: [
      {
        slot: 'llm',
        providerId: 'ai.chat',
        label: 'AI Chat Provider',
        required: true,
      },
    ],
  },
};

describe('useOverlayStore FIFO dialog queue', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('dequeues resolved installConfirm and confirm dialogs cleanly in FIFO order', async () => {
    const overlay = useOverlayStore();
    assert.equal(overlay.activeDialog, null);

    const p1 = overlay.confirmPluginInstall(
      SAMPLE_MANIFEST,
      ['vault:read', 'ui:view'],
      { llm: 'ai-chat-provider:ai.chat' }
    );
    const p2 = overlay.confirm({
      title: 'Second Dialog',
      message: 'Queued behind installConfirm',
    });

    assert.equal(overlay.dialogQueue.length, 2);
    assert.equal(overlay.activeDialog?.kind, 'installConfirm');

    if (overlay.activeDialog?.kind === 'installConfirm') {
      overlay.activeDialog.resolve({
        grantedPermissions: ['vault:read', 'ui:view'],
        providerBindings: { llm: 'ai-chat-provider:ai.chat' },
      });
    }

    const res1 = await p1;
    assert.deepEqual(res1, {
      grantedPermissions: ['vault:read', 'ui:view'],
      providerBindings: { llm: 'ai-chat-provider:ai.chat' },
    });

    assert.equal(overlay.dialogQueue.length, 1);
    assert.equal(overlay.activeDialog?.kind, 'confirm');

    overlay.cancelActiveDialog();
    const res2 = await p2;
    assert.equal(res2, false);
    assert.equal(overlay.dialogQueue.length, 0);
    assert.equal(overlay.activeDialog, null);
  });

  it('clears queued dialogs cleanly via clearDialogs() without hanging promises', async () => {
    const overlay = useOverlayStore();
    const pAlert = overlay.alert({ title: 'A', message: 'msg' });
    const pConfirm = overlay.confirm({ title: 'B', message: 'msg' });
    const pPrompt = overlay.prompt({ title: 'C' });

    assert.equal(overlay.dialogQueue.length, 3);
    overlay.clearDialogs();

    assert.equal(await pAlert, undefined);
    assert.equal(await pConfirm, false);
    assert.equal(await pPrompt, null);
    assert.equal(overlay.dialogQueue.length, 0);
    assert.equal(overlay.activeDialog, null);
  });

  it('cancels toast auto-dismiss timers cleanly on dismissToast and clearToasts', () => {
    const overlay = useOverlayStore();
    overlay.pushToast({ title: 'First', durationMs: 60_000 });
    overlay.pushToast({ title: 'Second', durationMs: 60_000 });
    assert.equal(overlay.toasts.length, 2);

    const firstId = overlay.toasts[0].id;
    overlay.dismissToast(firstId);
    assert.equal(overlay.toasts.length, 1);

    overlay.clearToasts();
    assert.equal(overlay.toasts.length, 0);
  });
});

function createMockVaultAdapter(initialFiles: Record<string, string>): VaultFileSystemAdapter & {
  files: Map<string, string>;
  readDelayMs: Map<string, number>;
  writeCount: number;
} {
  const files = new Map<string, string>(Object.entries(initialFiles));
  const readDelayMs = new Map<string, number>();
  let writeCount = 0;

  const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  return {
    session: {
      id: 'mock:vault',
      name: 'Mock Vault',
      adapterKind: 'tauri-rust',
      locationLabel: '/mock/vault',
    },
    files,
    readDelayMs,
    get writeCount() {
      return writeCount;
    },
    set writeCount(v: number) {
      writeCount = v;
    },
    async ensureVaultShellStructure() {},
    async listTree() {
      return [];
    },
    async readTextFile(relPath: string) {
      const wait = readDelayMs.get(relPath) ?? 0;
      if (wait > 0) await delay(wait);
      const val = files.get(relPath);
      if (val === undefined) throw new Error(`Missing file: ${relPath}`);
      return val;
    },
    async readBinaryBytes() {
      return new Uint8Array();
    },
    async readBinaryUrl(relPath: string) {
      const wait = readDelayMs.get(relPath) ?? 0;
      if (wait > 0) await delay(wait);
      return `blob:mock/${relPath}`;
    },
    async readFileMeta(relPath: string) {
      const wait = readDelayMs.get(relPath) ?? 0;
      if (wait > 0) await delay(wait);
      const content = files.get(relPath) ?? '';
      return { size: content.length, lastModified: Date.now() };
    },
    async writeTextFile(relPath: string, content: string) {
      writeCount++;
      files.set(relPath, content);
    },
    async writeBinaryFile() {},
    async createFile(relPath: string, initialContent = '') {
      files.set(relPath, initialContent);
    },
    async createDirectory() {},
    async renameEntry(oldPath: string, newName: string) {
      const idx = oldPath.lastIndexOf('/');
      const next = idx === -1 ? newName : `${oldPath.slice(0, idx)}/${newName}`;
      const val = files.get(oldPath);
      if (val !== undefined) {
        files.delete(oldPath);
        files.set(next, val);
      }
      return next;
    },
    async moveEntry(srcPath: string, destDir: string) {
      const base = srcPath.split('/').pop() || srcPath;
      const next = destDir ? `${destDir}/${base}` : base;
      const val = files.get(srcPath);
      if (val !== undefined) {
        files.delete(srcPath);
        files.set(next, val);
      }
      return next;
    },
    async deleteEntry(relPath: string) {
      files.delete(relPath);
    },
    async exists(relPath: string) {
      return files.has(relPath);
    },
    async listDirectoryEntries() {
      return [];
    },
  };
}

describe('useTabsStore race safety, rename/delete sync & autosave', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('prevents stale async openFile responses from stealing activeTabPath or duplicating tabs', async () => {
    const tabs = useTabsStore();
    const adapter = createMockVaultAdapter({
      'slow.md': '# Slow',
      'fast.md': '# Fast',
    });
    adapter.readDelayMs.set('slow.md', 40);
    adapter.readDelayMs.set('fast.md', 5);

    // Click slow.md twice concurrently, then click fast.md before slow.md finishes
    const pSlow1 = tabs.openFile(adapter, 'slow.md');
    const pSlow2 = tabs.openFile(adapter, 'slow.md');
    const pFast = tabs.openFile(adapter, 'fast.md');
    await Promise.all([pSlow1, pSlow2, pFast]);

    assert.equal(tabs.openTabs.length, 2);
    assert.equal(tabs.openTabs.filter((t) => t.path === 'slow.md').length, 1);
    assert.equal(tabs.activeTabPath, 'fast.md');
  });

  it('aborts in-flight openFile reads after closeAllTabs (vault switch cleanup)', async () => {
    const tabs = useTabsStore();
    const adapter = createMockVaultAdapter({ 'old-vault.md': '# Old' });
    adapter.readDelayMs.set('old-vault.md', 30);

    const pendingOpen = tabs.openFile(adapter, 'old-vault.md');
    tabs.closeAllTabs();
    await pendingOpen;

    assert.equal(tabs.openTabs.length, 0);
    assert.equal(tabs.activeTabPath, null);
  });

  it('remaps folder & file renames across descendant open tabs and reschedules dirty autosave', async () => {
    const tabs = useTabsStore();
    const adapter = createMockVaultAdapter({
      'docs/guide.md': '# Guide',
      'docs/sub/api.md': '# API',
      'other.md': '# Other',
    });

    await tabs.openFile(adapter, 'docs/guide.md');
    await tabs.openFile(adapter, 'docs/sub/api.md');
    await tabs.openFile(adapter, 'other.md');
    tabs.setActiveTab('docs/sub/api.md');

    const savedPaths: string[] = [];
    tabs.updateTabContent('docs/sub/api.md', '# API v2', {
      enabled: true,
      delayMs: 5000,
      onAutoSave: async () => {
        savedPaths.push('docs/sub/api.md');
      },
    });

    tabs.remapRenamedPaths('docs', 'handbook', {
      enabled: true,
      delayMs: 250,
      onAutoSave: async (remappedPath) => {
        savedPaths.push(remappedPath);
      },
    });

    assert.equal(tabs.activeTabPath, 'handbook/sub/api.md');
    assert.deepEqual(
      tabs.openTabs.map((t) => t.path),
      ['handbook/guide.md', 'handbook/sub/api.md', 'other.md']
    );

    // Wait for rescheduled auto-save on remapped path (old path must never fire)
    await new Promise((r) => setTimeout(r, 320));
    assert.deepEqual(savedPaths, ['handbook/sub/api.md']);

    // Deleting a folder closes all descendant open tabs cleanly
    tabs.closeDeletedPaths('handbook');
    assert.deepEqual(
      tabs.openTabs.map((t) => t.path),
      ['other.md']
    );
    assert.equal(tabs.activeTabPath, 'other.md');
  });

  it('suppresses self-write watcher reloads and preserves dirty edits during reloadTabFromDiskIfClean', async () => {
    const tabs = useTabsStore();
    const adapter = createMockVaultAdapter({ 'note.md': 'v1' });
    await tabs.openFile(adapter, 'note.md');

    tabs.updateTabContent('note.md', 'v2');
    await tabs.saveTab(adapter, 'note.md');
    assert.equal(tabs.activeTab?.isDirty, false);

    // Simulate external disk mutation immediately after save -> suppressed by self-write window
    adapter.files.set('note.md', 'stale-watcher-echo');
    await tabs.reloadTabFromDiskIfClean(adapter, 'note.md');
    assert.equal(tabs.activeTab?.content, 'v2');

    // Dirty edits are never overwritten by external disk changes
    tabs.updateTabContent('note.md', 'unsaved-typing');
    assert.equal(tabs.activeTab?.isDirty, true);
    await tabs.reloadTabFromDiskIfClean(adapter, 'note.md');
    assert.equal(tabs.activeTab?.content, 'unsaved-typing');
  });

  it('reorders open tabs cleanly while preserving activeTabPath and ignoring out-of-range indices', async () => {
    const tabs = useTabsStore();
    const adapter = createMockVaultAdapter({
      'a.md': '# A',
      'b.md': '# B',
      'c.md': '# C',
    });
    await tabs.openFile(adapter, 'a.md');
    await tabs.openFile(adapter, 'b.md');
    await tabs.openFile(adapter, 'c.md');
    tabs.setActiveTab('b.md');

    tabs.reorderTab(0, 2);
    assert.deepEqual(
      tabs.openTabs.map((t) => t.path),
      ['b.md', 'c.md', 'a.md']
    );
    assert.equal(tabs.activeTabPath, 'b.md');

    tabs.reorderTab(2, 0);
    assert.deepEqual(
      tabs.openTabs.map((t) => t.path),
      ['a.md', 'b.md', 'c.md']
    );

    // Out-of-range / no-op indices must be safely ignored
    tabs.reorderTab(-1, 1);
    tabs.reorderTab(0, 99);
    tabs.reorderTab(1, 1);
    assert.deepEqual(
      tabs.openTabs.map((t) => t.path),
      ['a.md', 'b.md', 'c.md']
    );
  });
});

describe('useShellStore expanded folder sync & validateEntryName', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('preserves expanded folder state across rename/move and prunes on delete', () => {
    const shell = useShellStore();
    shell.expandDir('projects/web/src');
    shell.expandDir('notes');

    shell.remapExpandedDirs('projects', 'archive/projects');
    assert.equal(shell.isDirExpanded('projects'), false);
    assert.equal(shell.isDirExpanded('archive/projects'), true);
    assert.equal(shell.isDirExpanded('archive/projects/web'), true);
    assert.equal(shell.isDirExpanded('archive/projects/web/src'), true);
    assert.equal(shell.isDirExpanded('notes'), true);

    shell.pruneExpandedDirs('archive/projects');
    assert.equal(shell.isDirExpanded('archive/projects'), false);
    assert.equal(shell.isDirExpanded('archive/projects/web/src'), false);
    assert.equal(shell.isDirExpanded('notes'), true);
  });

  it('validateEntryName rejects /, \\, .., empty names, and control chars while allowing valid names', () => {
    assert.throws(() => validateEntryName(''));
    assert.throws(() => validateEntryName('   '));
    assert.throws(() => validateEntryName('.'));
    assert.throws(() => validateEntryName('..'));
    assert.throws(() => validateEntryName('a/b'));
    assert.throws(() => validateEntryName('a\\b'));
    assert.throws(() => validateEntryName('bad\x00name'));
    assert.throws(() => validateEntryName('bad:name'));
    assert.equal(validateEntryName('  Ghi chú 2027.md  '), 'Ghi chú 2027.md');
    assert.equal(validateEntryName('.env'), '.env');
  });
});
