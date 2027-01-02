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
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe,
  Home,
  Lock,
  Pause,
  Play,
  RotateCw,
  Shield,
  ShieldOff,
  SlidersHorizontal,
  X,
} from 'lucide-vue-next';
import {
  closeEmbeddedBrowser,
  configureEmbeddedBrowser,
  isTauriRuntime,
  navigateEmbeddedBrowser,
  navigateEmbeddedBrowserHistory,
  openExternalUrl,
  reloadEmbeddedBrowser,
  setEmbeddedBrowserBounds,
  setEmbeddedBrowserVisible,
  useI18nStore,
  useOverlayStore,
  usePlatformCapabilities,
  useShellStore,
  useTabsStore,
  type OpenTab,
} from '../../core';
import {
  applyAndPersistBrowserSettings,
  BROWSER_PLUGIN_ID,
  BROWSER_VIEW_ID,
  browserState,
  createEmptyShieldStats,
  deriveBrowserSessionId,
  formatBlockedBadge,
  formatBrowserTabTitle,
  isHostnameAllowlisted,
  normalizeBrowserInput,
  toBrowserEngineConfig,
  type BrowserNavState,
  type BrowserShieldStats,
} from './browserState';

const props = defineProps<{
  tab: OpenTab;
}>();

const i18n = useI18nStore();
const overlay = useOverlayStore();
const shell = useShellStore();
const tabs = useTabsStore();
const caps = usePlatformCapabilities();

const sessionId = deriveBrowserSessionId(props.tab.path);

const viewportEl = ref<HTMLDivElement | null>(null);
const omniboxInputRef = ref<HTMLInputElement | null>(null);

const currentUrl = ref<string>(browserState.currentUrl);
const addressInput = ref<string>(browserState.currentUrl);
const isOmniboxFocused = ref<boolean>(false);
const isLoading = ref<boolean>(false);
const loadProgress = ref<number>(0);
const errorMsg = ref<string | null>(null);
const isKeepAliveActive = ref<boolean>(true);
const hasSpawnedWebview = ref<boolean>(false);
const shieldPanelOpen = ref<boolean>(false);
const shieldStats = ref<BrowserShieldStats>(createEmptyShieldStats(sessionId));

let resizeObserver: ResizeObserver | null = null;
let boundsRafId: number | null = null;
let lastSentBounds: { x: number; y: number; width: number; height: number } | null = null;
let lastAppliedNonce = browserState.navigationNonce;
let lastAppliedShieldVersion = browserState.shieldVersion;
let unlistenShieldStats: (() => void) | null = null;
let unlistenNavState: (() => void) | null = null;

const isEmbeddedSupported = computed<boolean>(() =>
  Boolean(caps.value.supportsEmbeddedBrowser && isTauriRuntime())
);

const isHttpsUrl = computed<boolean>(() => currentUrl.value.startsWith('https://'));

const currentHostname = computed<string>(() => {
  try {
    return new URL(currentUrl.value).hostname.toLowerCase();
  } catch {
    return '';
  }
});

const isSiteAllowlisted = computed<boolean>(() =>
  isHostnameAllowlisted(currentHostname.value, browserState.settings.allowlistedDomains)
);

const isShieldActiveForSite = computed<boolean>(
  () => browserState.settings.adblockEnabled && !isSiteAllowlisted.value
);

const blockedBadgeText = computed<string>(() =>
  isShieldActiveForSite.value ? formatBlockedBadge(shieldStats.value.totalBlocked) : ''
);

const progressBarWidth = computed<string>(() => {
  const clamped = Math.max(8, Math.min(100, Math.round(loadProgress.value * 100)));
  return `${clamped}%`;
});

const hasBlockingOverlay = computed<boolean>(
  () =>
    shell.settingsOpen ||
    shell.commandPaletteOpen ||
    shell.launcherModalOpen ||
    Boolean(overlay.activeDialog) ||
    Boolean(overlay.contextMenu)
);

const isTabOpen = computed<boolean>(() =>
  tabs.openTabs.some((t) => t.path === props.tab.path)
);

const isTabActive = computed<boolean>(
  () => isKeepAliveActive.value && isTabOpen.value && tabs.activeTabPath === props.tab.path
);

