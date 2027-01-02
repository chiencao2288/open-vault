import type { StoreCatalogEntry } from '../types';

/**
 * Optional remote registry endpoint. When replaced with a live HTTPS endpoint,
 * {@link fetchStoreCatalog} can fetch directly from it via `hostFetch`.
 */
export const STORE_API_URL: string | null = null;

/**
 * Curated mock Marketplace catalog containing 6 playable External plugins demonstrating
 * Open Vault's full capabilities:
 * - Shared Provider export (`ai-chat-provider` exporting `ai.chat` with `secrets:storage`)
 * - Shared Provider consumer (`ai-note-summarizer` requesting `ai.chat` bound in 1 step!)
 * - Virtual tab views, Right Sidebar panels, Status Bar & Ribbon slots.
 */
const MOCK_STORE_CATALOG: StoreCatalogEntry[] = [
  {
    id: 'ai-chat-provider',
    name: 'OpenAI / Local LLM Provider',
    version: '1.2.0',
    author: 'Open Vault Community',
    category: 'ai',
    summaryVi:
      'Cung cấp Provider "ai.chat" dùng chung cho toàn bộ Vault và lưu API Key an toàn trong Keystore AES-256-GCM.',
    summaryEn:
      'Exports a shared "ai.chat" Provider for other plugins while storing API keys inside the AES-256-GCM Keystore.',
    downloads: 18420,
    verified: true,
    bundle: {
      manifestJson: JSON.stringify(
        {
          id: 'ai-chat-provider',
          name: 'OpenAI / Local LLM Provider',
          version: '1.2.0',
          author: 'Open Vault Community',
          description:
            'Exports a shared ai.chat Provider with AES-256-GCM encrypted API key storage.',
          main: 'main.js',
          permissions: {
            required: ['secrets:storage', 'settings:storage', 'ui:notify'],
            optional: ['net:fetch'],
            reasons: {
              'secrets:storage': 'Store your LLM API key encrypted inside Open Vault Keystore.',
              'settings:storage': 'Save selected model name and endpoint preferences.',
              'ui:notify': 'Show provider readiness and configuration alerts.',
              'net:fetch': 'Optional: call remote OpenAI-compatible endpoints.',
            },
          },
          providers: {
            export: [
              {
                id: 'ai.chat',
                label: 'OpenAI / Local LLM',
                description: 'Generates summaries, outlines, and completions via ai.chat.',
                methods: ['complete', 'summarize'],
              },
            ],
          },
        },
        null,
        2
      ),
      mainJs: `export default {
  async activate(ctx) {
    ctx.settings.registerTab({
      title: 'OpenAI / Local LLM Provider',
      description: 'Configure model preferences. API secrets remain isolated inside Keystore.',
      fields: [
        { key: 'model', label: 'Model', type: 'select', defaultValue: 'gpt-4o-mini', options: [
          { label: 'GPT-4o Mini', value: 'gpt-4o-mini' },
          { label: 'Local Ollama (Llama 3)', value: 'llama3-local' },
          { label: 'Mock Offline Demo', value: 'mock-offline' }
        ]},
        { key: 'temperature', label: 'Temperature (0-1)', type: 'number', defaultValue: 0.3 }
      ]
    });

    ctx.providers.register({
      id: 'ai.chat',
      label: 'OpenAI / Local LLM',
      description: 'Shared AI completion provider',
      methods: {
        async summarize(payload) {
          const text = String((payload && payload.text) || '').trim();
          const lines = text.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);
          const preview = lines.slice(0, 3).join(' • ') || 'Empty note';
          const data = await ctx.settings.getData();
          const model = (data && data.model) || 'gpt-4o-mini';
          return {
            model,
            summary: '[' + model + '] ' + preview.slice(0, 220),
            lineCount: lines.length,
          };
        },
        async complete(payload) {
          const prompt = String((payload && payload.prompt) || '');
          return { text: 'Completed response for: ' + prompt.slice(0, 120) };
        }
      }
    });

    ctx.commands.register({
      id: 'store-demo-key',
      title: 'Save Demo API Key to Keystore',
      run: async () => {
        await ctx.secrets.set('openai_api_key', 'sk-demo-local-' + Date.now());
        const keys = await ctx.secrets.list();
        ctx.notify.success('Keystore Updated', 'Stored keys: ' + keys.join(', '));
      }
    });
  }
};`,
    },
  },
  {
    id: 'ai-note-summarizer',
    name: 'AI Note Summarizer',
    version: '1.0.4',
    author: 'Open Vault Community',
    category: 'ai',
    summaryVi:
      'Tóm tắt nhanh ghi chú đang mở ở thanh bên phải bằng cách kết nối Provider "ai.chat" mà không cần nhập lại API key.',
    summaryEn:
      'Summarizes the active note in a right sidebar panel by calling a connected "ai.chat" Provider without handling API keys.',
    downloads: 12940,
    verified: true,
    bundle: {
      manifestJson: JSON.stringify(
        {
          id: 'ai-note-summarizer',
          name: 'AI Note Summarizer',
          version: '1.0.4',
          author: 'Open Vault Community',
          description: 'Summarizes active notes using any connected ai.chat Provider.',
          main: 'main.js',
          permissions: {
            required: ['vault:read', 'ui:view', 'ui:notify'],
            reasons: {
              'vault:read': 'Read the active Markdown note to send to your connected AI provider.',
              'ui:view': 'Add the AI Summary panel to the right sidebar.',
              'ui:notify': 'Notify when a summary finishes or if no provider is bound.',
            },
          },
          providers: {
            request: [
              {
                slot: 'llm',
                providerId: 'ai.chat',
                label: 'AI Chat Provider',
                description: 'Used to generate note summaries securely without exposing API keys.',
                required: true,
              },
            ],
          },
        },
        null,
        2
      ),
      mainJs: `export default {
  async activate(ctx) {
    const panel = ctx.sidebar.registerPanel({
      id: 'summary',
      side: 'right',
      title: 'AI Summary',
      icon: 'sparkles',
      order: 60,
      view: {
        html: '<div style="padding:12px;display:flex;flex-direction:column;gap:10px;"><button id="run" style="padding:8px 12px;border-radius:6px;border:0;background:var(--vs-accent);color:var(--vs-accent-fg);font-weight:600;cursor:pointer;">Summarize Active Note</button><div id="out" style="font-size:12.5px;line-height:1.5;color:var(--vs-text-secondary);white-space:pre-wrap;">Click the button above to summarize the active note via your bound ai.chat provider.</div></div>',
        script: 'document.getElementById("run").addEventListener("click", () => window.vs.send("run", {})); window.vs.on("result", (p) => { document.getElementById("out").textContent = p.text; });'
      },
      onMessage: async (event) => {
        if (event !== 'run') return;
        const activePath = await ctx.workspace.getActiveFile();
        if (!activePath) {
          panel.postMessage('result', { text: 'Open a note first to summarize it.' });
          return;
        }
        try {
          const text = await ctx.vault.readFile(activePath);
          const res = await ctx.providers.call('llm', 'summarize', { text });
          panel.postMessage('result', { text: res.summary + '\\n\\n(' + res.lineCount + ' lines analyzed)' });
        } catch (err) {
          panel.postMessage('result', { text: 'Error: ' + String(err.message || err) });
        }
      }
    });

    ctx.commands.register({
      id: 'summarize-active',
      title: 'Summarize Active Note (AI)',
      shortcut: 'Ctrl+Shift+U',
      run: async () => {
        const activePath = await ctx.workspace.getActiveFile();
        if (!activePath) {
          ctx.notify.warn('AI Summarizer', 'No active note open.');
          return;
        }
        const text = await ctx.vault.readFile(activePath);
        const res = await ctx.providers.call('llm', 'summarize', { text });
        ctx.notify.success('AI Summary', res.summary);
      }
    });
  }
};`,
    },
  },
  {
    id: 'kanban-board',
    name: 'Kanban Task Board',
    version: '2.1.0',
    author: 'Workflow Labs',
    category: 'productivity',
    summaryVi:
      'Bảng Kanban trực quan kéo thả công việc dưới dạng tab ảo ngay trong không gian làm việc.',
    summaryEn:
      'Visual Kanban task board rendered as a native virtual workspace tab.',
    downloads: 24310,
    verified: true,
    bundle: {
      manifestJson: JSON.stringify(
        {
          id: 'kanban-board',
          name: 'Kanban Task Board',
          version: '2.1.0',
          author: 'Workflow Labs',
          description: 'Visual Kanban board rendered inside a sandboxed virtual tab.',
          main: 'main.js',
          permissions: {
            required: ['ui:view', 'settings:storage'],
            reasons: {
              'ui:view': 'Open the Kanban workspace tab and left ribbon shortcut.',
              'settings:storage': 'Persist your board columns and cards locally.',
            },
          },
        },
        null,
        2
      ),
      mainJs: `export default {
  async activate(ctx) {
    ctx.workspace.registerView({
      id: 'board',
      title: 'Kanban Board',
      icon: 'kanban',
      view: {
        html: '<div style="padding:20px;display:grid;grid-template-columns:repeat(3,minmax(180px,1fr));gap:14px;">'
          + '<div style="background:var(--vs-bg-surface);border:1px solid var(--vs-border);border-radius:8px;padding:12px;"><h4 style="margin:0 0 8px;">To Do</h4><div style="padding:8px;border-radius:6px;background:var(--vs-bg-app);border:1px solid var(--vs-border);font-size:12.5px;">Design Micro-Kernel Slots</div></div>'
          + '<div style="background:var(--vs-bg-surface);border:1px solid var(--vs-border);border-radius:8px;padding:12px;"><h4 style="margin:0 0 8px;">In Progress</h4><div style="padding:8px;border-radius:6px;background:var(--vs-bg-app);border:1px solid var(--vs-border);font-size:12.5px;">Audit Sandbox CSP</div></div>'
          + '<div style="background:var(--vs-bg-surface);border:1px solid var(--vs-border);border-radius:8px;padding:12px;"><h4 style="margin:0 0 8px;">Done</h4><div style="padding:8px;border-radius:6px;background:var(--vs-bg-app);border:1px solid var(--vs-border);font-size:12.5px;">Encrypted Keystore Ready</div></div>'
          + '</div>'
      }
    });
    ctx.ribbon.addAction({
      id: 'open-board',
      side: 'left',
      label: 'Kanban Board',
      icon: 'kanban',
      order: 40,
      onClick: () => ctx.workspace.openView('board')
    });
  }
};`,
    },
  },
  {
    id: 'git-sync-helper',
    name: 'Git Sync Status',
    version: '1.4.2',
    author: 'SyncCraft',
    category: 'sync',
    summaryVi:
      'Theo dõi trạng thái đồng bộ Vault trên thanh trạng thái và cấu hình lịch sao lưu tự động.',
    summaryEn:
      'Displays live Vault sync status in the status bar with configurable backup reminders.',
    downloads: 9760,
    verified: true,
    bundle: {
      manifestJson: JSON.stringify(
        {
          id: 'git-sync-helper',
          name: 'Git Sync Status',
          version: '1.4.2',
          author: 'SyncCraft',
          description: 'Status bar sync badge and quick snapshot notification.',
          main: 'main.js',
          permissions: {
            required: ['ui:view', 'ui:notify', 'settings:storage'],
            optional: ['secrets:storage'],
            reasons: {
              'ui:view': 'Display sync status indicator on the bottom Status Bar.',
              'ui:notify': 'Notify when a sync check completes.',
              'settings:storage': 'Store remote branch and interval settings.',
              'secrets:storage': 'Optional: store Personal Access Token securely in Keystore.',
            },
          },
        },
        null,
        2
      ),
      mainJs: `export default {
  async activate(ctx) {
    ctx.settings.registerTab({
      title: 'Git Sync Status',
      fields: [
        { key: 'branch', label: 'Target Branch', type: 'text', defaultValue: 'main' },
        { key: 'autoNotify', label: 'Notify on save', type: 'boolean', defaultValue: false }
      ]
    });
    ctx.statusBar.register({
      id: 'sync-indicator',
      label: 'Sync Ready',
      align: 'right',
      priority: 40,
      onClick: () => ctx.notify.success('Git Sync', 'Vault working tree is up to date.')
    });
  }
};`,
    },
  },
  {
    id: 'spaced-flashcards',
    name: 'Spaced Flashcards',
    version: '1.1.0',
    author: 'MemoryLab',
    category: 'learning',
    summaryVi:
      'Biến các câu hỏi và ghi chú Markdown thành thẻ ghi nhớ lặp lại ngắt quãng ngay trong Vault.',
    summaryEn:
      'Turn Markdown notes into interactive spaced-repetition flashcards inside your Vault.',
    downloads: 7540,
    bundle: {
      manifestJson: JSON.stringify(
        {
          id: 'spaced-flashcards',
          name: 'Spaced Flashcards',
          version: '1.1.0',
          author: 'MemoryLab',
          description: 'Interactive spaced-repetition study deck powered by your notes.',
          main: 'main.js',
          permissions: {
            required: ['vault:read', 'ui:view'],
            reasons: {
              'vault:read': 'Scan Markdown files for flashcard prompts.',
              'ui:view': 'Open the Flashcards review deck tab.',
            },
          },
        },
        null,
        2
      ),
      mainJs: `export default {
  async activate(ctx) {
    ctx.workspace.registerView({
      id: 'deck',
      title: 'Flashcards',
      icon: 'graduation-cap',
      view: {
        html: '<div style="padding:28px;max-width:520px;margin:0 auto;text-align:center;"><div style="padding:24px;border-radius:10px;border:1px solid var(--vs-border-strong);background:var(--vs-bg-surface);"><div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:var(--vs-text-muted);">Question</div><h3 style="margin:12px 0;">What isolates External plugins in Open Vault?</h3><p id="ans" style="display:none;color:var(--vs-accent);margin-top:12px;">Opaque-origin sandboxed iframes + strict CSP + nonce-verified RPC.</p><button id="flip" style="margin-top:14px;padding:7px 14px;border-radius:6px;border:0;background:var(--vs-accent);color:var(--vs-accent-fg);cursor:pointer;">Reveal Answer</button></div></div>',
        script: 'document.getElementById("flip").addEventListener("click", () => { document.getElementById("ans").style.display = "block"; });'
      }
    });
    ctx.commands.register({
      id: 'open-deck',
      title: 'Start Flashcards Review',
      run: () => ctx.workspace.openView('deck')
    });
  }
};`,
    },
  },
  {
    id: 'daily-journal',
    name: 'Daily Journal',
    version: '1.3.1',
    author: 'Open Vault Community',
    category: 'utility',
    summaryVi:
      'Mở hoặc tự động tạo ghi chú nhật ký theo ngày (YYYY-MM-DD.md) chỉ với một nút bấm trên thanh trái.',
    summaryEn:
      'Opens or creates today\'s dated journal note (YYYY-MM-DD.md) with a single click from the left rail.',
    downloads: 15890,
    verified: true,
    bundle: {
      manifestJson: JSON.stringify(
        {
          id: 'daily-journal',
          name: 'Daily Journal',
          version: '1.3.1',
          author: 'Open Vault Community',
          description: 'One-click daily journal note creation and quick navigation.',
          main: 'main.js',
          permissions: {
            required: ['vault:read', 'vault:write', 'ui:view', 'ui:notify'],
            reasons: {
              'vault:read': 'Check whether today\'s journal file already exists.',
              'vault:write': 'Create today\'s dated Markdown note automatically.',
              'ui:view': 'Add the Daily Journal shortcut to the left ribbon.',
              'ui:notify': 'Confirm when a new daily journal note is created.',
            },
          },
        },
        null,
        2
      ),
      mainJs: `export default {
  async activate(ctx) {
    async function openToday() {
      const today = new Date().toISOString().slice(0, 10);
      const path = 'Journal/' + today + '.md';
      if (!(await ctx.vault.exists(path))) {
        await ctx.vault.mkdir('Journal');
        await ctx.vault.writeFile(path, '# ' + today + '\\n\\n## Highlights\\n- \\n\\n## Notes\\n');
        ctx.notify.success('Daily Journal', 'Created ' + path);
      }
      await ctx.workspace.openFile(path);
    }

    ctx.ribbon.addAction({
      id: 'today',
      side: 'left',
      label: 'Daily Journal',
      icon: 'calendar',
      order: 35,
      onClick: openToday
    });
    ctx.commands.register({
      id: 'open-today',
      title: 'Open Today\\'s Journal Note',
      shortcut: 'Ctrl+Shift+D',
      run: openToday
    });
  }
};`,
    },
  },
];

/**
 * Retrieves the plugin marketplace catalog for the `Cửa hàng` (Store) tab.
 *
 * Currently returns the curated embedded catalog so 1-step installation, permissions,
 * and Provider binding can be demonstrated offline. To connect a live marketplace API,
 * set {@link STORE_API_URL} and return `(await hostFetch(STORE_API_URL)).json()`.
 *
 * @returns Promise resolving to available {@link StoreCatalogEntry} items.
 */
export async function fetchStoreCatalog(): Promise<StoreCatalogEntry[]> {
  return MOCK_STORE_CATALOG.map((item) => ({
    ...item,
    bundle: { ...item.bundle },
  }));
}
