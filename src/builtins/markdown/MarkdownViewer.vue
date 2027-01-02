<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, watch } from 'vue';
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
import {
  eventBus,
  getParentPath,
  isReservedVaultShellPath,
  joinRelPath,
  openExternalUrl,
  providerBroker,
  useI18nStore,
  useOverlayStore,
  useVaultStore,
  validateEntryName,
  type OpenTab,
  type VaultNode,
} from '../../core';
import { parseMarkdownBlocks, type CalloutType } from './parser/blocks';
import { toggleMarkdownCheckbox } from './parser/checkbox';
import { highlightCodeHtml } from './parser/highlight';
import { renderInlineMarkdownHtml } from './parser/inline';
import { renderMathHtml } from './parser/math';
import { stripHeadingMarkdown } from './parser/outline';

const props = defineProps<{
  tab: OpenTab;
}>();

const emit = defineEmits<{
  (e: 'change', nextContent: string): void;
  (e: 'save'): void;
}>();

const i18n = useI18nStore();
const overlay = useOverlayStore();
const vault = useVaultStore();

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const previewContainerRef = ref<HTMLDivElement | null>(null);
const isComposing = ref(false);

const blocks = computed(() => {
  if (props.tab.mdMode === 'write') return [];
  return parseMarkdownBlocks(props.tab.content || '');
});

// Progressive chunked rendering for giant documents (> 64 blocks) so opening or
// switching to a 10,000-line note stays instant and keeps DOM memory lean.
const INITIAL_VISIBLE_BLOCKS = 64;
const VISIBLE_BLOCK_STEP = 80;
const visibleBlockLimit = ref<number>(INITIAL_VISIBLE_BLOCKS);

// Bounded per-render memo caches so scrolling, toggling callouts, or copying code
// never re-runs inline regexes, syntax highlighting, or math rendering on unchanged blocks.
const MAX_RENDER_CACHE_ENTRIES = 600;
const inlineHtmlCache = new Map<string, string>();
const codeHtmlCache = new Map<string, string>();
const mathHtmlCache = new Map<string, string>();
const resolvedImagesVersion = ref<number>(0);

function clearRenderCaches(): void {
  inlineHtmlCache.clear();
  codeHtmlCache.clear();
  mathHtmlCache.clear();
}

function renderCodeMemo(code: string, lang: string): string {
  const key = `${lang}\0${code}`;
  const cached = codeHtmlCache.get(key);
  if (cached !== undefined) return cached;
  const html = highlightCodeHtml(code, lang);
  if (codeHtmlCache.size >= MAX_RENDER_CACHE_ENTRIES) codeHtmlCache.clear();
  codeHtmlCache.set(key, html);
  return html;
}

function renderMathMemo(expr: string): string {
  const cached = mathHtmlCache.get(expr);
  if (cached !== undefined) return cached;
  const html = renderMathHtml(expr);
  if (mathHtmlCache.size >= MAX_RENDER_CACHE_ENTRIES) mathHtmlCache.clear();
  mathHtmlCache.set(expr, html);
  return html;
}

const visibleBlocks = computed(() => {
  const all = blocks.value;
  if (all.length <= visibleBlockLimit.value) return all;
  return all.slice(0, visibleBlockLimit.value);
});

const hasMoreBlocks = computed(() => blocks.value.length > visibleBlockLimit.value);

function handlePreviewScroll(): void {
  const el = previewContainerRef.value;
  if (!el || !hasMoreBlocks.value) return;
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 700) {
    visibleBlockLimit.value = Math.min(
      blocks.value.length,
      visibleBlockLimit.value + VISIBLE_BLOCK_STEP
    );
  }
}

watch(
  () => props.tab.path,
  () => {
    visibleBlockLimit.value = INITIAL_VISIBLE_BLOCKS;
  }
);

// Collapsible state for frontmatter properties & foldable callouts
const frontmatterOpen = ref(true);
const calloutState = reactive<Record<number, boolean>>({});
const copiedCodeIdx = ref<number | null>(null);
let copiedCodeTimer: ReturnType<typeof setTimeout> | null = null;
let headingScrollTimer: ReturnType<typeof setTimeout> | null = null;
let imageHydrateTimer: ReturnType<typeof setTimeout> | null = null;