const shouldBeVisible = computed<boolean>(
  () => isEmbeddedSupported.value && isTabActive.value && !hasBlockingOverlay.value
);

const uiText = computed(() => {
  const en = i18n.lang === 'en';
  const hostLabel = currentHostname.value || (en ? 'this site' : 'trang này');
  return {
    back: en ? 'Back' : 'Quay lại',
    forward: en ? 'Forward' : 'Tiến tới',
    reload: en ? 'Reload' : 'Tải lại',
    home: en ? 'Homepage' : 'Trang chủ',
    omniboxPlaceholder: en ? 'Enter URL or search...' : 'Nhập địa chỉ web hoặc tìm kiếm...',
    shieldOn: en
      ? `Shield active on ${hostLabel} (${shieldStats.value.totalBlocked} blocked)`
      : `Khiên chặn đang bật trên ${hostLabel} (đã chặn ${shieldStats.value.totalBlocked})`,
    shieldOff: en
      ? `Shield paused on ${hostLabel}`
      : `Khiên chặn đang tạm tắt trên ${hostLabel}`,
    shieldStatusActive: en ? `Protecting ${hostLabel}` : `Đang bảo vệ ${hostLabel}`,
    shieldStatusPaused: en ? `Paused on ${hostLabel}` : `Đã tạm tắt trên ${hostLabel}`,
    shieldBlockedTotal: en ? 'Blocked' : 'Đã chặn',
    shieldNetwork: en ? 'Network' : 'Mạng',
    shieldScripts: en ? 'Scripts' : 'Mã theo dõi',
    shieldYoutube: 'YouTube',
    shieldCosmetic: en ? 'Cosmetic' : 'Khung QC',
    shieldPauseBtn: en ? 'Pause on site' : 'Tạm tắt trên trang này',
    shieldResumeBtn: en ? 'Enable Shield' : 'Bật lại khiên chặn',
    shieldClosePanel: en ? 'Close shield summary' : 'Đóng bảng thống kê khiên chặn',
    settings: en ? 'Browser Settings' : 'Cài đặt trình duyệt',
    openExternal: en ? 'Open in External Browser' : 'Mở bằng trình duyệt ngoài',
    fallbackTitle: en ? 'External Browser' : 'Trình duyệt ngoài',
    fallbackDesc: en
      ? 'Embedded child WebViews are unavailable on this platform. Launch the page in your device browser below.'
      : 'Môi trường hiện tại không hỗ trợ khung web nhúng trực tiếp. Nhấn nút bên dưới để mở trang trong trình duyệt của thiết bị.',
    launchExternalBtn: en ? 'Open in External Browser' : 'Mở trang web',
    overlayPaused: en
      ? 'Browser view is temporarily paused while a modal overlay is open.'
      : 'Khung trình duyệt tạm ẩn khi hộp thoại hệ thống đang mở.',
  };
});

function readViewportBounds(): { x: number; y: number; width: number; height: number } | null {
  const el = viewportEl.value;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return null;
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  };
}

async function navigateToUrl(targetUrl: string): Promise<void> {
  currentUrl.value = targetUrl;
  addressInput.value = targetUrl;
  errorMsg.value = null;
  isLoading.value = true;
  loadProgress.value = 0.15;
  shieldStats.value = createEmptyShieldStats(sessionId);
  browserState.shieldStats = shieldStats.value;

  const title = formatBrowserTabTitle(targetUrl, i18n.t('builtin.browser.name'));
  tabs.setVirtualTabTitle(BROWSER_PLUGIN_ID, BROWSER_VIEW_ID, title);

  if (!isEmbeddedSupported.value) {
    isLoading.value = false;
    loadProgress.value = 0;
    return;
  }

  await nextTick();
  const bounds = readViewportBounds() ?? { x: 0, y: 76, width: 800, height: 600 };

  try {
    if (!browserState.engineConfigured) {
      await configureEmbeddedBrowser(toBrowserEngineConfig(browserState.settings)).catch(() => {});
      browserState.engineConfigured = true;
    }
    await navigateEmbeddedBrowser({
      sessionId,
      url: targetUrl,
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      visible: shouldBeVisible.value,
    });
    hasSpawnedWebview.value = true;
  } catch (err) {
    isLoading.value = false;
    loadProgress.value = 0;
    errorMsg.value = err instanceof Error ? err.message : String(err);
  }
}

