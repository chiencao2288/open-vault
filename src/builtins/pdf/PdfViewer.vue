<script setup lang="ts">
import {
  computed,
  nextTick,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
  watch,
} from 'vue';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Loader2,
  PanelLeft,
  RotateCcw,
  RotateCw,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-vue-next';
import {
  GlobalWorkerOptions,
  TextLayer,
  getDocument,
  normalizeUnicode,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  useI18nStore,
  useOverlayStore,
  useShellStore,
  useTabsStore,
  type OpenTab,
} from '../../core';
import PdfOutlineNode, { type PdfOutlineItem } from './PdfOutlineNode.vue';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MIN_SCALE = 0.25;
const MAX_SCALE = 4.0;
const THUMB_WIDTH = 136;
const PAGE_EVICTION_RADIUS = 4;

type FitMode = 'custom' | 'width';
type SidebarTab = 'thumbnails' | 'outline';

interface PageSize {
  width: number;
  height: number;
  nativeRotation: number;
}

interface SearchMatch {
  pageNumber: number;
  matchIndexInPage: number;
}

interface ScrollAnchor {
  pageNumber: number;
  ratio: number;
  atTop: boolean;
}

const props = defineProps<{
  tab: OpenTab;
}>();

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const tabs = useTabsStore();

const isKeepAliveActive = ref(true);

const rootRef = ref<HTMLDivElement | null>(null);
const scrollContainerRef = ref<HTMLDivElement | null>(null);
const thumbContainerRef = ref<HTMLDivElement | null>(null);
const searchInputRef = ref<HTMLInputElement | null>(null);

const loading = ref(false);
const errorMsg = ref<string | null>(null);
const pageCount = ref(0);
const currentPage = ref(1);
const pageInputText = ref('1');

const fitMode = ref<FitMode>('width');
const scaleValue = ref(1.25);
const rotation = ref(0);

const sidebarOpen = ref(false);
const sidebarTab = ref<SidebarTab>('thumbnails');
const outlineItems = ref<PdfOutlineItem[]>([]);
const basePageSizes = ref<PageSize[]>([]);

// Search state
const searchOpen = ref(false);
const searchQuery = ref('');
const searching = ref(false);
const searchMatches = ref<SearchMatch[]>([]);
const activeMatchIdx = ref(-1);
let searchTimer: number | null = null;
let searchToken = 0;

// Non-reactive PDF.js handles & DOM maps (avoid Vue Proxy wrapping private fields)
let pdfDoc: PDFDocumentProxy | null = null;
let loadingTask: PDFDocumentLoadingTask | null = null;
let fetchAbortController: AbortController | null = null;
let mainObserver: IntersectionObserver | null = null;
let thumbObserver: IntersectionObserver | null = null;
let containerResizeObserver: ResizeObserver | null = null;
let resizeTimer: number | null = null;
let rerenderTimer: number | null = null;
let scrollUnlockTimer: number | null = null;
let scrollRafId: number | null = null;
let lastRenderedRotation = 0;
let pendingAnchor: ScrollAnchor | null = null;
let suppressScrollTracking = false;
let docToken = 0;
let renderToken = 0;
let thumbToken = 0;

const pageWrapperRefs = new Map<number, HTMLDivElement>();
const canvasRefs = new Map<number, HTMLCanvasElement>();
const textLayerRefs = new Map<number, HTMLDivElement>();
const thumbWrapperRefs = new Map<number, HTMLButtonElement>();
const thumbCanvasRefs = new Map<number, HTMLCanvasElement>();

const activeRenderTasks = new Map<number, RenderTask>();
const activeTextLayers = new Map<number, TextLayer>();
const activeThumbTasks = new Map<number, RenderTask>();
const textLayerEndDivs = new Map<HTMLDivElement, HTMLDivElement>();
const renderedPages = new Map<number, string>(); // pageNum -> renderKey
const renderedThumbs = new Map<number, number>(); // pageNum -> rotation
const visiblePages = new Set<number>();
const pageTextCache = new Map<number, string[]>();

let isSelectingPointerDown = false;
let prevSelectionRange: Range | null = null;

const zoomPercent = computed(() => Math.round(scaleValue.value * 100));

const renderKey = computed(() => `${scaleValue.value.toFixed(4)}:${rotation.value}`);

const activeMatch = computed<SearchMatch | null>(() => {
  if (activeMatchIdx.value < 0 || activeMatchIdx.value >= searchMatches.value.length) return null;
  return searchMatches.value[activeMatchIdx.value];
});

function isShellOverlayOpen(): boolean {
  return (
    shell.settingsOpen ||
    shell.commandPaletteOpen ||
    shell.launcherModalOpen ||
    Boolean(overlay.activeDialog) ||
    Boolean(overlay.contextMenu)
  );
}

function isTabFocusedInShell(): boolean {
  return isKeepAliveActive.value && tabs.activeTabPath === props.tab.path;
}

function getEffectivePageSize(pageNum: number): PageSize {
  const raw = basePageSizes.value[pageNum - 1] ?? { width: 612, height: 792, nativeRotation: 0 };
  const swapped = Math.abs(rotation.value) % 180 === 90;
  return swapped
    ? { width: raw.height, height: raw.width, nativeRotation: raw.nativeRotation }
    : raw;
}

function pageBoxStyle(pageNum: number): Record<string, string> {
  const size = getEffectivePageSize(pageNum);
  const w = Math.max(1, Math.round(size.width * scaleValue.value));
  const h = Math.max(1, Math.round(size.height * scaleValue.value));
  return {
    width: `${w}px`,
    height: `${h}px`,
    '--scale-factor': String(scaleValue.value),
    '--total-scale-factor': String(scaleValue.value),
  };
}

function thumbCanvasStyle(pageNum: number): Record<string, string> {
  const size = getEffectivePageSize(pageNum);
  const ratio = size.height / Math.max(1, size.width);
  return {
    width: `${THUMB_WIDTH}px`,
    height: `${Math.max(40, Math.round(THUMB_WIDTH * ratio))}px`,
  };
}

function setPageWrapperRef(pageNum: number, el: unknown): void {
  if (el instanceof HTMLDivElement) {
    pageWrapperRefs.set(pageNum, el);
    mainObserver?.observe(el);
  } else {
    const prev = pageWrapperRefs.get(pageNum);
    if (prev) mainObserver?.unobserve(prev);
    pageWrapperRefs.delete(pageNum);
  }
}

function setCanvasRef(pageNum: number, el: unknown): void {
  if (el instanceof HTMLCanvasElement) canvasRefs.set(pageNum, el);
  else canvasRefs.delete(pageNum);
}

function setTextLayerRef(pageNum: number, el: unknown): void {
  if (el instanceof HTMLDivElement) textLayerRefs.set(pageNum, el);
  else {
    const prev = textLayerRefs.get(pageNum);
    if (prev) textLayerEndDivs.delete(prev);
    textLayerRefs.delete(pageNum);
  }
}

function setThumbWrapperRef(pageNum: number, el: unknown): void {
  if (el instanceof HTMLButtonElement) {
    thumbWrapperRefs.set(pageNum, el);
    thumbObserver?.observe(el);
  } else {
    const prev = thumbWrapperRefs.get(pageNum);
    if (prev) thumbObserver?.unobserve(prev);
    thumbWrapperRefs.delete(pageNum);
  }
}

function setThumbCanvasRef(pageNum: number, el: unknown): void {
  if (el instanceof HTMLCanvasElement) thumbCanvasRefs.set(pageNum, el);
  else thumbCanvasRefs.delete(pageNum);
}