// Resolved local Vault image blob URLs (raw Markdown src -> blob URL)
const resolvedImages = reactive<Record<string, string>>({});
let hydrationSeq = 0;
let isUnmounted = false;

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;

function collectVaultFilePaths(): string[] {
  const allFiles: string[] = [];
  const walk = (nodes: VaultNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'directory' && n.children) walk(n.children);
      else if (n.kind === 'file') allFiles.push(n.path);
    }
  };
  walk(vault.tree);
  return allFiles;
}

/**
 * Resolves a relative or vault-root-anchored path against `baseDir`, decoding URL escapes
 * (such as `%20`) and rejecting paths that traverse above the Vault root.
 */
function resolveRelativeVaultPath(baseDir: string, rawPath: string): string | null {
  let decoded = rawPath.trim();
  if (decoded.startsWith('<') && decoded.endsWith('>')) {
    decoded = decoded.slice(1, -1).trim();
  }
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep raw path when percent-encoding is malformed
  }
  decoded = decoded.replace(/[?#].*$/, '').replace(/\\/g, '/').trim();
  if (!decoded || decoded.includes('\0')) return null;

  const isRootAnchored = decoded.startsWith('/');
  const baseParts = isRootAnchored ? [] : baseDir.split('/').filter(Boolean);
  const relParts = decoded.split('/');
  const stack = [...baseParts];

  for (const seg of relParts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(seg);
    }
  }
  return stack.join('/');
}