function scheduleBoundsSync(): void {
  if (!isEmbeddedSupported.value || !hasSpawnedWebview.value || !shouldBeVisible.value) {
    return;
  }
  if (boundsRafId !== null) return;
  boundsRafId = window.requestAnimationFrame(() => {
    boundsRafId = null;
    if (!isEmbeddedSupported.value || !hasSpawnedWebview.value || !shouldBeVisible.value) {
      return;
    }
    const bounds = readViewportBounds();
    if (!bounds) return;
    if (
      lastSentBounds &&
      lastSentBounds.x === bounds.x &&
      lastSentBounds.y === bounds.y &&
      lastSentBounds.width === bounds.width &&
      lastSentBounds.height === bounds.height
    ) {
      return;
    }
    lastSentBounds = bounds;
    void setEmbeddedBrowserBounds(sessionId, bounds).catch(() => {});
  });
}

function submitOmnibox(): void {
  const normalized = normalizeBrowserInput(addressInput.value);
  if (!normalized.ok || !normalized.url) {
    errorMsg.value = normalized.reason || 'Blocked URL.';
    return;
  }
  browserState.currentUrl = normalized.url;
  void navigateToUrl(normalized.url);
  omniboxInputRef.value?.blur();
}

function handleOmniboxFocus(event: FocusEvent): void {
  isOmniboxFocused.value = true;
  (event.target as HTMLInputElement).select();
}

function handleOmniboxBlur(): void {
  isOmniboxFocused.value = false;
}

function handleOmniboxKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Escape') {
    addressInput.value = currentUrl.value;
    errorMsg.value = null;
    omniboxInputRef.value?.blur();
  }
}

function handleBack(): void {
  if (!isEmbeddedSupported.value || !hasSpawnedWebview.value) return;
  void navigateEmbeddedBrowserHistory(sessionId, 'back').catch(() => {});
}

function handleForward(): void {
  if (!isEmbeddedSupported.value || !hasSpawnedWebview.value) return;
  void navigateEmbeddedBrowserHistory(sessionId, 'forward').catch(() => {});
}

function handleReload(): void {
  if (!isEmbeddedSupported.value || !hasSpawnedWebview.value) return;
  isLoading.value = true;
  loadProgress.value = 0.15;
  shieldStats.value = createEmptyShieldStats(sessionId);
  browserState.shieldStats = shieldStats.value;
  void reloadEmbeddedBrowser(sessionId).catch(() => {});
}

function handleHome(): void {
  const home = browserState.settings.homepage;
  browserState.currentUrl = home;
  void navigateToUrl(home);
}

function toggleShieldPanel(): void {
  shieldPanelOpen.value = !shieldPanelOpen.value;
  void nextTick(() => scheduleBoundsSync());
}

async function handleToggleShieldForSite(): Promise<void> {
  const prev = browserState.settings;
  const host = currentHostname.value.replace(/^www\./, '');
  let nextAllowlist = [...prev.allowlistedDomains];
  let nextAdblockEnabled = prev.adblockEnabled;

  if (!prev.adblockEnabled) {
    nextAdblockEnabled = true;
  } else if (host) {
    if (isHostnameAllowlisted(currentHostname.value, nextAllowlist)) {
      nextAllowlist = nextAllowlist.filter(
        (d) => !(host === d || host.endsWith(`.${d}`))
      );
    } else {
      nextAllowlist.push(host);
    }
  } else {
    nextAdblockEnabled = !prev.adblockEnabled;
  }

  const nextSettings = {
    ...prev,
    adblockEnabled: nextAdblockEnabled,
    allowlistedDomains: nextAllowlist,
  };
  await applyAndPersistBrowserSettings(nextSettings);
  browserState.shieldVersion += 1;
  lastAppliedShieldVersion = browserState.shieldVersion;
  await configureEmbeddedBrowser(toBrowserEngineConfig(browserState.settings)).catch(() => {});
  if (isEmbeddedSupported.value && hasSpawnedWebview.value) {
    await reloadEmbeddedBrowser(sessionId).catch(() => {});
  }
  const activeNow = isShieldActiveForSite.value;
  overlay.pushToast({
    level: activeNow ? 'success' : 'info',
    title:
      i18n.lang === 'en'
        ? activeNow
          ? `Ad Shield active on ${host || 'browser'}`
          : `Ad Shield paused on ${host || 'browser'}`
        : activeNow
          ? `Đã bật khiên chặn quảng cáo trên ${host || 'trình duyệt'}`
          : `Đã tạm tắt khiên chặn trên ${host || 'trình duyệt'}`,
    durationMs: 2200,
    recordInCenter: false,
  });
}