function computeFitScale(mode: FitMode): number | null {
  const container = scrollContainerRef.value;
  if (!container || pageCount.value === 0 || mode !== 'width') return null;
  const size = getEffectivePageSize(1);
  const availW = Math.max(120, container.clientWidth - 48);
  const fitW = Math.min(availW, 1100) / Math.max(1, size.width);
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, fitW));
}

function captureScrollAnchor(): ScrollAnchor | null {
  const container = scrollContainerRef.value;
  if (!container || pageCount.value === 0) return null;
  if (container.scrollTop <= 2) {
    return { pageNumber: 1, ratio: 0, atTop: true };
  }

  const cRect = container.getBoundingClientRect();
  const pageNum = Math.max(1, Math.min(pageCount.value, currentPage.value));
  const el = pageWrapperRefs.get(pageNum);
  if (!el) return null;

  const pRect = el.getBoundingClientRect();
  const ratio = (cRect.top - pRect.top) / Math.max(1, pRect.height);
  return { pageNumber: pageNum, ratio, atTop: false };
}

function restoreScrollAnchor(anchor: ScrollAnchor): void {
  const container = scrollContainerRef.value;
  if (!container) return;
  if (anchor.atTop) {
    container.scrollTop = 0;
    return;
  }

  const el = pageWrapperRefs.get(anchor.pageNumber);
  if (!el) return;

  const cRect = container.getBoundingClientRect();
  const pRect = el.getBoundingClientRect();
  const targetTop = container.scrollTop + (pRect.top - cRect.top) + anchor.ratio * pRect.height;
  container.scrollTop = Math.max(0, targetTop);
  currentPage.value = anchor.pageNumber;
}

function lockScrollTrackingTemporarily(): void {
  suppressScrollTracking = true;
  if (scrollUnlockTimer !== null) {
    window.clearTimeout(scrollUnlockTimer);
  }
  scrollUnlockTimer = window.setTimeout(() => {
    scrollUnlockTimer = null;
    suppressScrollTracking = false;
  }, 120);
}

function applyFitScaleIfNeeded(): boolean {
  if (fitMode.value === 'custom') return false;
  const next = computeFitScale(fitMode.value);
  if (next === null) return false;
  if (Math.abs(next - scaleValue.value) < 0.01) return false;
  if (!pendingAnchor) pendingAnchor = captureScrollAnchor();
  suppressScrollTracking = true;
  scaleValue.value = next;
  return true;
}

function cancelMainTasks(): void {
  for (const task of activeRenderTasks.values()) {
    try {
      task.cancel();
    } catch {
      // Ignore cancellation errors
    }
  }
  activeRenderTasks.clear();

  for (const tl of activeTextLayers.values()) {
    try {
      tl.cancel();
    } catch {
      // Ignore cancellation errors
    }
  }
  activeTextLayers.clear();
}

function cancelThumbTasks(): void {
  for (const task of activeThumbTasks.values()) {
    try {
      task.cancel();
    } catch {
      // Ignore cancellation errors
    }
  }
  activeThumbTasks.clear();
}

function disconnectObservers(): void {
  mainObserver?.disconnect();
  mainObserver = null;
  thumbObserver?.disconnect();
  thumbObserver = null;
  visiblePages.clear();
}

/**
 * Releases a single page's backing `<canvas>` pixel buffer and text-layer DOM nodes
 * so large multi-hundred-page PDFs stay bounded in memory.
 */
function releasePageResources(pageNum: number): void {
  const renderTask = activeRenderTasks.get(pageNum);
  if (renderTask) {
    try {
      renderTask.cancel();
    } catch {
      // Ignore cancellation errors
    }
    activeRenderTasks.delete(pageNum);
  }

  const textLayer = activeTextLayers.get(pageNum);
  if (textLayer) {
    try {
      textLayer.cancel();
    } catch {
      // Ignore cancellation errors
    }
    activeTextLayers.delete(pageNum);
  }

  const canvas = canvasRefs.get(pageNum);
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }

  const textLayerDiv = textLayerRefs.get(pageNum);
  if (textLayerDiv) {
    textLayerEndDivs.delete(textLayerDiv);
    textLayerDiv.replaceChildren();
    textLayerDiv.classList.remove('selecting');
  }

  renderedPages.delete(pageNum);
}

/**
 * Evicts rendered `<canvas>` buffers and `.vs-pdf-text-layer` DOM subtrees for any page
 * further than `±PAGE_EVICTION_RADIUS` (`±4`) pages away from the active viewport range.
 */
function evictDistantPages(): void {
  if (renderedPages.size === 0 && activeRenderTasks.size === 0 && activeTextLayers.size === 0) {
    return;
  }

  let minAnchor = currentPage.value;
  let maxAnchor = currentPage.value;

  if (visiblePages.size > 0) {
    minAnchor = Number.POSITIVE_INFINITY;
    maxAnchor = Number.NEGATIVE_INFINITY;
    for (const p of visiblePages) {
      if (p < minAnchor) minAnchor = p;
      if (p > maxAnchor) maxAnchor = p;
    }
  }

  const keepMin = minAnchor - PAGE_EVICTION_RADIUS;
  const keepMax = maxAnchor + PAGE_EVICTION_RADIUS;

  const candidates = new Set<number>([
    ...renderedPages.keys(),
    ...activeRenderTasks.keys(),
    ...activeTextLayers.keys(),
  ]);

  for (const pageNum of candidates) {
    if (pageNum < keepMin || pageNum > keepMax) {
      releasePageResources(pageNum);
    }
  }
}

async function cleanupDocument(): Promise<void> {
  docToken += 1;
  renderToken += 1;
  thumbToken += 1;
  searchToken += 1;
  if (fetchAbortController) {
    fetchAbortController.abort();
    fetchAbortController = null;
  }
  if (searchTimer) {
    window.clearTimeout(searchTimer);
    searchTimer = null;
  }
  if (scrollUnlockTimer !== null) {
    window.clearTimeout(scrollUnlockTimer);
    scrollUnlockTimer = null;
  }
  if (rerenderTimer !== null) {
    window.clearTimeout(rerenderTimer);
    rerenderTimer = null;
  }
  if (scrollRafId !== null) {
    window.cancelAnimationFrame(scrollRafId);
    scrollRafId = null;
  }
  pendingAnchor = null;
  suppressScrollTracking = false;

  cancelMainTasks();
  cancelThumbTasks();
  disconnectObservers();

  for (const canvas of canvasRefs.values()) {
    canvas.width = 0;
    canvas.height = 0;
  }
  for (const layer of textLayerRefs.values()) {
    layer.replaceChildren();
  }
  for (const thumbCanvas of thumbCanvasRefs.values()) {
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;
  }

  renderedPages.clear();
  renderedThumbs.clear();
  pageTextCache.clear();
  pageWrapperRefs.clear();
  canvasRefs.clear();
  textLayerRefs.clear();
  textLayerEndDivs.clear();
  prevSelectionRange = null;
  isSelectingPointerDown = false;
  thumbWrapperRefs.clear();
  thumbCanvasRefs.clear();

  searchMatches.value = [];
  activeMatchIdx.value = -1;
  outlineItems.value = [];

  const task = loadingTask;
  const doc = pdfDoc;
  loadingTask = null;
  pdfDoc = null;

  if (task) {
    try {
      await task.destroy();
    } catch {
      // Ignore cleanup errors
    }
  }
  if (doc) {
    try {
      await doc.destroy();
    } catch {
      // Ignore cleanup errors
    }
  }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clearHighlightsInLayer(layer: HTMLDivElement): void {
  const marks = layer.querySelectorAll('mark.vs-pdf-hit');
  if (marks.length === 0) return;
  marks.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark);
    parent.normalize();
  });
}

