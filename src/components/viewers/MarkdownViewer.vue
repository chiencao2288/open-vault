<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import {
  AlertTriangle,
  BookMarked,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Flame,
  HelpCircle,
  Info,
  Lightbulb,
  ListTodo,
  Quote,
  SlidersHorizontal,
} from 'lucide-vue-next';
import type { OpenTab, VaultNode } from '../../types';
import { parseMarkdownBlocks, type CalloutType } from '../../lib/markdown/blocks';
import { toggleMarkdownCheckbox } from '../../lib/markdown/checkbox';
import { highlightCodeHtml } from '../../lib/markdown/highlight';
import { renderInlineMarkdownHtml } from '../../lib/markdown/inline';
import { renderMathHtml } from '../../lib/markdown/math';
import { useI18nStore } from '../../stores/i18n.store';
import { useVaultStore } from '../../stores/vault.store';
import CheckBox from '../ui/CheckBox.vue';

const props = defineProps<{
  tab: OpenTab;
}>();

const emit = defineEmits<{
  (e: 'change', nextContent: string): void;
}>();

const i18n = useI18nStore();
const vault = useVaultStore();

const blocks = computed(() => parseMarkdownBlocks(props.tab.content || ''));

// Collapsible state for frontmatter properties & foldable callouts
const frontmatterOpen = ref(true);
const calloutState = reactive<Record<number, boolean>>({});
const copiedCodeIdx = ref<number | null>(null);

// Resolved local Vault image blob URLs (relative path -> object URL)
const resolvedImages = reactive<Record<string, string>>({});

function isRelativeAssetPath(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  if (/^(https?:|blob:|data:|mailto:|#)/i.test(s)) return false;
  if (s.includes('..')) return false;
  return /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(s);
}

function resolveVaultAssetPath(rawSrc: string): string | null {
  const cleaned = rawSrc.trim().replace(/^\.\//, '');
  const currentDir = props.tab.path.includes('/')
    ? props.tab.path.slice(0, props.tab.path.lastIndexOf('/'))
    : '';

  const allFiles: string[] = [];
  const collect = (nodes: VaultNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'directory' && n.children) collect(n.children);
      else if (n.kind === 'file') allFiles.push(n.path);
    }
  };
  collect(vault.tree);

  const candidates = [
    currentDir ? `${currentDir}/${cleaned}` : cleaned,
    cleaned,
  ];
  for (const c of candidates) {
    if (allFiles.includes(c)) return c;
  }
  const lower = cleaned.toLowerCase();
  const byName = allFiles.find(
    (p) => p.toLowerCase() === lower || p.toLowerCase().endsWith(`/${lower}`)
  );
  return byName ?? null;
}

async function hydrateLocalImages(markdown: string): Promise<void> {
  if (!vault.adapter) return;
  const refs = new Set<string>();
  const stdRe = /!\[[^\]]*\]\(([^)]+)\)/g;
  const wikiRe = /!\[\[([^\]|]+?)(?:\|[^\]]+)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = stdRe.exec(markdown)) !== null) {
    const src = (m[1] || '').trim().split(/\s+/)[0] || '';
    if (isRelativeAssetPath(src)) refs.add(src);
  }
  while ((m = wikiRe.exec(markdown)) !== null) {
    const src = (m[1] || '').trim();
    if (isRelativeAssetPath(src)) refs.add(src);
  }

  for (const rawSrc of refs) {
    if (resolvedImages[rawSrc]) continue;
    const vaultPath = resolveVaultAssetPath(rawSrc);
    if (!vaultPath) continue;
    try {
      const url = await vault.adapter.readBinaryUrl(vaultPath);
      resolvedImages[rawSrc] = url;
    } catch {
      // Ignore unreadable asset
    }
  }
}