function handleOpenSettings(): void {
  shieldPanelOpen.value = false;
  shell.openSettings(`plugin:${BROWSER_PLUGIN_ID}`);
}

function handleOpenExternal(): void {
  if (!currentUrl.value) return;
  void openExternalUrl(currentUrl.value);
}

function handleWindowResize(): void {
  scheduleBoundsSync();
}

function destroySessionWebview(): void {
  if (hasSpawnedWebview.value) {
    hasSpawnedWebview.value = false;
    lastSentBounds = null;
    isLoading.value = false;
    loadProgress.value = 0;
    shieldStats.value = createEmptyShieldStats(sessionId);
    browserState.shieldStats = shieldStats.value;
    browserState.engineConfigured = false;
    void closeEmbeddedBrowser(sessionId);
  }
}

async function attachNativeEventListeners(): Promise<void> {
  if (!isEmbeddedSupported.value) return;
  try {
    const { listen } = await import('@tauri-apps/api/event');
    unlistenShieldStats = await listen<BrowserShieldStats>('browser:shield-stats', (ev) => {
      const payload = ev.payload;
      if (!payload || payload.sessionId !== sessionId) return;
      shieldStats.value = payload;
      browserState.shieldStats = payload;
    });
    unlistenNavState = await listen<BrowserNavState>('browser:nav-state', (ev) => {
      const payload = ev.payload;
      if (!payload || payload.sessionId !== sessionId) return;
      if (payload.url) {
        currentUrl.value = payload.url;
        browserState.currentUrl = payload.url;
        if (!isOmniboxFocused.value) {
          addressInput.value = payload.url;
        }
        const tabTitle = formatBrowserTabTitle(payload.url, i18n.t('builtin.browser.name'));
        tabs.setVirtualTabTitle(BROWSER_PLUGIN_ID, BROWSER_VIEW_ID, tabTitle);
      }
      isLoading.value = Boolean(payload.isLoading);
      loadProgress.value = Number.isFinite(payload.progress) ? payload.progress : 0;
    });
  } catch {
    // Non-Tauri or unit test runtime: silently ignore.
  }
}

// Destroy the native child WebView immediately when the Browser tab is closed (even if cached in <KeepAlive>)
watch(isTabOpen, (open) => {
  if (!open) {
    shieldPanelOpen.value = false;
    destroySessionWebview();
    browserState.currentUrl = browserState.settings.homepage;
    currentUrl.value = browserState.settings.homepage;
    addressInput.value = browserState.settings.homepage;
  }
});

// Creation-time WebView properties close active child webviews on Rust side; respawn cleanly on resume
watch(
  () => [browserState.settings.incognito, browserState.settings.userAgentPreset],
  () => {
    hasSpawnedWebview.value = false;
  }
);

watch(shouldBeVisible, async (visible) => {
  if (!isEmbeddedSupported.value) return;

  if (!hasSpawnedWebview.value) {
    if (visible) {
      await navigateToUrl(currentUrl.value);
    }
    return;
  }

  if (visible) {
    await nextTick();
    const bounds = readViewportBounds();
    if (bounds) {
      await setEmbeddedBrowserBounds(sessionId, bounds).catch(() => {});
    }
    await setEmbeddedBrowserVisible(sessionId, true).catch(() => {});
    if (lastAppliedShieldVersion !== browserState.shieldVersion) {
      lastAppliedShieldVersion = browserState.shieldVersion;
      await reloadEmbeddedBrowser(sessionId).catch(() => {});
    }
  } else {
    await setEmbeddedBrowserVisible(sessionId, false).catch(() => {});
  }
});