function highlightMatchesInPage(pageNum: number): void {
  const layer = textLayerRefs.get(pageNum);
  if (!layer) return;
  clearHighlightsInLayer(layer);

  const q = searchQuery.value.trim();
  if (!q) return;

  const currentMatch = activeMatch.value;
  const targetInPage =
    currentMatch && currentMatch.pageNumber === pageNum
      ? currentMatch.matchIndexInPage
      : -1;

  const regex = new RegExp(escapeRegExp(q), 'gi');
  const spans = layer.querySelectorAll<HTMLSpanElement>('span');
  let hitCounter = 0;
  let activeMarkEl: HTMLElement | null = null;

  for (const span of spans) {
    if (span.children.length > 0) continue;
    const text = span.textContent;
    if (!text) continue;
    regex.lastIndex = 0;
    if (!regex.test(text)) continue;

    regex.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      const mark = document.createElement('mark');
      mark.className = 'vs-pdf-hit';
      if (hitCounter === targetInPage) {
        mark.classList.add('active');
        activeMarkEl = mark;
      }
      mark.textContent = match[0];
      frag.appendChild(mark);
      lastIndex = match.index + match[0].length;
      hitCounter += 1;
    }

    if (lastIndex < text.length) {
      frag.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
    span.textContent = '';
    span.appendChild(frag);
  }

  if (activeMarkEl) {
    activeMarkEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  }
}

function reapplyAllVisibleHighlights(): void {
  for (const pageNum of renderedPages.keys()) {
    highlightMatchesInPage(pageNum);
  }
}

function handleScroll(): void {
  if (suppressScrollTracking || scrollRafId !== null) return;
  scrollRafId = window.requestAnimationFrame(() => {
    scrollRafId = null;
    updateCurrentPageFromScroll();
  });
}

function updateCurrentPageFromScroll(): void {
  if (suppressScrollTracking) return;
  const container = scrollContainerRef.value;
  if (!container || pageCount.value === 0) return;

  const cRect = container.getBoundingClientRect();
  const anchorY = cRect.top + cRect.height * 0.35;
  let closest = currentPage.value;
  let closestDist = Number.POSITIVE_INFINITY;

  const candidates =
    visiblePages.size > 0
      ? visiblePages
      : new Set(Array.from({ length: Math.min(pageCount.value, 20) }, (_, i) => i + 1));

  for (const p of candidates) {
    const el = pageWrapperRefs.get(p);
    if (!el) continue;
    const pRect = el.getBoundingClientRect();
    if (anchorY >= pRect.top && anchorY <= pRect.bottom) {
      closest = p;
      break;
    }
    const dist = Math.min(Math.abs(anchorY - pRect.top), Math.abs(anchorY - pRect.bottom));
    if (dist < closestDist) {
      closestDist = dist;
      closest = p;
    }
  }

  if (closest !== currentPage.value) {
    currentPage.value = closest;
  }

  evictDistantPages();
}

function resetTextLayerSelection(
  endDiv: HTMLDivElement,
  textLayerDiv: HTMLDivElement
): void {
  if (endDiv.parentNode !== textLayerDiv || endDiv.nextSibling !== null) {
    textLayerDiv.append(endDiv);
  }
  endDiv.style.width = '';
  endDiv.style.height = '';
  endDiv.style.userSelect = '';
  endDiv.style.setProperty('-webkit-user-select', '');
  textLayerDiv.classList.remove('selecting');
}

function resetAllTextLayers(): void {
  for (const [layerDiv, endDiv] of textLayerEndDivs.entries()) {
    resetTextLayerSelection(endDiv, layerDiv);
  }
  prevSelectionRange = null;
}

function onTextLayerMouseDown(event: MouseEvent): void {
  const layerDiv = event.currentTarget as HTMLDivElement | null;
  if (!layerDiv) return;
  isSelectingPointerDown = true;
  layerDiv.classList.add('selecting');
}

function onTextLayerCopy(event: ClipboardEvent): void {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
  const text = normalizeUnicode(selection.toString()).replace(/\0/g, '');
  if (event.clipboardData) {
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
  }
}

function handleSelectionPointerDown(): void {
  if (!isTabFocusedInShell()) return;
  isSelectingPointerDown = true;
}

function handleSelectionPointerUp(): void {
  isSelectingPointerDown = false;
  resetAllTextLayers();
}

function handleSelectionBlur(): void {
  isSelectingPointerDown = false;
  resetAllTextLayers();
}

function handleSelectionKeyUp(): void {
  if (!isSelectingPointerDown) {
    resetAllTextLayers();
  }
}

function handleGlobalSelectionChange(): void {
  if (!isTabFocusedInShell() || textLayerEndDivs.size === 0) return;
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0) {
    resetAllTextLayers();
    return;
  }

  const activeLayers = new Set<HTMLDivElement>();
  for (let i = 0; i < selection.rangeCount; i += 1) {
    const range = selection.getRangeAt(i);
    if (range.collapsed && !isSelectingPointerDown) continue;
    for (const layerDiv of textLayerEndDivs.keys()) {
      if (!activeLayers.has(layerDiv) && range.intersectsNode(layerDiv)) {
        activeLayers.add(layerDiv);
      }
    }
  }

  if (activeLayers.size === 0) {
    resetAllTextLayers();
    return;
  }

  for (const [layerDiv, endDiv] of textLayerEndDivs.entries()) {
    if (activeLayers.has(layerDiv)) {
      layerDiv.classList.add('selecting');
    } else {
      resetTextLayerSelection(endDiv, layerDiv);
    }
  }

  const range = selection.getRangeAt(0);
  const modifyStart = Boolean(
    prevSelectionRange &&
      (range.compareBoundaryPoints(Range.END_TO_END, prevSelectionRange) === 0 ||
        range.compareBoundaryPoints(Range.START_TO_END, prevSelectionRange) === 0)
  );

  let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
  if (anchor.nodeType === Node.TEXT_NODE) {
    anchor = anchor.parentNode;
  }
  if (anchor instanceof HTMLElement && anchor.classList.contains('vs-pdf-hit')) {
    anchor = anchor.parentNode;
  }
  if (!modifyStart && range.endOffset === 0 && anchor) {
    let guard = 0;
    let node: Node | null = anchor;
    do {
      while (node && !node.previousSibling) {
        node = node.parentNode;
        if (++guard > 64) break;
      }
      if (!node || guard > 64) break;
      node = node.previousSibling;
    } while (node && !node.childNodes.length && ++guard <= 64);
    if (node) anchor = node;
  }

  const anchorEl = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
  const parentTextLayer = anchorEl?.parentElement?.closest<HTMLDivElement>('.vs-pdf-text-layer');
  const endDiv = parentTextLayer ? textLayerEndDivs.get(parentTextLayer) : undefined;
  if (endDiv && parentTextLayer && anchor && anchor.parentElement) {
    endDiv.style.width = parentTextLayer.style.width;
    endDiv.style.height = parentTextLayer.style.height;
    endDiv.style.userSelect = 'text';
    endDiv.style.setProperty('-webkit-user-select', 'text');
    anchor.parentElement.insertBefore(endDiv, modifyStart ? anchor : anchor.nextSibling);
  }

  prevSelectionRange = range.cloneRange();
}