function isLocalVaultImageRef(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  if (/^(https?:|blob:|data:|mailto:|#)/i.test(s)) return false;
  const withoutQuery = s.replace(/[?#].*$/, '');
  return IMAGE_EXT_RE.test(withoutQuery);
}

function resolveVaultAssetPath(rawSrc: string, allFiles: string[]): string | null {
  const currentDir = getParentPath(props.tab.path);
  const normalizedFromBase = resolveRelativeVaultPath(currentDir, rawSrc);
  const normalizedFromRoot = resolveRelativeVaultPath('', rawSrc);

  const candidates = [normalizedFromBase, normalizedFromRoot].filter(
    (c): c is string => Boolean(c) && !isReservedVaultShellPath(c)
  );

  for (const c of candidates) {
    if (allFiles.includes(c)) return c;
  }

  // Case-insensitive exact or basename fallback
  for (const c of candidates) {
    const lower = c.toLowerCase();
    const matched = allFiles.find(
      (p) =>
        !isReservedVaultShellPath(p) &&
        (p.toLowerCase() === lower || p.toLowerCase().endsWith(`/${lower}`))
    );
    if (matched) return matched;
  }

  return null;
}

function revokeAllResolvedImages(): void {
  let removed = false;
  for (const key of Object.keys(resolvedImages)) {
    const url = resolvedImages[key];
    if (url && url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
    delete resolvedImages[key];
    removed = true;
  }
  if (removed) {
    inlineHtmlCache.clear();
    resolvedImagesVersion.value += 1;
  }
}

async function hydrateLocalImages(markdown: string): Promise<void> {
  const seq = ++hydrationSeq;
  if (!vault.adapter) return;

  // Fast-path: skip scanning large documents that contain no Markdown/wiki image syntax
  if (!markdown.includes('![')) {
    revokeAllResolvedImages();
    return;
  }

  const refs = new Set<string>();
  const stdRe = /!\[[^\]]*\]\(([^)\n]+)\)/g;
  const wikiRe = /!\[\[([^\]|\n]+?)(?:\|[^\]\n]+)?\]\]/g;
  let m: RegExpExecArray | null;

  while ((m = stdRe.exec(markdown)) !== null) {
    let dest = (m[1] || '').trim().replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
    if (dest.startsWith('<') && dest.endsWith('>')) dest = dest.slice(1, -1).trim();
    if (isLocalVaultImageRef(dest)) refs.add(dest);
  }
  while ((m = wikiRe.exec(markdown)) !== null) {
    const src = (m[1] || '').trim();
    if (isLocalVaultImageRef(src)) refs.add(src);
  }

  let imagesChanged = false;
  // Revoke stale blob URLs no longer referenced by this document
  for (const existingKey of Object.keys(resolvedImages)) {
    if (!refs.has(existingKey)) {
      const staleUrl = resolvedImages[existingKey];
      if (staleUrl && staleUrl.startsWith('blob:')) {
        URL.revokeObjectURL(staleUrl);
      }
      delete resolvedImages[existingKey];
      imagesChanged = true;
    }
  }
  if (imagesChanged) {
    inlineHtmlCache.clear();
    resolvedImagesVersion.value += 1;
  }

  const uncachedRefs: string[] = [];
  for (const rawSrc of refs) {
    if (!resolvedImages[rawSrc]) uncachedRefs.push(rawSrc);
  }
  if (uncachedRefs.length === 0) return;

  const allFiles = collectVaultFilePaths();
  for (const rawSrc of uncachedRefs) {
    const vaultPath = resolveVaultAssetPath(rawSrc, allFiles);
    if (!vaultPath) continue;
    try {
      const url = await vault.adapter.readBinaryUrl(vaultPath);
      if (isUnmounted || seq !== hydrationSeq) {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        return;
      }
      resolvedImages[rawSrc] = url;
      inlineHtmlCache.clear();
      resolvedImagesVersion.value += 1;
    } catch {
      // Ignore unreadable image asset
    }
  }
}

function scheduleHydrateLocalImages(markdown: string, immediate = false): void {
  if (imageHydrateTimer !== null) {
    window.clearTimeout(imageHydrateTimer);
    imageHydrateTimer = null;
  }
  if (immediate || !markdown.includes('![')) {
    void hydrateLocalImages(markdown);
    return;
  }
  imageHydrateTimer = window.setTimeout(() => {
    imageHydrateTimer = null;
    void hydrateLocalImages(props.tab.content || '');
  }, 240);
}

// Keep textarea DOM value synced without clobbering IME composition or native Undo stack
onMounted(() => {
  if (textareaRef.value) {
    textareaRef.value.value = props.tab.content || '';
  }
});

watch(
  () => props.tab.content,
  (nextVal) => {
    const el = textareaRef.value;
    const normalized = nextVal || '';
    if (el && !isComposing.value && el.value !== normalized) {
      const prevStart = el.selectionStart;
      const prevEnd = el.selectionEnd;
      const prevScrollTop = el.scrollTop;
      const hadFocus = document.activeElement === el;
      el.value = normalized;
      if (hadFocus) {
        const clampedStart = Math.min(prevStart, normalized.length);
        const clampedEnd = Math.min(prevEnd, normalized.length);
        el.setSelectionRange(clampedStart, clampedEnd);
      }
      el.scrollTop = prevScrollTop;
    }
  }
);

watch(
  () => props.tab.path,
  () => {
    for (const key of Object.keys(calloutState)) {
      delete calloutState[Number(key)];
    }
    copiedCodeIdx.value = null;
    if (copiedCodeTimer !== null) {
      window.clearTimeout(copiedCodeTimer);
      copiedCodeTimer = null;
    }
    clearRenderCaches();
    revokeAllResolvedImages();
    scheduleHydrateLocalImages(props.tab.content || '', true);
  }
);

watch(
  () => [props.tab.content, vault.tree] as const,
  ([content], prev) => {
    const isInitialOrTreeRefresh = !prev || prev[1] !== vault.tree;
    scheduleHydrateLocalImages(String(content || ''), isInitialOrTreeRefresh);
  },
  { immediate: true }
);

onDeactivated(() => {
  if (visibleBlockLimit.value > INITIAL_VISIBLE_BLOCKS) {
    visibleBlockLimit.value = INITIAL_VISIBLE_BLOCKS;
  }
  clearRenderCaches();
});

onBeforeUnmount(() => {
  isUnmounted = true;
  hydrationSeq++;
  if (copiedCodeTimer !== null) {
    window.clearTimeout(copiedCodeTimer);
    copiedCodeTimer = null;
  }
  if (headingScrollTimer !== null) {
    window.clearTimeout(headingScrollTimer);
    headingScrollTimer = null;
  }
  if (imageHydrateTimer !== null) {
    window.clearTimeout(imageHydrateTimer);
    imageHydrateTimer = null;
  }
  clearRenderCaches();
  revokeAllResolvedImages();
});

function renderInline(text: string): string {
  // Read version ref so Vue invalidates cached inline HTML when local images finish resolving
  void resolvedImagesVersion.value;
  const cached = inlineHtmlCache.get(text);
  if (cached !== undefined) return cached;
  const html = renderInlineMarkdownHtml(text, {
    resolveImageSrc: (rawSrc) => resolvedImages[rawSrc],
  });
  if (inlineHtmlCache.size >= MAX_RENDER_CACHE_ENTRIES) {
    inlineHtmlCache.clear();
  }
  inlineHtmlCache.set(text, html);
  return html;
}

function handleCompositionStart(): void {
  isComposing.value = true;
}

function handleCompositionEnd(event: CompositionEvent): void {
  isComposing.value = false;
  const target = event.target as HTMLTextAreaElement;
  emit('change', target.value);
}

function handleTextareaInput(event: Event): void {
  const inputEvent = event as InputEvent;
  if (isComposing.value || inputEvent.isComposing) return;
  const target = event.target as HTMLTextAreaElement;
  emit('change', target.value);
}

function handleTextareaKeyDown(event: KeyboardEvent): void {
  if (isComposing.value || event.isComposing) return;
  if (event.key !== 'Tab') return;

  event.preventDefault();
  const el = event.target as HTMLTextAreaElement;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  const val = el.value;
  const INDENT = '  ';

  if (!event.shiftKey) {
    if (start === end) {
      const next = val.slice(0, start) + INDENT + val.slice(end);
      el.value = next;
      el.setSelectionRange(start + INDENT.length, start + INDENT.length);
      emit('change', next);
      return;
    }

    // Multi-line or selected block indentation
    const blockStart = val.lastIndexOf('\n', start - 1) + 1;
    const effectiveEnd = end > start && val[end - 1] === '\n' ? end - 1 : end;
    const blockEndIdx = val.indexOf('\n', effectiveEnd);
    const blockEnd = blockEndIdx === -1 ? val.length : blockEndIdx;

    const lines = val.slice(blockStart, blockEnd).split('\n');
    const indented = lines.map((line) => `${INDENT}${line}`).join('\n');
    const next = val.slice(0, blockStart) + indented + val.slice(blockEnd);

    const newStart = start + INDENT.length;
    const newEnd = end + lines.length * INDENT.length;
    el.value = next;
    el.setSelectionRange(newStart, newEnd);
    emit('change', next);
    return;
  }

  // Shift+Tab: Outdent single line or multi-line selection block
  const blockStart = val.lastIndexOf('\n', start - 1) + 1;
  const effectiveEnd = end > start && val[end - 1] === '\n' ? end - 1 : end;
  const blockEndIdx = val.indexOf('\n', effectiveEnd);
  const blockEnd = blockEndIdx === -1 ? val.length : blockEndIdx;

  const lines = val.slice(blockStart, blockEnd).split('\n');
  let removedFirst = 0;
  let totalRemoved = 0;

  const outdentedLines = lines.map((line, idx) => {
    let removeCount = 0;
    if (line.startsWith(INDENT)) {
      removeCount = INDENT.length;
    } else if (line.startsWith('\t') || line.startsWith(' ')) {
      removeCount = 1;
    }
    if (idx === 0) removedFirst = removeCount;
    totalRemoved += removeCount;
    return line.slice(removeCount);
  });

  if (totalRemoved === 0) return;

  const next = val.slice(0, blockStart) + outdentedLines.join('\n') + val.slice(blockEnd);
  const newStart = Math.max(blockStart, start - removedFirst);
  const newEnd = Math.max(newStart, end - totalRemoved);
  el.value = next;
  el.setSelectionRange(newStart, newEnd);
  emit('change', next);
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
    if (copiedCodeTimer !== null) window.clearTimeout(copiedCodeTimer);
    copiedCodeTimer = window.setTimeout(() => {
      copiedCodeTimer = null;
      if (copiedCodeIdx.value === idx) copiedCodeIdx.value = null;
    }, 1500);
  } catch {
    // Ignore clipboard error
  }
}