watch(
  () => browserState.navigationNonce,
  (nonce) => {
    if (nonce === lastAppliedNonce) return;
    lastAppliedNonce = nonce;
    void navigateToUrl(browserState.currentUrl);
  }
);

watch(
  [
    () => shell.sidebarOpen,
    () => shell.sidebarWidth,
    () => shell.rightSidebarOpen,
    () => shell.rightSidebarWidth,
    shieldPanelOpen,
  ],
  () => {
    void nextTick(() => scheduleBoundsSync());
  }
);

onActivated(() => {
  isKeepAliveActive.value = true;
  if (browserState.navigationNonce !== lastAppliedNonce) {
    lastAppliedNonce = browserState.navigationNonce;
    void navigateToUrl(browserState.currentUrl);
  } else if (!hasSpawnedWebview.value && shouldBeVisible.value) {
    void navigateToUrl(browserState.currentUrl);
  } else {
    scheduleBoundsSync();
  }
});

onDeactivated(() => {
  isKeepAliveActive.value = false;
  if (!isTabOpen.value) {
    destroySessionWebview();
    return;
  }
  if (isEmbeddedSupported.value && hasSpawnedWebview.value) {
    void setEmbeddedBrowserVisible(sessionId, false).catch(() => {});
  }
});

onMounted(() => {
  resizeObserver = new ResizeObserver(() => {
    scheduleBoundsSync();
  });
  if (viewportEl.value) {
    resizeObserver.observe(viewportEl.value);
  }
  window.addEventListener('resize', handleWindowResize);
  void attachNativeEventListeners();

  lastAppliedNonce = browserState.navigationNonce;
  void navigateToUrl(browserState.currentUrl);
});

watch(viewportEl, (el, prev) => {
  if (prev) resizeObserver?.unobserve(prev);
  if (el) resizeObserver?.observe(el);
});

onBeforeUnmount(() => {
  if (boundsRafId !== null) {
    window.cancelAnimationFrame(boundsRafId);
    boundsRafId = null;
  }
  resizeObserver?.disconnect();
  resizeObserver = null;
  window.removeEventListener('resize', handleWindowResize);
  unlistenShieldStats?.();
  unlistenShieldStats = null;
  unlistenNavState?.();
  unlistenNavState = null;

  destroySessionWebview();
});
</script>