async function renderPage(
  pageNum: number,
  tokenAtStart: number,
  scaleAtStart: number,
  rotAtStart: number
): Promise<void> {
  const key = `${scaleAtStart.toFixed(4)}:${rotAtStart}`;
  if (!pdfDoc || tokenAtStart !== renderToken) return;
  if (renderedPages.get(pageNum) === key) return;

  const canvas = canvasRefs.get(pageNum);
  const textLayerDiv = textLayerRefs.get(pageNum);
  if (!canvas) return;

  const prevTask = activeRenderTasks.get(pageNum);
  if (prevTask) {
    try {
      prevTask.cancel();
    } catch {
      // Ignore
    }
    activeRenderTasks.delete(pageNum);
  }

  const prevTl = activeTextLayers.get(pageNum);
  if (prevTl) {
    try {
      prevTl.cancel();
    } catch {
      // Ignore
    }
    activeTextLayers.delete(pageNum);
  }

  let task: RenderTask | null = null;
  let textLayer: TextLayer | null = null;
  let offscreen: HTMLCanvasElement | null = null;

  try {
    const page = await pdfDoc.getPage(pageNum);
    if (!pdfDoc || tokenAtStart !== renderToken) return;

    const totalRotation = (page.rotate + rotAtStart + 360) % 360;
    const baseDpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssViewport = page.getViewport({ scale: scaleAtStart, rotation: totalRotation });
    const maxBackingDim = 2800;
    const maxScaleForDim = maxBackingDim / Math.max(1, cssViewport.width, cssViewport.height);
    const effectiveDpr = Math.max(1, Math.min(baseDpr, maxScaleForDim));
    const renderViewport = page.getViewport({
      scale: scaleAtStart * effectiveDpr,
      rotation: totalRotation,
    });

    offscreen = document.createElement('canvas');
    offscreen.width = Math.max(1, Math.floor(renderViewport.width));
    offscreen.height = Math.max(1, Math.floor(renderViewport.height));

    const textStream = textLayerDiv
      ? page.streamTextContent({
          includeMarkedContent: true,
          disableNormalization: true,
        })
      : null;

    task = page.render({ canvas: offscreen, viewport: renderViewport });
    activeRenderTasks.set(pageNum, task);
    await task.promise;
    if (tokenAtStart !== renderToken) return;

    canvas.width = offscreen.width;
    canvas.height = offscreen.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(offscreen, 0, 0);
    }
    offscreen.width = 0;
    offscreen.height = 0;
    offscreen = null;

    if (textLayerDiv && textStream) {
      const prevEnd = textLayerEndDivs.get(textLayerDiv);
      if (prevEnd) {
        textLayerEndDivs.delete(textLayerDiv);
      }

      textLayerDiv.replaceChildren();
      textLayer = new TextLayer({
        textContentSource: textStream,
        container: textLayerDiv,
        viewport: cssViewport,
      });

      textLayerDiv.style.setProperty('--scale-factor', String(scaleAtStart));
      textLayerDiv.style.setProperty('--total-scale-factor', String(scaleAtStart));
      textLayerDiv.style.setProperty('--scale-round-x', '1px');
      textLayerDiv.style.setProperty('--scale-round-y', '1px');
      textLayerDiv.style.width = `${Math.round(cssViewport.width)}px`;
      textLayerDiv.style.height = `${Math.round(cssViewport.height)}px`;
      textLayerDiv.setAttribute('data-main-rotation', String(cssViewport.rotation));

      activeTextLayers.set(pageNum, textLayer);
      await textLayer.render();
      if (tokenAtStart !== renderToken) return;

      const endOfContent = document.createElement('div');
      endOfContent.className = 'endOfContent';
      textLayerDiv.append(endOfContent);
      textLayerEndDivs.set(textLayerDiv, endOfContent);

      if (searchQuery.value.trim()) {
        highlightMatchesInPage(pageNum);
      }
    }

    renderedPages.set(pageNum, key);
    try {
      page.cleanup();
    } catch {
      // Ignore optional PDF.js page cache cleanup errors
    }
    evictDistantPages();
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (
      name !== 'RenderingCancelledException' &&
      name !== 'AbortException' &&
      tokenAtStart === renderToken
    ) {
      console.error(`[PdfViewer] Failed to render page ${pageNum}:`, err);
    }
  } finally {
    if (offscreen) {
      offscreen.width = 0;
      offscreen.height = 0;
      offscreen = null;
    }
    if (task && activeRenderTasks.get(pageNum) === task) {
      activeRenderTasks.delete(pageNum);
    }
    if (textLayer && activeTextLayers.get(pageNum) === textLayer) {
      activeTextLayers.delete(pageNum);
    }
  }
}

async function renderThumbnail(
  pageNum: number,
  tokenAtStart: number,
  rotAtStart: number
): Promise<void> {
  if (!pdfDoc || tokenAtStart !== thumbToken) return;
  if (renderedThumbs.get(pageNum) === rotAtStart) return;

  const canvas = thumbCanvasRefs.get(pageNum);
  if (!canvas) return;

  const prev = activeThumbTasks.get(pageNum);
  if (prev) {
    try {
      prev.cancel();
    } catch {
      // Ignore
    }
    activeThumbTasks.delete(pageNum);
  }

  let task: RenderTask | null = null;
  try {
    const page = await pdfDoc.getPage(pageNum);
    if (!pdfDoc || tokenAtStart !== thumbToken) return;

    const totalRotation = (page.rotate + rotAtStart + 360) % 360;
    const baseVp = page.getViewport({ scale: 1, rotation: totalRotation });
    const thumbScale = THUMB_WIDTH / Math.max(1, baseVp.width);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssVp = page.getViewport({ scale: thumbScale, rotation: totalRotation });
    const renderVp = page.getViewport({ scale: thumbScale * dpr, rotation: totalRotation });

    canvas.width = Math.max(1, Math.floor(renderVp.width));
    canvas.height = Math.max(1, Math.floor(renderVp.height));
    canvas.style.width = `${Math.round(cssVp.width)}px`;
    canvas.style.height = `${Math.round(cssVp.height)}px`;

    task = page.render({ canvas, viewport: renderVp });
    activeThumbTasks.set(pageNum, task);
    await task.promise;
    if (tokenAtStart === thumbToken) {
      renderedThumbs.set(pageNum, rotAtStart);
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name !== 'RenderingCancelledException' && tokenAtStart === thumbToken) {
      console.error(`[PdfViewer] Failed to render thumbnail ${pageNum}:`, err);
    }
  } finally {
    if (task && activeThumbTasks.get(pageNum) === task) {
      activeThumbTasks.delete(pageNum);
    }
  }
}

function setupMainObserver(): void {
  mainObserver?.disconnect();
  mainObserver = null;
  visiblePages.clear();

  const root = scrollContainerRef.value;
  if (!root || pageCount.value === 0) return;

  mainObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const pageNum = Number((entry.target as HTMLElement).dataset.pdfPage);
        if (!pageNum) continue;
        if (entry.isIntersecting) {
          visiblePages.add(pageNum);
          void renderPage(pageNum, renderToken, scaleValue.value, rotation.value);
        } else {
          visiblePages.delete(pageNum);
        }
      }
      evictDistantPages();
      if (!suppressScrollTracking) {
        handleScroll();
      }
    },
    {
      root,
      rootMargin: '500px 0px',
      threshold: 0.01,
    }
  );

  for (const el of pageWrapperRefs.values()) {
    mainObserver.observe(el);
  }
}

function setupThumbObserver(): void {
  thumbObserver?.disconnect();
  thumbObserver = null;
  if (!sidebarOpen.value || sidebarTab.value !== 'thumbnails') return;

  const root = thumbContainerRef.value;
  if (!root || pageCount.value === 0) return;

  const myThumbToken = thumbToken;
  thumbObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const pageNum = Number((entry.target as HTMLElement).dataset.thumbPage);
        if (pageNum) void renderThumbnail(pageNum, myThumbToken, rotation.value);
      }
    },
    {
      root,
      rootMargin: '250px 0px',
      threshold: 0.01,
    }
  );

  for (const el of thumbWrapperRefs.values()) {
    thumbObserver.observe(el);
  }
}