function findNoteByWikilink(target: string): string | null {
  const clean = target.trim().replace(/^\/+/, '').toLowerCase();
  if (!clean || isReservedVaultShellPath(clean)) return null;
  const withMd = clean.endsWith('.md') ? clean : `${clean}.md`;
  const allFiles = collectVaultFilePaths();

  return (
    allFiles.find(
      (p) =>
        !isReservedVaultShellPath(p) &&
        (p.toLowerCase() === clean || p.toLowerCase() === withMd)
    ) ??
    allFiles.find(
      (p) =>
        !isReservedVaultShellPath(p) &&
        (p.toLowerCase().endsWith(`/${clean}`) || p.toLowerCase().endsWith(`/${withMd}`))
    ) ??
    null
  );
}

function scrollToHeadingInDom(headingText: string): void {
  const needle = stripHeadingMarkdown(headingText).toLowerCase();
  if (!needle) return;
  const root: ParentNode = previewContainerRef.value ?? document;
  const headings = Array.from(root.querySelectorAll<HTMLElement>('[data-vs-heading]'));
  const found =
    headings.find(
      (h) => (h.getAttribute('data-vs-heading') || '').trim().toLowerCase() === needle
    ) ??
    headings.find((h) => {
      const slug = (h.getAttribute('data-vs-heading') || '')
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .replace(/\s+/g, '-');
      return slug === needle;
    });
  found?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function createAndOpenMissingNote(rawTarget: string): Promise<void> {
  if (!vault.adapter) return;
  const cleaned = rawTarget.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned) return;

  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) return;

  try {
    const safeSegments = segments.map((seg, idx) => {
      const withExt =
        idx === segments.length - 1 && !seg.includes('.') ? `${seg}.md` : seg;
      return validateEntryName(withExt);
    });

    const baseDir = segments.length === 1 ? getParentPath(props.tab.path) : '';
    const candidateRelPath = joinRelPath(baseDir, safeSegments.join('/'));
    if (isReservedVaultShellPath(candidateRelPath)) return;

    let accDir = baseDir;
    for (let i = 0; i < safeSegments.length - 1; i++) {
      accDir = joinRelPath(accDir, safeSegments[i]);
      if (isReservedVaultShellPath(accDir)) return;
      if (!(await vault.adapter.exists(accDir))) {
        await vault.adapter.createDirectory(accDir);
      }
    }

    const fileName = safeSegments[safeSegments.length - 1];
    const relPath = joinRelPath(accDir, fileName);
    if (isReservedVaultShellPath(relPath)) return;
    const title = fileName.replace(/\.md$/i, '');

    if (!(await vault.adapter.exists(relPath))) {
      await vault.adapter.createFile(relPath, `# ${title}\n\n`);
      await vault.refreshTree();
      eventBus.emit('file:created', { path: relPath, kind: 'file' });
      overlay.pushToast({
        level: 'success',
        title: i18n.t('toast.created', { name: fileName }),
        durationMs: 2400,
      });
    }

    await vault.openFile(relPath);
  } catch (err) {
    overlay.pushToast({
      level: 'error',
      title: i18n.t('toast.createFileError'),
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

async function openExternalHref(href: string): Promise<void> {
  try {
    const res = await providerBroker.invokeFirstExported<{ ok?: boolean; handled?: boolean }>(
      'web.browser',
      'openExternalLink',
      { url: href }
    );
    if (res.handled && res.result && res.result.handled !== false) {
      return;
    }
  } catch {
    // Fallback to OS default browser when no built-in browser handles the link
  }

  await openExternalUrl(href);
}

async function openRelativeVaultLink(rawHref: string): Promise<void> {
  const hashIdx = rawHref.indexOf('#');
  const filePart = hashIdx >= 0 ? rawHref.slice(0, hashIdx).trim() : rawHref.trim();
  const headingPart = hashIdx >= 0 ? rawHref.slice(hashIdx + 1).trim() : '';

  if (!filePart && headingPart) {
    let decodedHeading = headingPart;
    try {
      decodedHeading = decodeURIComponent(headingPart);
    } catch {
      // Keep raw
    }
    scrollToHeadingInDom(decodedHeading);
    return;
  }

  const currentDir = getParentPath(props.tab.path);
  const resolved = resolveRelativeVaultPath(currentDir, filePart);
  if (resolved && isReservedVaultShellPath(resolved)) return;
  const allFiles = collectVaultFilePaths();

  let matched: string | null = null;
  if (resolved) {
    const lower = resolved.toLowerCase();
    const withMd = lower.endsWith('.md') ? lower : `${lower}.md`;
    matched =
      allFiles.find(
        (p) =>
          !isReservedVaultShellPath(p) &&
          (p.toLowerCase() === lower || p.toLowerCase() === withMd)
      ) ?? null;
  }

  if (!matched) {
    matched = findNoteByWikilink(filePart);
  }

  if (matched && !isReservedVaultShellPath(matched)) {
    await vault.openFile(matched);
    if (headingPart) {
      await nextTick();
      if (headingScrollTimer !== null) window.clearTimeout(headingScrollTimer);
      headingScrollTimer = window.setTimeout(() => {
        headingScrollTimer = null;
        scrollToHeadingInDom(headingPart);
      }, 60);
    }
  } else if (resolved && !isReservedVaultShellPath(resolved) && /\.md$/i.test(resolved)) {
    await createAndOpenMissingNote(resolved);
  }
}

async function handlePreviewClick(event: MouseEvent): Promise<void> {
  const target = event.target as HTMLElement | null;
  if (!target) return;

  // 1. Obsidian Wikilinks [[Note]], [[Note#Heading]], [[#Heading]], [[New Note]]
  const wikiEl = target.closest<HTMLElement>('[data-vs-wikilink]');
  if (wikiEl) {
    event.preventDefault();
    const raw = wikiEl.getAttribute('data-vs-wikilink') || '';
    const hashIdx = raw.indexOf('#');
    const notePart = (hashIdx >= 0 ? raw.slice(0, hashIdx) : raw).trim();
    const headingPart = (hashIdx >= 0 ? raw.slice(hashIdx + 1) : '').trim();

    if (notePart) {
      const matched = findNoteByWikilink(notePart);
      if (matched) {
        await vault.openFile(matched);
        if (headingPart) {
          await nextTick();
          if (headingScrollTimer !== null) window.clearTimeout(headingScrollTimer);
          headingScrollTimer = window.setTimeout(() => {
            headingScrollTimer = null;
            scrollToHeadingInDom(headingPart);
          }, 60);
        }
      } else {
        await createAndOpenMissingNote(notePart);
      }
    } else if (headingPart) {
      scrollToHeadingInDom(headingPart);
    }
    return;
  }

  // 2. Footnote references [^id]
  const fnEl = target.closest<HTMLElement>('[data-vs-footnote]');
  if (fnEl) {
    event.preventDefault();
    const id = fnEl.getAttribute('data-vs-footnote');
    if (id) {
      document
        .getElementById(`vs-fn-${id}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return;
  }

  // 3. Relative Markdown / Vault links [Other](./other.md)
  const relEl = target.closest<HTMLElement>('[data-vs-rel-link]');
  if (relEl) {
    event.preventDefault();
    const href = relEl.getAttribute('data-vs-rel-link') || '';
    if (href) {
      await openRelativeVaultLink(href);
    }
    return;
  }

  // 4. External HTTP(S) links -> route through `web.browser` provider or `openExternalUrl`
  const extEl = target.closest<HTMLAnchorElement>('[data-vs-external-href]');
  if (extEl) {
    event.preventDefault();
    const href = extEl.getAttribute('data-vs-external-href') || extEl.href;
    if (href) {
      await openExternalHref(href);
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
        bg: 'bg-emerald-500/10',
        titleColor: 'text-emerald-700 dark:text-emerald-300',
      };
    case 'warning':
    case 'caution':
      return {
        border: 'border-amber-500/45',
        bg: 'bg-amber-500/10',
        titleColor: 'text-amber-700 dark:text-amber-300',
      };
    case 'danger':
    case 'bug':
      return {
        border: 'border-red-500/45',
        bg: 'bg-red-500/10',
        titleColor: 'text-red-700 dark:text-red-300',
      };
    case 'important':
    case 'example':
      return {
        border: 'border-violet-500/45',
        bg: 'bg-violet-500/10',
        titleColor: 'text-violet-700 dark:text-violet-300',
      };
    case 'question':
      return {
        border: 'border-cyan-500/45',
        bg: 'bg-cyan-500/10',
        titleColor: 'text-cyan-700 dark:text-cyan-300',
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
    <!-- Source Markdown Editor Pane (kept mounted via v-show to preserve Undo/Redo & cursor) -->
    <div
      v-show="tab.mdMode === 'write' || tab.mdMode === 'split'"
      class="h-full flex flex-col min-w-0"
      :class="
        tab.mdMode === 'split'
          ? 'w-1/2 border-r border-[var(--vs-border)]'
          : 'w-full'
      "
    >
      <textarea
        ref="textareaRef"
        data-vs-md-editor="true"
        :data-vs-editor-path="tab.path"
        :placeholder="
          tab.mdMode === 'split'
            ? i18n.t('viewer.mdSplitPlaceholder')
            : i18n.t('viewer.mdPlaceholder')
        "
        spellcheck="false"
        class="w-full h-full resize-none bg-transparent text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] font-mono text-[13.5px] leading-relaxed p-6 focus:outline-none select-text"
        @compositionstart="handleCompositionStart"
        @compositionend="handleCompositionEnd"
        @input="handleTextareaInput"
        @keydown="handleTextareaKeyDown"
      />
    </div>

    <!-- Rendered Markdown Preview Pane (unmounted in pure Write mode to save DOM memory) -->
    <div
      v-if="tab.mdMode === 'read' || tab.mdMode === 'split'"
      ref="previewContainerRef"
      :data-vs-preview-path="tab.path"
      data-selectable="true"
      class="h-full overflow-y-auto min-w-0 select-text"
      :class="tab.mdMode === 'split' ? 'w-1/2' : 'w-full'"
      @click="handlePreviewClick"
      @scroll.passive="handlePreviewScroll"
    >
      <article
        class="mx-auto px-7 py-7 text-[var(--vs-text-primary)] leading-[1.7] space-y-3.5"
        :style="{
          maxWidth: 'var(--vs-note-max-width)',
          fontFamily: 'var(--vs-font-note)',
          fontSize: 'var(--vs-font-size-note)',
        }"
      >
        <template v-for="(block, idx) in visibleBlocks" :key="idx">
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
              <span>{{ i18n.lang === 'en' ? 'Properties' : 'Thuộc tính' }}</span>
            </button>
            <div
              v-if="frontmatterOpen"
              class="px-3 pb-2.5 pt-1 border-t border-[var(--vs-border)] space-y-1.5"
            >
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

          <!-- Heading (tagged with both clean label & exact 1-based line number) -->
          <component
            :is="`h${Math.min(6, Math.max(1, block.level || 1))}`"
            v-else-if="block.kind === 'heading'"
            :data-vs-heading="stripHeadingMarkdown(block.text || '')"
            :data-vs-heading-line="block.line"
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
                <Check v-if="copiedCodeIdx === idx" :size="12" class="text-emerald-600 dark:text-emerald-400" />
                <Copy v-else :size="12" />
                <span>{{ copiedCodeIdx === idx ? 'Copied' : 'Copy' }}</span>
              </button>
            </div>
            <pre class="p-3.5 overflow-x-auto text-[12.5px] font-mono leading-relaxed m-0"><code v-html="renderCodeMemo(block.text || '', block.lang || '')" /></pre>
          </div>

          <!-- Display Math Block ($$ ... $$) -->
          <div
            v-else-if="block.kind === 'math'"
            class="py-3 px-4 rounded-[var(--vs-radius-md)] bg-[var(--vs-bg-surface)]/60 border border-[var(--vs-border)] overflow-x-auto text-center vs-math-display"
            v-html="renderMathMemo(block.text || '')"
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
              <button
                type="button"
                role="checkbox"
                :aria-checked="Boolean(item.checked)"
                :aria-label="item.text || 'Task'"
                class="mt-1 inline-flex w-[16px] h-[16px] shrink-0 items-center justify-center rounded-[4px] border transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--vs-accent)] cursor-pointer"
                :class="
                  item.checked
                    ? 'bg-[var(--vs-accent)] border-[var(--vs-accent)] text-[var(--vs-accent-fg)]'
                    : 'bg-[var(--vs-bg-input)] border-[var(--vs-border-strong)] text-transparent hover:border-[var(--vs-accent)]'
                "
                @click="handleToggleTask(item.lineIndex)"
              >
                <Check v-if="item.checked" :size="11" :stroke-width="3" />
              </button>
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

        <!-- Progressive load trigger for giant documents -->
        <div
          v-if="hasMoreBlocks"
          class="pt-4 pb-6 flex justify-center"
        >
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-surface)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
            @click="visibleBlockLimit = Math.min(blocks.length, visibleBlockLimit + VISIBLE_BLOCK_STEP)"
          >
            {{
              i18n.lang === 'en'
                ? `Load more (${blocks.length - visibleBlocks.length} blocks remaining)`
                : `Tải thêm (${blocks.length - visibleBlocks.length} khối còn lại)`
            }}
          </button>
        </div>
      </article>
    </div>
  </div>
</template>