watch(
  () => [props.tab.path, props.tab.content],
  ([, content]) => {
    void hydrateLocalImages(String(content || ''));
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  for (const url of Object.values(resolvedImages)) {
    if (url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  }
});

function renderInline(text: string): string {
  return renderInlineMarkdownHtml(text, {
    resolveImageSrc: (rawSrc) => resolvedImages[rawSrc],
  });
}

function handleTextareaInput(event: Event): void {
  const target = event.target as HTMLTextAreaElement;
  emit('change', target.value);
}

function handleTextareaKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Tab') return;
  event.preventDefault();
  const el = event.target as HTMLTextAreaElement;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  const val = el.value;

  if (!event.shiftKey) {
    const next = val.slice(0, start) + '  ' + val.slice(end);
    emit('change', next);
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + 2;
    });
  } else {
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    if (val.slice(lineStart, lineStart + 2) === '  ') {
      const next = val.slice(0, lineStart) + val.slice(lineStart + 2);
      emit('change', next);
      requestAnimationFrame(() => {
        el.selectionStart = Math.max(lineStart, start - 2);
        el.selectionEnd = Math.max(lineStart, end - 2);
      });
    }
  }
}

function handleToggleTask(lineIndex?: number): void {
  if (typeof lineIndex !== 'number') return;
  const next = toggleMarkdownCheckbox(props.tab.content || '', lineIndex);
  emit('change', next);
}

function isCalloutOpen(idx: number, defaultOpen?: boolean): boolean {
  if (idx in calloutState) return calloutState[idx];
  return defaultOpen ?? true;
}

function toggleCallout(idx: number, defaultOpen?: boolean): void {
  calloutState[idx] = !isCalloutOpen(idx, defaultOpen);
}

async function copyCodeBlock(code: string, idx: number): Promise<void> {
  try {
    await navigator.clipboard?.writeText(code);
    copiedCodeIdx.value = idx;
    setTimeout(() => {
      if (copiedCodeIdx.value === idx) copiedCodeIdx.value = null;
    }, 1500);
  } catch {
    // Ignore clipboard error
  }
}

function findNoteByWikilink(target: string): string | null {
  const clean = target.trim().toLowerCase();
  const withMd = clean.endsWith('.md') ? clean : `${clean}.md`;
  const allFiles: string[] = [];
  const collect = (nodes: VaultNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'directory' && n.children) collect(n.children);
      else if (n.kind === 'file') allFiles.push(n.path);
    }
  };
  collect(vault.tree);

  return (
    allFiles.find((p) => p.toLowerCase() === clean || p.toLowerCase() === withMd) ??
    allFiles.find(
      (p) => p.toLowerCase().endsWith(`/${clean}`) || p.toLowerCase().endsWith(`/${withMd}`)
    ) ??
    null
  );
}

function handlePreviewClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null;
  if (!target) return;

  const wikiEl = target.closest<HTMLElement>('[data-vs-wikilink]');
  if (wikiEl) {
    event.preventDefault();
    const raw = wikiEl.getAttribute('data-vs-wikilink') || '';
    const [notePart, headingPart] = raw.split('#');
    if (notePart.trim()) {
      const matched = findNoteByWikilink(notePart);
      if (matched) {
        void vault.openFile(matched);
      }
    } else if (headingPart) {
      const headings = Array.from(document.querySelectorAll<HTMLElement>('[data-vs-heading]'));
      const found = headings.find(
        (h) => (h.getAttribute('data-vs-heading') || '').toLowerCase() === headingPart.trim().toLowerCase()
      );
      found?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    return;
  }

  const fnEl = target.closest<HTMLElement>('[data-vs-footnote]');
  if (fnEl) {
    event.preventDefault();
    const id = fnEl.getAttribute('data-vs-footnote');
    if (id) {
      document.getElementById(`vs-fn-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
}

function headingClass(level?: number): string {
  switch (level) {
    case 1:
      return 'text-[1.75em] font-semibold tracking-tight pb-2 mb-3 border-b border-[var(--vs-border)]';
    case 2:
      return 'text-[1.35em] font-semibold tracking-tight mt-6 mb-2.5';
    case 3:
      return 'text-[1.15em] font-semibold mt-5 mb-2';
    default:
      return 'text-[1em] font-semibold mt-4 mb-1.5 text-[var(--vs-text-secondary)]';
  }
}

function calloutMeta(type?: CalloutType): { border: string; bg: string; titleColor: string } {
  switch (type) {
    case 'tip':
    case 'success':
      return {
        border: 'border-emerald-500/45',
        bg: 'bg-emerald-500/8',
        titleColor: 'text-emerald-400',
      };
    case 'warning':
    case 'caution':
      return {
        border: 'border-amber-500/45',
        bg: 'bg-amber-500/8',
        titleColor: 'text-amber-400',
      };
    case 'danger':
    case 'bug':
      return {
        border: 'border-red-500/45',
        bg: 'bg-red-500/8',
        titleColor: 'text-red-400',
      };
    case 'important':
    case 'example':
      return {
        border: 'border-violet-500/45',
        bg: 'bg-violet-500/8',
        titleColor: 'text-violet-400',
      };
    case 'question':
      return {
        border: 'border-cyan-500/45',
        bg: 'bg-cyan-500/8',
        titleColor: 'text-cyan-400',
      };
    case 'quote':
      return {
        border: 'border-[var(--vs-border-strong)]',
        bg: 'bg-[var(--vs-bg-surface)]',
        titleColor: 'text-[var(--vs-text-secondary)]',
      };
    default:
      return {
        border: 'border-[var(--vs-accent)]/50',
        bg: 'bg-[var(--vs-accent-subtle)]',
        titleColor: 'text-[var(--vs-accent)]',
      };
  }
}

function calloutIcon(type?: CalloutType) {
  switch (type) {
    case 'tip':
      return Lightbulb;
    case 'success':
      return CheckCircle2;
    case 'warning':
    case 'caution':
      return AlertTriangle;
    case 'danger':
      return Flame;
    case 'bug':
      return Bug;
    case 'question':
      return HelpCircle;
    case 'todo':
      return ListTodo;
    case 'important':
    case 'example':
      return BookMarked;
    case 'quote':
      return Quote;
    default:
      return Info;
  }
}
</script>

<template>
  <div class="w-full h-full flex overflow-hidden">
    <!-- Source Markdown Editor Pane -->
    <div
      v-if="tab.mdMode === 'write' || tab.mdMode === 'split'"
      class="h-full flex flex-col min-w-0"
      :class="
        tab.mdMode === 'split'
          ? 'w-1/2 border-r border-[var(--vs-border)]'
          : 'w-full'
      "
    >
      <textarea
        :value="tab.content"
        :placeholder="
          tab.mdMode === 'split'
            ? i18n.t('viewer.mdSplitPlaceholder')
            : i18n.t('viewer.mdPlaceholder')
        "
        spellcheck="false"
        class="w-full h-full resize-none bg-transparent text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] font-mono text-[13.5px] leading-relaxed p-6 focus:outline-none select-text"
        @input="handleTextareaInput"
        @keydown="handleTextareaKeyDown"
      />
    </div>

    <!-- Rendered Markdown Preview Pane -->
    <div
      v-if="tab.mdMode === 'read' || tab.mdMode === 'split'"
      data-selectable="true"
      class="h-full overflow-y-auto min-w-0 select-text"
      :class="tab.mdMode === 'split' ? 'w-1/2' : 'w-full'"
      @click="handlePreviewClick"
    >
      <article
        class="mx-auto px-7 py-7 text-[var(--vs-text-primary)] leading-[1.7] space-y-3.5"
        :style="{
          maxWidth: 'var(--vs-note-max-width)',
          fontFamily: 'var(--vs-font-note)',
          fontSize: 'var(--vs-font-size-note)',
        }"
      >
        <template v-for="(block, idx) in blocks" :key="idx">
          <!-- YAML Frontmatter Properties -->
          <div
            v-if="block.kind === 'frontmatter' && block.properties?.length"
            class="rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] overflow-hidden text-[12.5px] mb-4"
          >
            <button
              type="button"
              class="w-full px-3 py-2 flex items-center gap-2 text-left text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer select-none"
              @click="frontmatterOpen = !frontmatterOpen"
            >
              <ChevronDown v-if="frontmatterOpen" :size="13" />
              <ChevronRight v-else :size="13" />
              <SlidersHorizontal :size="12" />
              <span>Properties</span>
            </button>
            <div v-if="frontmatterOpen" class="px-3 pb-2.5 pt-1 border-t border-[var(--vs-border)] space-y-1.5">
              <div
                v-for="prop in block.properties"
                :key="prop.key"
                class="flex items-start gap-3 py-0.5"
              >
                <span class="w-[110px] shrink-0 text-[var(--vs-text-muted)] font-mono text-[11.5px] truncate">
                  {{ prop.key }}
                </span>
                <div v-if="Array.isArray(prop.value)" class="flex flex-wrap gap-1.5 min-w-0">
                  <span
                    v-for="(val, vIdx) in prop.value"
                    :key="vIdx"
                    class="px-2 py-0.5 rounded-full text-[11.5px] bg-[var(--vs-accent-subtle)] text-[var(--vs-accent)] font-medium"
                  >
                    {{ val }}
                  </span>
                </div>
                <span v-else class="text-[var(--vs-text-primary)] break-words min-w-0">
                  {{ prop.value }}
                </span>
              </div>
            </div>
          </div>

          <!-- Heading -->
          <component
            :is="`h${Math.min(6, Math.max(1, block.level || 1))}`"
            v-else-if="block.kind === 'heading'"
            :data-vs-heading="block.text || ''"
            :class="headingClass(block.level)"
            v-html="renderInline(block.text || '')"
          />

          <!-- Paragraph -->
          <p
            v-else-if="block.kind === 'paragraph'"
            class="whitespace-pre-line text-[var(--vs-text-primary)]"
            v-html="renderInline(block.text || '')"
          />

          <!-- Obsidian / GitHub Callout -->
          <div
            v-else-if="block.kind === 'callout'"
            class="rounded-[var(--vs-radius-md)] border overflow-hidden"
            :class="[calloutMeta(block.calloutType).border, calloutMeta(block.calloutType).bg]"
          >
            <div
              class="px-3.5 py-2 flex items-center gap-2 text-[13px] font-semibold select-none"
              :class="[
                calloutMeta(block.calloutType).titleColor,
                block.collapsible ? 'cursor-pointer hover:opacity-90' : '',
              ]"
              @click="block.collapsible && toggleCallout(idx, block.defaultOpen)"
            >
              <component :is="calloutIcon(block.calloutType)" :size="15" class="shrink-0" />
              <span class="flex-1 min-w-0 truncate" v-html="renderInline(block.calloutTitle || 'Note')" />
              <template v-if="block.collapsible">
                <ChevronDown v-if="isCalloutOpen(idx, block.defaultOpen)" :size="14" class="shrink-0" />
                <ChevronRight v-else :size="14" class="shrink-0" />
              </template>
            </div>
            <div
              v-if="block.text && (!block.collapsible || isCalloutOpen(idx, block.defaultOpen))"
              class="px-3.5 pb-3 pt-0.5 text-[0.94em] text-[var(--vs-text-primary)] whitespace-pre-line leading-relaxed"
              v-html="renderInline(block.text)"
            />
          </div>

          <!-- Blockquote -->
          <blockquote
            v-else-if="block.kind === 'blockquote'"
            class="pl-4 py-1 border-l-2 border-[var(--vs-accent)] text-[var(--vs-text-secondary)] italic whitespace-pre-line"
            v-html="renderInline(block.text || '')"
          />

          <!-- GFM Table -->
          <div
            v-else-if="block.kind === 'table' && block.headers"
            class="w-full overflow-x-auto rounded-[var(--vs-radius-md)] border border-[var(--vs-border)]"
          >
            <table class="w-full border-collapse text-[0.9em]">
              <thead>
                <tr class="bg-[var(--vs-bg-surface)] border-b border-[var(--vs-border)]">
                  <th
                    v-for="(header, cIdx) in block.headers"
                    :key="cIdx"
                    class="px-3 py-2 font-semibold text-[var(--vs-text-primary)] border-r last:border-r-0 border-[var(--vs-border)]"
                    :style="{ textAlign: block.alignments?.[cIdx] || 'left' }"
                    v-html="renderInline(header)"
                  />
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(row, rIdx) in block.rows || []"
                  :key="rIdx"
                  class="border-b last:border-b-0 border-[var(--vs-border)] even:bg-[var(--vs-bg-surface)]/45"
                >
                  <td
                    v-for="(cell, cIdx) in row"
                    :key="cIdx"
                    class="px-3 py-1.5 text-[var(--vs-text-primary)] border-r last:border-r-0 border-[var(--vs-border)]"
                    :style="{ textAlign: block.alignments?.[cIdx] || 'left' }"
                    v-html="renderInline(cell)"
                  />
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Syntax-Highlighted Fenced Code Block with Copy Button -->
          <div
            v-else-if="block.kind === 'code'"
            class="group rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] overflow-hidden"
          >
            <div
              class="h-[28px] px-3 flex items-center justify-between border-b border-[var(--vs-border)] bg-[var(--vs-bg-sidebar)]/70 select-none"
            >
              <span class="text-[11px] font-mono uppercase tracking-wider text-[var(--vs-text-muted)]">
                {{ block.lang || 'code' }}
              </span>
              <button
                type="button"
                class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] text-[var(--vs-text-muted)] hover:text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] transition-colors cursor-pointer"
                @click="copyCodeBlock(block.text || '', idx)"
              >
                <Check v-if="copiedCodeIdx === idx" :size="12" class="text-emerald-400" />
                <Copy v-else :size="12" />
                <span>{{ copiedCodeIdx === idx ? 'Copied' : 'Copy' }}</span>
              </button>
            </div>
            <pre class="p-3.5 overflow-x-auto text-[12.5px] font-mono leading-relaxed m-0"><code v-html="highlightCodeHtml(block.text || '', block.lang || '')" /></pre>
          </div>

          <!-- Display Math Block ($$ ... $$) -->
          <div
            v-else-if="block.kind === 'math'"
            class="py-3 px-4 rounded-[var(--vs-radius-md)] bg-[var(--vs-bg-surface)]/60 border border-[var(--vs-border)] overflow-x-auto text-center vs-math-display"
            v-html="renderMathHtml(block.text || '')"
          />

          <!-- Nested Task List -->
          <ul
            v-else-if="block.kind === 'task-list'"
            class="space-y-1.5 list-none pl-0"
          >
            <li
              v-for="(item, itemIdx) in block.items || []"
              :key="itemIdx"
              class="flex items-start gap-2.5"
              :style="{ marginLeft: `${(item.indent || 0) * 20}px` }"
            >
              <CheckBox
                :checked="Boolean(item.checked)"
                :aria-label="item.text || 'Task'"
                class="mt-1"
                @change="handleToggleTask(item.lineIndex)"
              />
              <span
                :class="item.checked ? 'line-through text-[var(--vs-text-muted)]' : ''"
                v-html="renderInline(item.text || '')"
              />
            </li>
          </ul>

          <!-- Nested Unordered List -->
          <ul
            v-else-if="block.kind === 'ul'"
            class="list-disc pl-6 space-y-1"
          >
            <li
              v-for="(item, itemIdx) in block.items || []"
              :key="itemIdx"
              :style="{ marginLeft: `${(item.indent || 0) * 18}px` }"
              v-html="renderInline(item.text || '')"
            />
          </ul>

          <!-- Nested Ordered List -->
          <ol
            v-else-if="block.kind === 'ol'"
            class="list-decimal pl-6 space-y-1"
          >
            <li
              v-for="(item, itemIdx) in block.items || []"
              :key="itemIdx"
              :style="{ marginLeft: `${(item.indent || 0) * 18}px` }"
              v-html="renderInline(item.text || '')"
            />
          </ol>

          <!-- Definition List -->
          <dl
            v-else-if="block.kind === 'deflist' && block.definitions?.length"
            class="space-y-2.5"
          >
            <template v-for="(def, dIdx) in block.definitions" :key="dIdx">
              <dt
                class="font-semibold text-[var(--vs-text-primary)]"
                v-html="renderInline(def.term)"
              />
              <dd
                v-for="(desc, descIdx) in def.definitions"
                :key="descIdx"
                class="pl-4 border-l-2 border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)]"
                v-html="renderInline(desc)"
              />
            </template>
          </dl>

          <!-- Footnotes Footer Section -->
          <section
            v-else-if="block.kind === 'footnotes' && block.footnotes?.length"
            class="mt-8 pt-4 border-t border-[var(--vs-border)] space-y-1.5 text-[0.86em] text-[var(--vs-text-secondary)]"
          >
            <div
              v-for="fn in block.footnotes"
              :id="`vs-fn-${fn.id}`"
              :key="fn.id"
              class="flex items-start gap-2"
            >
              <span class="font-mono text-[var(--vs-accent)] shrink-0">[{{ fn.id }}]</span>
              <span v-html="renderInline(fn.text)" />
            </div>
          </section>

          <!-- Horizontal Rule -->
          <hr
            v-else-if="block.kind === 'hr'"
            class="border-0 border-t border-[var(--vs-border)] my-5"
          />
        </template>
      </article>
    </div>
  </div>
</template>