async function resolveDestPageNumber(dest: string | Array<unknown> | null): Promise<number | null> {
  if (!pdfDoc || !dest) return null;
  try {
    const resolved = typeof dest === 'string' ? await pdfDoc.getDestination(dest) : dest;
    if (!Array.isArray(resolved) || resolved.length === 0) return null;
    const refObj = resolved[0];
    if (typeof refObj === 'number') return refObj + 1;
    const pageIndex = await pdfDoc.getPageIndex(
      refObj as Parameters<PDFDocumentProxy['getPageIndex']>[0]
    );
    return pageIndex + 1;
  } catch {
    return null;
  }
}

async function buildOutlineTree(
  rawItems: Awaited<ReturnType<PDFDocumentProxy['getOutline']>>,
  prefix: string,
  myDocToken: number
): Promise<PdfOutlineItem[]> {
  if (!rawItems || rawItems.length === 0) return [];
  const result: PdfOutlineItem[] = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    if (myDocToken !== docToken) return [];
    const entry = rawItems[i];
    const id = `${prefix}-${i}`;
    const pageNumber = await resolveDestPageNumber(entry.dest);
    const children =
      entry.items && entry.items.length > 0
        ? await buildOutlineTree(entry.items, id, myDocToken)
        : [];
    result.push({
      id,
      title: entry.title || '—',
      pageNumber,
      bold: Boolean(entry.bold),
      italic: Boolean(entry.italic),
      children,
    });
  }
  return result;
}

async function loadPdf(binaryUrl: string | undefined): Promise<void> {
  await cleanupDocument();

  errorMsg.value = null;
  pageCount.value = 0;
  currentPage.value = 1;
  pageInputText.value = '1';
  rotation.value = 0;
  lastRenderedRotation = 0;
  basePageSizes.value = [];

  if (!binaryUrl) {
    errorMsg.value = i18n.t('viewer.pdfError');
    return;
  }

  const myDocToken = docToken;
  loading.value = true;
  const controller = new AbortController();
  fetchAbortController = controller;

  let loadedDoc: PDFDocumentProxy | null = null;
  try {
    const response = await fetch(binaryUrl, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (myDocToken !== docToken) return;

    const task = getDocument({ data: bytes });
    loadingTask = task;
    const doc = await task.promise;
    loadedDoc = doc;
    if (myDocToken !== docToken) {
      await doc.destroy();
      return;
    }

    pdfDoc = doc;
    const firstPage = await doc.getPage(1);
    const firstVp = firstPage.getViewport({ scale: 1 });
    const defaultSize: PageSize = {
      width: firstVp.width,
      height: firstVp.height,
      nativeRotation: firstPage.rotate,
    };

    const sizes: PageSize[] = Array.from({ length: doc.numPages }, () => defaultSize);
    basePageSizes.value = sizes;
    pageCount.value = doc.numPages;

    loading.value = false;
    await nextTick();
    if (myDocToken !== docToken) return;

    if (fitMode.value !== 'custom') {
      const fitted = computeFitScale(fitMode.value);
      if (fitted !== null) scaleValue.value = fitted;
      await nextTick();
    }

    setupMainObserver();
    void renderPage(1, renderToken, scaleValue.value, rotation.value);
    if (sidebarOpen.value && sidebarTab.value === 'thumbnails') {
      setupThumbObserver();
    }

    doc
      .getOutline()
      .then(async (rawOutline) => {
        if (myDocToken !== docToken || !rawOutline) return;
        const tree = await buildOutlineTree(rawOutline, 'ol', myDocToken);
        if (myDocToken === docToken) {
          outlineItems.value = tree;
        }
      })
      .catch(() => {
        // Outline is optional; ignore parse failures
      });

    // Probe individual page sizes in the background without failing the already-rendered document
    const maxExact = Math.min(doc.numPages, 80);
    for (let p = 2; p <= maxExact; p += 1) {
      if (myDocToken !== docToken || !pdfDoc) return;
      try {
        const page = await pdfDoc.getPage(p);
        if (myDocToken !== docToken) return;
        const vp = page.getViewport({ scale: 1 });
        if (
          vp.width !== sizes[p - 1].width ||
          vp.height !== sizes[p - 1].height ||
          page.rotate !== sizes[p - 1].nativeRotation
        ) {
          basePageSizes.value[p - 1] = {
            width: vp.width,
            height: vp.height,
            nativeRotation: page.rotate,
          };
        }
      } catch {
        // Keep default page dimensions if a single page fails metadata inspection
      }
    }
  } catch (err) {
    if (myDocToken === docToken) {
      if (loadedDoc && pdfDoc === loadedDoc) {
        pdfDoc = null;
        loadingTask = null;
        try {
          await loadedDoc.destroy();
        } catch {
          // Ignore destroy failure during error recovery
        }
      }
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        console.error('[PdfViewer] Failed to load PDF:', err);
        errorMsg.value = i18n.t('viewer.pdfError');
      }
      loading.value = false;
    }
  } finally {
    if (fetchAbortController === controller) {
      fetchAbortController = null;
    }
  }
}

async function handleRenderKeyChange(): Promise<void> {
  if (!pdfDoc || pageCount.value === 0) return;
  const anchor = pendingAnchor ?? captureScrollAnchor();
  pendingAnchor = null;
  suppressScrollTracking = true;

  renderToken += 1;
  const myRenderToken = renderToken;
  await nextTick();
  if (myRenderToken !== renderToken) return;
  if (anchor) {
    restoreScrollAnchor(anchor);
  }
  lockScrollTrackingTemporarily();

  const rotationChanged = rotation.value !== lastRenderedRotation;
  lastRenderedRotation = rotation.value;
  if (rerenderTimer !== null) window.clearTimeout(rerenderTimer);
  const runRedraw = () => {
    rerenderTimer = null;
    if (!pdfDoc || myRenderToken !== renderToken) return;
    cancelMainTasks();
    const curKey = `${scaleValue.value.toFixed(4)}:${rotation.value}`;
    for (const [p, k] of Array.from(renderedPages.entries())) {
      if (k !== curKey) renderedPages.delete(p);
    }

    evictDistantPages();

    const targets =
      visiblePages.size > 0
        ? Array.from(visiblePages).sort((a, b) => a - b)
        : [currentPage.value];
    for (const p of targets) {
      void renderPage(p, myRenderToken, scaleValue.value, rotation.value);
    }
  };
  if (rotationChanged) runRedraw();
  else rerenderTimer = window.setTimeout(runRedraw, 140);
}

function goToPage(pageNum: number, instant = false): void {
  if (pageCount.value === 0) return;
  pendingAnchor = null;
  suppressScrollTracking = false;
  if (scrollUnlockTimer !== null) {
    window.clearTimeout(scrollUnlockTimer);
    scrollUnlockTimer = null;
  }
  const clamped = Math.max(1, Math.min(pageCount.value, Math.round(pageNum)));
  currentPage.value = clamped;
  pageInputText.value = String(clamped);

  const el = pageWrapperRefs.get(clamped);
  el?.scrollIntoView({ behavior: instant ? 'auto' : 'smooth', block: 'start' });
  evictDistantPages();
}

function handlePageInputKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Enter') {
    commitPageInput();
  }
}

function commitPageInput(): void {
  const parsed = Number.parseInt(pageInputText.value.trim(), 10);
  if (Number.isFinite(parsed)) {
    goToPage(parsed);
  } else {
    pageInputText.value = String(currentPage.value);
  }
}

function setCustomScale(nextScale: number): void {
  fitMode.value = 'custom';
  const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.round(nextScale * 100) / 100));
  if (Math.abs(clamped - scaleValue.value) < 0.005) return;
  if (!pendingAnchor) pendingAnchor = captureScrollAnchor();
  suppressScrollTracking = true;
  scaleValue.value = clamped;
}

function zoomOut(): void {
  const step = scaleValue.value <= 1 ? 0.1 : 0.25;
  setCustomScale(scaleValue.value - step);
}