<template>
  <div class="w-full h-full flex flex-col overflow-hidden bg-[var(--vs-bg-app)]">
    <!-- Top Browser Toolbar -->
    <div
      class="relative h-[38px] shrink-0 px-2.5 flex items-center gap-1.5 border-b border-[var(--vs-border)] bg-[var(--vs-bg-surface)] select-none"
    >
      <!-- History, Reload & Home Controls -->
      <div class="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          :disabled="!isEmbeddedSupported || !hasSpawnedWebview"
          :aria-label="uiText.back"
          :title="uiText.back"
          class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
          @click="handleBack"
        >
          <ArrowLeft :size="14" />
        </button>

        <button
          type="button"
          :disabled="!isEmbeddedSupported || !hasSpawnedWebview"
          :aria-label="uiText.forward"
          :title="uiText.forward"
          class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
          @click="handleForward"
        >
          <ArrowRight :size="14" />
        </button>

        <button
          type="button"
          :disabled="!isEmbeddedSupported || !hasSpawnedWebview"
          :aria-label="uiText.reload"
          :title="uiText.reload"
          class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
          @click="handleReload"
        >
          <RotateCw :size="13.5" :class="isLoading ? 'animate-spin' : ''" />
        </button>

        <button
          type="button"
          :aria-label="uiText.home"
          :title="uiText.home"
          class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer transition-colors"
          @click="handleHome"
        >
          <Home :size="13.5" />
        </button>
      </div>

      <!-- URL / Search Omnibox -->
      <form
        class="flex-1 min-w-0 flex items-center gap-2 h-[26px] px-2.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] focus-within:border-[var(--vs-accent)] transition-colors"
        @submit.prevent="submitOmnibox"
      >
        <Lock
          v-if="isHttpsUrl"
          :size="12"
          class="text-[var(--vs-text-muted)] shrink-0"
        />
        <Globe
          v-else
          :size="12"
          class="text-[var(--vs-text-muted)] shrink-0"
        />
        <input
          ref="omniboxInputRef"
          v-model="addressInput"
          type="text"
          spellcheck="false"
          autocomplete="off"
          data-selectable="true"
          :placeholder="uiText.omniboxPlaceholder"
          class="flex-1 min-w-0 bg-transparent text-[12px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none select-text"
          @focus="handleOmniboxFocus"
          @blur="handleOmniboxBlur"
          @keydown="handleOmniboxKeydown"
        />
      </form>

      <!-- Shield Counter Button + Browser Settings + External Launcher -->
      <div class="flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          :aria-label="isShieldActiveForSite ? uiText.shieldOn : uiText.shieldOff"
          :title="isShieldActiveForSite ? uiText.shieldOn : uiText.shieldOff"
          :aria-expanded="shieldPanelOpen"
          class="h-7 px-1.5 min-w-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center gap-1 transition-colors cursor-pointer"
          :class="
            shieldPanelOpen
              ? 'bg-[var(--vs-accent-subtle)] text-[var(--vs-accent)]'
              : isShieldActiveForSite
                ? 'text-[var(--vs-accent)] hover:bg-[var(--vs-accent-subtle)]'
                : 'text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)]'
          "
          @click="toggleShieldPanel"
        >
          <Shield v-if="isShieldActiveForSite" :size="14" class="shrink-0" />
          <ShieldOff v-else :size="14" class="shrink-0" />
          <span
            v-if="blockedBadgeText"
            class="text-[10.5px] font-semibold tabular-nums leading-none px-1 py-0.5 rounded bg-[var(--vs-accent-subtle)] text-[var(--vs-accent)]"
          >
            {{ blockedBadgeText }}
          </span>
        </button>

        <button
          type="button"
          :aria-label="uiText.settings"
          :title="uiText.settings"
          class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer transition-colors"
          @click="handleOpenSettings"
        >
          <SlidersHorizontal :size="13.5" />
        </button>

        <button
          type="button"
          :aria-label="uiText.openExternal"
          :title="uiText.openExternal"
          class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer transition-colors"
          @click="handleOpenExternal"
        >
          <ExternalLink :size="13.5" />
        </button>
      </div>

      <!-- Thin Loading Progress Bar -->
      <div
        v-if="isLoading"
        class="pointer-events-none absolute left-0 right-0 bottom-0 h-[2px] bg-transparent overflow-hidden"
      >
        <div
          class="h-full bg-[var(--vs-accent)] transition-[width] duration-150 ease-out"
          :style="{ width: progressBarWidth }"
        />
      </div>
    </div>

    <!-- Collapsible Inline Shield Summary Bar (pushed cleanly above native child WebView) -->
    <div
      v-if="shieldPanelOpen"
      class="shrink-0 px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--vs-border)] bg-[var(--vs-bg-elevated)] text-[11.5px] select-none"
    >
      <div class="flex flex-wrap items-center gap-3 min-w-0">
        <div class="flex items-center gap-1.5 font-medium text-[var(--vs-text-primary)]">
          <Shield
            v-if="isShieldActiveForSite"
            :size="13.5"
            class="text-[var(--vs-accent)] shrink-0"
          />
          <ShieldOff
            v-else
            :size="13.5"
            class="text-[var(--vs-text-muted)] shrink-0"
          />
          <span class="truncate">
            {{ isShieldActiveForSite ? uiText.shieldStatusActive : uiText.shieldStatusPaused }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-[var(--vs-text-secondary)] tabular-nums">
          <span class="px-1.5 py-0.5 rounded bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">
            {{ uiText.shieldBlockedTotal }}:
            <strong class="text-[var(--vs-text-primary)]">{{ shieldStats.totalBlocked }}</strong>
          </span>
          <span v-if="shieldStats.networkBlocked > 0">
            {{ uiText.shieldNetwork }}: {{ shieldStats.networkBlocked }}
          </span>
          <span v-if="shieldStats.scriptBlocked > 0">
            {{ uiText.shieldScripts }}: {{ shieldStats.scriptBlocked }}
          </span>
          <span v-if="shieldStats.youtubeBlocked > 0">
            {{ uiText.shieldYoutube }}: {{ shieldStats.youtubeBlocked }}
          </span>
          <span v-if="shieldStats.cosmeticBlocked > 0">
            {{ uiText.shieldCosmetic }}: {{ shieldStats.cosmeticBlocked }}
          </span>
        </div>
      </div>

      <div class="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          class="inline-flex items-center gap-1 px-2 py-1 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-surface)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer transition-colors"
          @click="handleToggleShieldForSite"
        >
          <Pause v-if="isShieldActiveForSite" :size="11.5" />
          <Play v-else :size="11.5" />
          <span>{{ isShieldActiveForSite ? uiText.shieldPauseBtn : uiText.shieldResumeBtn }}</span>
        </button>

        <button
          type="button"
          class="inline-flex items-center gap-1 px-2 py-1 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer transition-colors"
          @click="handleOpenSettings"
        >
          <SlidersHorizontal :size="11.5" />
          <span>{{ uiText.settings }}</span>
        </button>

        <button
          type="button"
          :aria-label="uiText.shieldClosePanel"
          class="w-6 h-6 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
          @click="toggleShieldPanel"
        >
          <X :size="12.5" />
        </button>
      </div>
    </div>

    <!-- Validation / Navigation Error Banner -->
    <div
      v-if="errorMsg"
      class="shrink-0 px-3 py-1.5 flex items-center gap-2 text-[11.5px] bg-[var(--vs-bg-elevated)] border-b border-[var(--vs-border)] text-[var(--vs-text-primary)]"
    >
      <AlertCircle :size="13.5" class="text-[var(--vs-accent)] shrink-0" />
      <span class="truncate">{{ errorMsg }}</span>
    </div>

    <!-- Desktop Embedded Native WebView Host Viewport -->
    <div
      v-if="isEmbeddedSupported"
      ref="viewportEl"
      class="flex-1 w-full h-full min-h-0 relative bg-[var(--vs-bg-app)]"
    >
      <div
        v-if="hasBlockingOverlay"
        class="w-full h-full flex flex-col items-center justify-center gap-2 p-6 text-center text-[12.5px] text-[var(--vs-text-muted)] select-none"
      >
        <Globe :size="20" class="opacity-60" />
        <span>{{ uiText.overlayPaused }}</span>
      </div>
    </div>

    <!-- Mobile / Web Dev Runtime Fallback Panel -->
    <div
      v-else
      class="flex-1 min-h-0 flex items-center justify-center p-6 bg-[var(--vs-bg-app)] overflow-auto"
    >
      <div
        class="w-full max-w-[440px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] p-6 text-center shadow-sm"
      >
        <div
          class="w-11 h-11 mx-auto mb-3.5 rounded-[var(--vs-radius-md)] flex items-center justify-center bg-[var(--vs-bg-elevated)] border border-[var(--vs-border)] text-[var(--vs-accent)]"
        >
          <Globe :size="20" />
        </div>

        <h3 class="text-[14.5px] font-semibold text-[var(--vs-text-primary)]">
          {{ uiText.fallbackTitle }}
        </h3>

        <p class="mt-1.5 text-[12.5px] leading-relaxed text-[var(--vs-text-secondary)]">
          {{ uiText.fallbackDesc }}
        </p>

        <div
          class="mt-4 px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-input)] text-[11.5px] font-mono text-[var(--vs-text-primary)] truncate select-all"
          :title="currentUrl"
        >
          {{ currentUrl }}
        </div>

        <button
          type="button"
          class="mt-4 inline-flex items-center justify-center gap-2 h-8 px-4 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] transition-colors cursor-pointer"
          @click="handleOpenExternal"
        >
          <ExternalLink :size="14" />
          <span>{{ uiText.launchExternalBtn }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