function zoomIn(): void {
  const step = scaleValue.value < 1 ? 0.1 : 0.25;
  setCustomScale(scaleValue.value + step);
}

function resetFitWidth(): void {
  fitMode.value = 'width';
  applyFitScaleIfNeeded();
}

function rotateBy(delta: number): void {
  if (!pendingAnchor) pendingAnchor = captureScrollAnchor();
  suppressScrollTracking = true;
  rotation.value = (rotation.value + delta + 360) % 360;
}

function toggleSidebar(): void {
  sidebarOpen.value = !sidebarOpen.value;
}

async function openSearch(): Promise<void> {
  searchOpen.value = true;
  await nextTick();
  searchInputRef.value?.focus();
  searchInputRef.value?.select();
}

function closeSearch(): void {
  if (searchTimer !== null) {
    window.clearTimeout(searchTimer);
    searchTimer = null;
  }
  searchOpen.value = false;
  searchQuery.value = '';
  searchMatches.value = [];
  activeMatchIdx.value = -1;
  searchToken += 1;
  reapplyAllVisibleHighlights();
}

async function runSearch(query: string): Promise<void> {
  const trimmed = query.trim();
  const mySearchToken = ++searchToken;

  if (!trimmed || !pdfDoc) {
    searchMatches.value = [];
    activeMatchIdx.value = -1;
    searching.value = false;
    reapplyAllVisibleHighlights();
    return;
  }

  searching.value = true;
  const regex = new RegExp(escapeRegExp(trimmed), 'gi');
  const found: SearchMatch[] = [];

  try {
    for (let p = 1; p <= pdfDoc.numPages; p += 1) {
      if (mySearchToken !== searchToken || !pdfDoc) return;
      let items = pageTextCache.get(p);
      if (items === undefined) {
        const page = await pdfDoc.getPage(p);
        if (mySearchToken !== searchToken) return;
        const content = await page.getTextContent();
        items = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .filter((s) => s.length > 0);
        pageTextCache.set(p, items);
      }

      let matchIdx = 0;
      for (const str of items) {
        regex.lastIndex = 0;
        while (regex.exec(str) !== null) {
          found.push({ pageNumber: p, matchIndexInPage: matchIdx });
          matchIdx += 1;
        }
      }
    }

    if (mySearchToken !== searchToken) return;
    searchMatches.value = found;
    activeMatchIdx.value = found.length > 0 ? 0 : -1;
    reapplyAllVisibleHighlights();
    if (found.length > 0) {
      goToMatch(0);
    }
  } finally {
    if (mySearchToken === searchToken) {
      searching.value = false;
    }
  }
}

function goToMatch(index: number): void {
  const total = searchMatches.value.length;
  if (total === 0) return;
  const wrapped = ((index % total) + total) % total;
  activeMatchIdx.value = wrapped;
  const target = searchMatches.value[wrapped];
  if (target.pageNumber !== currentPage.value) {
    goToPage(target.pageNumber);
  }
  void nextTick(() => {
    highlightMatchesInPage(target.pageNumber);
    for (const p of renderedPages.keys()) {
      if (p !== target.pageNumber) highlightMatchesInPage(p);
    }
  });
}

function handleSearchKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    goToMatch(activeMatchIdx.value + (event.shiftKey ? -1 : 1));
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeSearch();
  }
}

function handleWheel(event: WheelEvent): void {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  const delta = event.deltaY < 0 ? 0.1 : -0.1;
  setCustomScale(scaleValue.value + delta);
}

function handleWindowKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return;
  if (!isTabFocusedInShell() || isShellOverlayOpen()) return;

  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();

  if (mod && !event.altKey && !event.shiftKey && key === 'f') {
    event.preventDefault();
    void openSearch();
    return;
  }

  if (mod && !event.altKey && (key === '=' || key === '+')) {
    event.preventDefault();
    zoomIn();
    return;
  }

  if (mod && !event.altKey && key === '-') {
    event.preventDefault();
    zoomOut();
    return;
  }

  if (mod && !event.altKey && key === '0') {
    event.preventDefault();
    fitMode.value = 'width';
    applyFitScaleIfNeeded();
  }
}

const isTabOpen = computed<boolean>(() =>
  tabs.openTabs.some((t) => t.path === props.tab.path)
);

// Immediately destroy the PDF document, workers, and canvas bitmaps when the tab is closed
// (even if still retained in `<KeepAlive>`) so PDF.js memory never lingers after close.
watch(isTabOpen, (open) => {
  if (!open) {
    void cleanupDocument();
  }
});

watch(
  () => props.tab.binaryUrl,
  (url) => {
    void loadPdf(url);
  },
  { immediate: true }
);

watch(currentPage, (p) => {
  pageInputText.value = String(p);
  if (sidebarOpen.value && sidebarTab.value === 'thumbnails') {
    const thumb = thumbWrapperRefs.get(p);
    thumb?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
});

watch(renderKey, () => {
  void handleRenderKeyChange();
});

watch(rotation, async () => {
  if (fitMode.value !== 'custom') {
    applyFitScaleIfNeeded();
  }
  thumbToken += 1;
  cancelThumbTasks();
  renderedThumbs.clear();
  await nextTick();
  setupThumbObserver();
});

watch([sidebarOpen, sidebarTab], async ([open, tab]) => {
  await nextTick();
  if (fitMode.value !== 'custom') {
    applyFitScaleIfNeeded();
  }
  if (open && tab === 'thumbnails') {
    setupThumbObserver();
    const thumb = thumbWrapperRefs.get(currentPage.value);
    thumb?.scrollIntoView({ block: 'nearest' });
  } else {
    thumbObserver?.disconnect();
    thumbObserver = null;
  }
});

watch(searchQuery, (next) => {
  if (searchTimer !== null) {
    window.clearTimeout(searchTimer);
    searchTimer = null;
  }
  if (!next.trim()) {
    void runSearch('');
    return;
  }
  searchTimer = window.setTimeout(() => {
    searchTimer = null;
    void runSearch(next);
  }, 180);
});

onActivated(() => {
  isKeepAliveActive.value = true;
  if (!pdfDoc && props.tab.binaryUrl && isTabOpen.value) {
    void loadPdf(props.tab.binaryUrl);
    return;
  }
  if (pdfDoc && pageCount.value > 0) {
    const targets =
      visiblePages.size > 0
        ? Array.from(visiblePages).sort((a, b) => a - b)
        : [currentPage.value];
    for (const p of targets) {
      void renderPage(p, renderToken, scaleValue.value, rotation.value);
    }
  }
});

onDeactivated(() => {
  isKeepAliveActive.value = false;
  resetAllTextLayers();
  cancelMainTasks();
  cancelThumbTasks();
  // Release rendered page & thumbnail canvas pixel buffers while tab is inactive in <KeepAlive>
  for (const pageNum of Array.from(renderedPages.keys())) {
    releasePageResources(pageNum);
  }
  for (const thumbCanvas of thumbCanvasRefs.values()) {
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;
  }
  renderedThumbs.clear();
  if (resizeTimer !== null) {
    window.clearTimeout(resizeTimer);
    resizeTimer = null;
  }
  if (rerenderTimer !== null) {
    window.clearTimeout(rerenderTimer);
    rerenderTimer = null;
  }
});

onMounted(() => {
  window.addEventListener('keydown', handleWindowKeydown);
  document.addEventListener('pointerdown', handleSelectionPointerDown);
  document.addEventListener('pointerup', handleSelectionPointerUp);
  window.addEventListener('blur', handleSelectionBlur);
  document.addEventListener('keyup', handleSelectionKeyUp);
  document.addEventListener('selectionchange', handleGlobalSelectionChange);
  containerResizeObserver = new ResizeObserver(() => {
    if (fitMode.value === 'custom') return;
    if (resizeTimer) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resizeTimer = null;
      applyFitScaleIfNeeded();
    }, 16);
  });
  if (scrollContainerRef.value) {
    containerResizeObserver.observe(scrollContainerRef.value);
  }
});

watch(scrollContainerRef, (el, prev) => {
  if (prev) containerResizeObserver?.unobserve(prev);
  if (el) containerResizeObserver?.observe(el);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleWindowKeydown);
  document.removeEventListener('pointerdown', handleSelectionPointerDown);
  document.removeEventListener('pointerup', handleSelectionPointerUp);
  window.removeEventListener('blur', handleSelectionBlur);
  document.removeEventListener('keyup', handleSelectionKeyUp);
  document.removeEventListener('selectionchange', handleGlobalSelectionChange);
  if (resizeTimer) window.clearTimeout(resizeTimer);
  if (rerenderTimer !== null) window.clearTimeout(rerenderTimer);
  if (scrollUnlockTimer !== null) window.clearTimeout(scrollUnlockTimer);
  if (scrollRafId !== null) window.cancelAnimationFrame(scrollRafId);
  containerResizeObserver?.disconnect();
  containerResizeObserver = null;
  void cleanupDocument();
});
</script>

<template>
  <div
    ref="rootRef"
    class="relative w-full h-full flex flex-col overflow-hidden bg-[var(--vs-bg-app)]"
  >
    <!-- Pro PDF Toolbar -->
    <div
      class="h-[38px] shrink-0 px-3 flex items-center justify-between gap-2 border-b border-[var(--vs-border)] bg-[var(--vs-bg-surface)] select-none"
    >
      <!-- Left: Sidebar toggle + Page Navigation -->
      <div class="flex items-center gap-1 min-w-0">
        <button
          type="button"
          :disabled="pageCount === 0"
          :aria-label="i18n.t('viewer.pdfSidebar')"
          :aria-pressed="sidebarOpen"
          :title="i18n.t('viewer.pdfSidebar')"
          class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          :class="
            sidebarOpen
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="toggleSidebar"
        >
          <PanelLeft :size="15" />
        </button>

        <div class="w-px h-4 bg-[var(--vs-border)] mx-1" />

        <button
          type="button"
          :disabled="pageCount === 0 || currentPage <= 1"
          :aria-label="i18n.t('viewer.pdfPrevPage')"
          :title="i18n.t('viewer.pdfPrevPage')"
          class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          @click="goToPage(currentPage - 1)"
        >
          <ChevronLeft :size="14" />
        </button>

        <div
          class="flex items-center gap-1.5 text-[11.5px] font-mono tabular-nums text-[var(--vs-text-secondary)]"
        >
          <input
            v-model="pageInputText"
            type="text"
            inputmode="numeric"
            :disabled="pageCount === 0"
            :aria-label="i18n.t('viewer.pdfPageInput')"
            class="w-[38px] h-[22px] px-1 text-center rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[var(--vs-text-primary)] focus:outline-none focus:border-[var(--vs-accent)] disabled:opacity-45"
            @keydown="handlePageInputKeydown"
            @blur="commitPageInput"
          />
          <span class="text-[var(--vs-text-muted)]">/ {{ pageCount || '—' }}</span>
        </div>

        <button
          type="button"
          :disabled="pageCount === 0 || currentPage >= pageCount"
          :aria-label="i18n.t('viewer.pdfNextPage')"
          :title="i18n.t('viewer.pdfNextPage')"
          class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          @click="goToPage(currentPage + 1)"
        >
          <ChevronRight :size="14" />
        </button>
      </div>

      <!-- Center: Zoom Controls -->
      <div class="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          :disabled="pageCount === 0 || scaleValue <= MIN_SCALE"
          :aria-label="i18n.t('viewer.zoomOut')"
          :title="i18n.t('viewer.zoomOut')"
          class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          @click="zoomOut"
        >
          <ZoomOut :size="14" />
        </button>

        <button
          type="button"
          :disabled="pageCount === 0"
          :title="i18n.t('viewer.pdfFitWidth')"
          class="min-w-[46px] h-[22px] px-1.5 rounded-[var(--vs-radius-sm)] text-[11.5px] font-mono tabular-nums text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          @click="resetFitWidth"
        >
          {{ pageCount > 0 ? `${zoomPercent}%` : '—' }}
        </button>

        <button
          type="button"
          :disabled="pageCount === 0 || scaleValue >= MAX_SCALE"
          :aria-label="i18n.t('viewer.zoomIn')"
          :title="i18n.t('viewer.zoomIn')"
          class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          @click="zoomIn"
        >
          <ZoomIn :size="14" />
        </button>
      </div>

      <!-- Right: Rotate + Search -->
      <div class="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          :disabled="pageCount === 0"
          :aria-label="i18n.t('viewer.pdfRotateLeft')"
          :title="i18n.t('viewer.pdfRotateLeft')"
          class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          @click="rotateBy(-90)"
        >
          <RotateCcw :size="14" />
        </button>
        <button
          type="button"
          :disabled="pageCount === 0"
          :aria-label="i18n.t('viewer.pdfRotateRight')"
          :title="i18n.t('viewer.pdfRotateRight')"
          class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          @click="rotateBy(90)"
        >
          <RotateCw :size="14" />
        </button>

        <div class="w-px h-4 bg-[var(--vs-border)] mx-1" />

        <button
          type="button"
          :disabled="pageCount === 0"
          :aria-label="i18n.t('viewer.pdfSearch')"
          :aria-pressed="searchOpen"
          :title="i18n.t('viewer.pdfSearch')"
          class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          :class="
            searchOpen
              ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
              : 'text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="searchOpen ? closeSearch() : openSearch()"
        >
          <Search :size="14" />
        </button>
      </div>
    </div>

    <!-- Floating Search Bar -->
    <div
      v-if="searchOpen"
      class="absolute top-[46px] right-5 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-xl"
    >
      <Search :size="13" class="text-[var(--vs-text-muted)] shrink-0" />
      <input
        ref="searchInputRef"
        v-model="searchQuery"
        type="text"
        :placeholder="i18n.t('viewer.pdfSearchPlaceholder')"
        class="w-[180px] bg-transparent text-[12px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none"
        @keydown="handleSearchKeydown"
      />

      <Loader2 v-if="searching" :size="13" class="animate-spin text-[var(--vs-text-muted)] shrink-0" />
      <span
        v-else-if="searchQuery.trim()"
        class="text-[11px] font-mono tabular-nums text-[var(--vs-text-muted)] shrink-0 px-1"
      >
        {{
          searchMatches.length > 0
            ? `${activeMatchIdx + 1} / ${searchMatches.length}`
            : i18n.t('viewer.pdfSearchNoMatch')
        }}
      </span>

      <button
        type="button"
        :disabled="searchMatches.length === 0"
        :aria-label="i18n.t('viewer.pdfSearchPrev')"
        class="w-5 h-5 rounded flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] disabled:opacity-35 cursor-pointer"
        @click="goToMatch(activeMatchIdx - 1)"
      >
        <ChevronUp :size="13" />
      </button>
      <button
        type="button"
        :disabled="searchMatches.length === 0"
        :aria-label="i18n.t('viewer.pdfSearchNext')"
        class="w-5 h-5 rounded flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] disabled:opacity-35 cursor-pointer"
        @click="goToMatch(activeMatchIdx + 1)"
      >
        <ChevronDown :size="13" />
      </button>
      <button
        type="button"
        :aria-label="i18n.t('common.close')"
        class="w-5 h-5 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
        @click="closeSearch"
      >
        <X :size="13" />
      </button>
    </div>

    <!-- Main Body -->
    <div class="flex-1 min-h-0 flex overflow-hidden">
      <!-- Toggleable Left Sidebar (Thumbnails | Outline) -->
      <aside
        v-if="sidebarOpen && pageCount > 0"
        class="w-[196px] shrink-0 h-full flex flex-col border-r border-[var(--vs-border)] bg-[var(--vs-bg-sidebar)] select-none"
      >
        <div
          class="h-[32px] shrink-0 px-2 flex items-center gap-1 border-b border-[var(--vs-border)]"
        >
          <button
            type="button"
            class="flex-1 h-[22px] rounded-[var(--vs-radius-sm)] text-[11px] font-medium transition-colors cursor-pointer"
            :class="
              sidebarTab === 'thumbnails'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="sidebarTab = 'thumbnails'"
          >
            {{ i18n.t('viewer.pdfThumbnails') }}
          </button>
          <button
            type="button"
            class="flex-1 h-[22px] rounded-[var(--vs-radius-sm)] text-[11px] font-medium transition-colors cursor-pointer"
            :class="
              sidebarTab === 'outline'
                ? 'bg-[var(--vs-bg-active)] text-[var(--vs-text-primary)]'
                : 'text-[var(--vs-text-secondary)] hover:text-[var(--vs-text-primary)]'
            "
            @click="sidebarTab = 'outline'"
          >
            {{ i18n.t('viewer.pdfOutline') }}
          </button>
        </div>

        <!-- Thumbnails List -->
        <div
          v-show="sidebarTab === 'thumbnails'"
          ref="thumbContainerRef"
          class="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-3"
        >
          <button
            v-for="pageNum in pageCount"
            :key="`thumb-${pageNum}`"
            :ref="(el) => setThumbWrapperRef(pageNum, el)"
            :data-thumb-page="pageNum"
            type="button"
            class="w-full flex flex-col items-center gap-1.5 cursor-pointer group"
            @click="goToPage(pageNum)"
          >
            <div
              class="rounded-[3px] overflow-hidden bg-white shadow transition-all"
              :class="
                currentPage === pageNum
                  ? 'ring-2 ring-[var(--vs-accent)] shadow-md'
                  : 'ring-1 ring-[var(--vs-border-strong)] group-hover:ring-[var(--vs-accent)]/60'
              "
              :style="thumbCanvasStyle(pageNum)"
            >
              <canvas :ref="(el) => setThumbCanvasRef(pageNum, el)" class="block" />
            </div>
            <span
              class="text-[10.5px] font-mono tabular-nums"
              :class="
                currentPage === pageNum
                  ? 'text-[var(--vs-accent)] font-semibold'
                  : 'text-[var(--vs-text-muted)]'
              "
            >
              {{ pageNum }}
            </span>
          </button>
        </div>

        <!-- Outline Tree -->
        <div
          v-show="sidebarTab === 'outline'"
          class="flex-1 min-h-0 overflow-y-auto p-2 space-y-0.5"
        >
          <div
            v-if="outlineItems.length === 0"
            class="px-2 py-8 text-center text-[11.5px] text-[var(--vs-text-muted)]"
          >
            {{ i18n.t('viewer.pdfOutlineEmpty') }}
          </div>
          <PdfOutlineNode
            v-for="item in outlineItems"
            :key="item.id"
            :item="item"
            :depth="0"
            :active-page="currentPage"
            @navigate="(p) => goToPage(p)"
          />
        </div>
      </aside>

      <!-- Document Viewport -->
      <div class="flex-1 min-w-0 h-full relative flex flex-col overflow-hidden">
        <!-- Loading -->
        <div
          v-if="loading"
          class="flex-1 flex items-center justify-center gap-2 text-[13px] text-[var(--vs-text-muted)]"
        >
          <Loader2 :size="16" class="animate-spin" />
          <span>{{ i18n.t('viewer.pdfLoading') }}</span>
        </div>

        <!-- Error -->
        <div
          v-else-if="errorMsg"
          class="flex-1 flex items-center justify-center p-6 text-center text-[13px] text-[var(--vs-text-muted)]"
        >
          {{ errorMsg }}
        </div>

        <!-- Scrollable Pages Stage -->
        <div
          v-else
          ref="scrollContainerRef"
          class="vs-pdf-scroll-stage flex-1 min-h-0 overflow-auto px-6 py-5 bg-[var(--vs-bg-app)]"
          @scroll.passive="handleScroll"
          @wheel="handleWheel"
        >
          <div class="flex flex-col items-center gap-5 min-w-fit mx-auto">
            <div
              v-for="pageNum in pageCount"
              :key="`page-${pageNum}`"
              :ref="(el) => setPageWrapperRef(pageNum, el)"
              :data-pdf-page="pageNum"
              :style="pageBoxStyle(pageNum)"
              data-selectable="true"
              class="vs-pdf-page relative bg-white rounded-[3px] shadow-[0_4px_16px_rgba(0,0,0,0.22)] overflow-hidden shrink-0"
            >
              <canvas
                :ref="(el) => setCanvasRef(pageNum, el)"
                class="vs-pdf-canvas block w-full h-full"
              />
              <div
                :ref="(el) => setTextLayerRef(pageNum, el)"
                data-selectable="true"
                class="vs-pdf-text-layer select-text"
                @mousedown="onTextLayerMouseDown"
                @copy="onTextLayerCopy"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vs-pdf-scroll-stage {
  overflow-anchor: none;
  -webkit-overflow-scrolling: touch;
}

.vs-pdf-page {
  contain: layout style paint;
}

.vs-pdf-canvas {
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
}

.vs-pdf-text-layer {
  position: absolute;
  inset: 0;
  overflow: clip;
  opacity: 1;
  line-height: 1;
  letter-spacing: normal;
  word-spacing: normal;
  text-size-adjust: none;
  -webkit-text-size-adjust: none;
  forced-color-adjust: none;
  transform-origin: 0 0;
  cursor: text;
  user-select: text;
  -webkit-user-select: text;
  z-index: 2;
  --min-font-size: 1;
  --text-scale-factor: calc(var(--total-scale-factor, 1) * var(--min-font-size));
  --min-font-size-inv: calc(1 / var(--min-font-size));
}

.vs-pdf-text-layer :deep(span),
.vs-pdf-text-layer :deep(br) {
  color: transparent;
  position: absolute;
  white-space: pre;
  cursor: text;
  transform-origin: 0% 0%;
  -webkit-user-select: text;
  user-select: text;
}

.vs-pdf-text-layer :deep(> :not(.markedContent)),
.vs-pdf-text-layer :deep(.markedContent span:not(.markedContent)) {
  z-index: 1;
  --font-height: 0;
  font-size: calc(var(--text-scale-factor) * var(--font-height));
  --scale-x: 1;
  --rotate: 0deg;
  transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
}

.vs-pdf-text-layer :deep(.markedContent) {
  display: contents;
}

.vs-pdf-text-layer :deep(::selection) {
  background: rgba(0, 120, 212, 0.3);
  color: transparent;
}

.vs-pdf-text-layer :deep(br::selection) {
  background: transparent;
}

.vs-pdf-text-layer :deep(mark.vs-pdf-hit) {
  background: rgba(250, 204, 21, 0.45);
  color: transparent;
  border-radius: 2px;
}

.vs-pdf-text-layer :deep(mark.vs-pdf-hit.active) {
  background: rgba(249, 115, 22, 0.65);
  box-shadow: 0 0 0 1px rgba(249, 115, 22, 0.9);
}

.vs-pdf-text-layer :deep(.endOfContent) {
  display: block;
  position: absolute;
  inset: 100% 0 0;
  z-index: 0;
  cursor: text;
  user-select: none;
  -webkit-user-select: none;
}

.vs-pdf-text-layer.selecting :deep(.endOfContent) {
  top: 0;
}
</style>
