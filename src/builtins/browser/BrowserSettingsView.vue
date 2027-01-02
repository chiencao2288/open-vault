<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Check,
  Download,
  Globe,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-vue-next';
import {
  configureEmbeddedBrowser,
  deleteBrowserFilterList,
  DropdownSelect,
  fetchBrowserFilterList,
  ToggleSwitch,
  useI18nStore,
  useOverlayStore,
  useTabsStore,
  type DropdownOption,
} from '../../core';
import {
  BROWSER_TAB_PATH,
  browserState,
  DEFAULT_BROWSER_URL,
  getDefaultBrowserSettings,
  normalizeBrowserInput,
  normalizeBrowserSettings,
  RECOMMENDED_FILTER_LISTS,
  toBrowserEngineConfig,
  type BrowserFilterSubscription,
  type BrowserPluginSettings,
  type SearchEngineId,
  type UserAgentPreset,
} from './browserState';

const props = defineProps<{
  data: Record<string, unknown>;
}>();

const emit = defineEmits<{
  (e: 'save', next: Record<string, unknown>): void;
}>();

const i18n = useI18nStore();
const overlay = useOverlayStore();
const tabs = useTabsStore();
const local = ref<BrowserPluginSettings>(normalizeBrowserSettings(props.data));
const homepageInput = ref<string>(local.value.homepage);
const homepageError = ref<string>('');
const customRulesDraft = ref<string>(local.value.customRules);
const newDomainInput = ref<string>('');
const newFilterUrlInput = ref<string>('');
const filterUrlError = ref<string>('');
const downloadingUrls = ref<Set<string>>(new Set());
const isUpdatingAll = ref<boolean>(false);

watch(
  () => props.data,
  (next) => {
    const norm = normalizeBrowserSettings(next);
    local.value = norm;
    homepageInput.value = norm.homepage;
    customRulesDraft.value = norm.customRules;
  },
  { deep: true }
);

const copy = computed(() => {
  const en = i18n.lang === 'en';
  return {
    secStartup: en ? 'Startup & Search' : 'Khởi động & Tìm kiếm',
    homepageLabel: en ? 'Default Homepage' : 'Trang chủ mặc định',
    homepageDesc: en
      ? 'Opened automatically when launching the built-in browser or clicking Home.'
      : 'Tự động tải khi mở trình duyệt mới hoặc nhấn nút Trang chủ.',
    homepageReset: en ? 'Reset' : 'Mặc định',
    homepageInvalid: en ? 'Enter a valid http:// or https:// URL.' : 'Vui lòng nhập địa chỉ http:// hoặc https:// hợp lệ.',
    searchEngineLabel: en ? 'Omnibox Search Engine' : 'Công cụ tìm kiếm trên thanh địa chỉ',
    searchEngineDesc: en
      ? 'Used when typing keywords instead of a web address.'
      : 'Dùng khi bạn nhập từ khóa thay vì địa chỉ trang web.',
    externalLinksLabel: en ? 'Open Note Web Links Here' : 'Mở liên kết web trong ghi chú tại đây',
    externalLinksDesc: en
      ? 'Route external links inside Markdown notes to the built-in browser tab instead of the system browser.'
      : 'Mở liên kết web từ ghi chú ngay trong tab trình duyệt của ứng dụng thay vì trình duyệt ngoài.',

    secShield: en ? 'Ad & Tracker Shield' : 'Khiên chặn quảng cáo & Theo dõi',
    adblockLabel: en ? 'Enable Ad & Tracker Blocking' : 'Bật khiên chặn quảng cáo & theo dõi',
    adblockDesc: en
      ? 'Master protection blocking ad networks, telemetry beacons, and tracking pixels.'
      : 'Lá chắn tổng thể ngăn chặn mạng quảng cáo, mã theo dõi và bọ thu thập dữ liệu.',
    easyListLabel: en ? 'Ad Network Filter Pack' : 'Bộ lọc mạng quảng cáo phổ biến',
    easyListDesc: en
      ? 'Blocks display ads, pop-unders, and third-party ad servers globally and in Vietnam.'
      : 'Chặn biểu ngữ quảng cáo, trang bật ẩn và các máy chủ quảng cáo trong nước lẫn quốc tế.',
    easyPrivacyLabel: en ? 'Anti-Tracking Filter Pack' : 'Bộ lọc chống theo dõi người dùng',
    easyPrivacyDesc: en
      ? 'Blocks behavioral analytics, session replay, and cross-site tracking scripts.'
      : 'Chặn công cụ đo lường hành vi, ghi lại phiên thao tác và trình theo dõi chéo trang.',
    cosmeticLabel: en ? 'Hide Empty Ad Containers' : 'Ẩn vùng trống chứa quảng cáo',
    cosmeticDesc: en
      ? 'Injects defensive style rules to collapse leftover ad frames and sponsored widgets.'
      : 'Tự động ẩn các khung quảng cáo và hộp nội dung tài trợ khỏi giao diện trang web.',
    popupLabel: en ? 'Block Pop-up Windows' : 'Chặn cửa sổ bật lên',
    popupDesc: en
      ? 'Prevents websites from opening unsolicited pop-up or background redirect windows.'
      : 'Ngăn trang web tự ý bật cửa sổ mới hoặc chuyển hướng quảng cáo ngoài ý muốn.',

    secRules: en ? 'Custom Rules & Trusted Sites' : 'Quy tắc lọc & Trang ngoại lệ',
    secSubscriptions: en ? 'Filter List Subscriptions' : 'Danh sách chặn từ liên kết',
    subsDesc: en
      ? 'Paste any EasyList, uBlock Origin, ABPVN, or Hosts filter URL to download and apply automatically.'
      : 'Dán liên kết danh sách lọc (EasyList, uBlock, ABPVN hoặc tệp Hosts) để tự động tải về và kích hoạt chặn.',
    subsPlaceholder: 'https://easylist.to/easylist/easylist.txt',
    subsAddBtn: en ? 'Download & Add' : 'Tải & Thêm',
    subsDownloading: en ? 'Downloading...' : 'Đang tải...',
    subsUpdateAll: en ? 'Update All' : 'Cập nhật tất cả',
    subsQuickAdd: en ? 'Popular lists:' : 'Gợi ý phổ biến:',
    subsEmpty: en
      ? 'No external filter lists subscribed yet.'
      : 'Chưa đăng ký liên kết danh sách chặn nào.',
    subsInvalidUrl: en
      ? 'Enter a valid http:// or https:// filter list link.'
      : 'Vui lòng nhập liên kết http:// hoặc https:// hợp lệ.',
    subsRuleCount: (n: number) =>
      en ? `${n.toLocaleString('en-US')} rules` : `${n.toLocaleString('vi-VN')} quy tắc`,
    subsUpdated: (ts: number) => {
      const d = new Date(ts);
      const hm = d.toLocaleTimeString(en ? 'en-US' : 'vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const dm = d.toLocaleDateString(en ? 'en-US' : 'vi-VN');
      return en ? `Updated ${dm} ${hm}` : `Cập nhật ${dm} ${hm}`;
    },
    subsAddedToast: (title: string, count: number) =>
      en
        ? `Subscribed "${title}" (${count.toLocaleString('en-US')} rules)`
        : `Đã tải "${title}" (${count.toLocaleString('vi-VN')} quy tắc)`,
    subsErrorToast: en ? 'Filter list download failed' : 'Tải danh sách chặn thất bại',
    subsRefreshAria: en ? 'Refresh filter list' : 'Cập nhật danh sách này',
    subsDeleteAria: en ? 'Remove filter list' : 'Xóa danh sách này',
    customRulesLabel: en ? 'Custom Filter Rules' : 'Quy tắc lọc tùy chỉnh',
    customRulesDesc: en
      ? 'One rule per line using standard filter syntax such as ||ads.example.com^, @@||trusted.com^, or ##.ad-banner.'
      : 'Mỗi dòng một quy tắc theo cú pháp lọc phổ thông như ||ads.example.com^, @@||trusted.com^ hoặc ##.ad-banner.',
    applyRulesBtn: en ? 'Apply Rules' : 'Áp dụng quy tắc',
    customRulesAppliedToast: en
      ? 'Custom filter rules applied'
      : 'Đã áp dụng quy tắc lọc tùy chỉnh',
    allowlistLabel: en ? 'Trusted Sites (Shield Paused)' : 'Trang ngoại lệ',
    allowlistDesc: en
      ? 'Websites listed here are excluded from ad, tracker, and cosmetic filtering.'
      : 'Các tên miền dưới đây sẽ không áp dụng bộ lọc chặn quảng cáo.',
    domainPlaceholder: 'example.com',
    addDomainBtn: en ? 'Add' : 'Thêm',
    noAllowlist: en ? 'No trusted domains added yet.' : 'Chưa có tên miền ngoại lệ nào.',

    secSession: en ? 'Session & Advanced' : 'Phiên duyệt & Nâng cao',
    incognitoLabel: en ? 'Private Ephemeral Session' : 'Chế độ duyệt riêng tư',
    incognitoDesc: en
      ? 'Start embedded web views without persistent cookies or cached history.'
      : 'Không lưu cookie hay lịch sử phiên giữa các lần khởi chạy.',
    userAgentLabel: en ? 'Browser Identity Header' : 'Định danh trình duyệt',
    userAgentDesc: en
      ? 'Choose how the built-in browser identifies itself to websites.'
      : 'Chọn chuỗi nhận diện gửi tới trang web khi tải trang.',
    resetAllBtn: en ? 'Restore Defaults' : 'Khôi phục mặc định',
  };
});

const searchEngineOptions = computed<DropdownOption[]>(() => [
  { value: 'duckduckgo', label: 'DuckDuckGo' },
  { value: 'google', label: 'Google' },
  { value: 'brave', label: 'Brave Search' },
  { value: 'bing', label: 'Bing' },
  { value: 'startpage', label: 'Startpage' },
]);

const userAgentOptions = computed<DropdownOption[]>(() => {
  const en = i18n.lang === 'en';
  return [
    { value: 'system', label: en ? 'System Default' : 'Mặc định hệ thống' },
    { value: 'chrome_desktop', label: en ? 'Chrome (Desktop)' : 'Chrome trên máy tính' },
    { value: 'firefox_desktop', label: en ? 'Firefox (Desktop)' : 'Firefox trên máy tính' },
    { value: 'safari_mobile', label: en ? 'Safari (Mobile)' : 'Safari trên di động' },
  ];
});

function commit(patch: Partial<BrowserPluginSettings>): void {
  const merged = normalizeBrowserSettings({
    ...local.value,
    ...patch,
  } as unknown as Record<string, unknown>);
  local.value = merged;
  browserState.settings = merged;
  if (
    'adblockEnabled' in patch ||
    'easyListEnabled' in patch ||
    'easyPrivacyEnabled' in patch ||
    'cosmeticFilteringEnabled' in patch ||
    'blockPopups' in patch ||
    'allowlistedDomains' in patch ||
    'customRules' in patch ||
    'filterLists' in patch
  ) {
    browserState.shieldVersion += 1;
  }
  if (tabs.openTabs.some((t) => t.path === BROWSER_TAB_PATH)) {
    void configureEmbeddedBrowser(toBrowserEngineConfig(merged)).catch(() => {});
  } else {
    browserState.engineConfigured = false;
  }
  emit('save', merged as unknown as Record<string, unknown>);
}

function saveHomepage(): void {
  const raw = homepageInput.value.trim();
  if (!raw) {
    homepageInput.value = DEFAULT_BROWSER_URL;
    homepageError.value = '';
    commit({ homepage: DEFAULT_BROWSER_URL });
    return;
  }
  const parsed = normalizeBrowserInput(raw, {
    homepage: DEFAULT_BROWSER_URL,
    searchEngine: local.value.searchEngine,
  });
  if (!parsed.ok || !parsed.url || /\s/.test(raw)) {
    homepageError.value = copy.value.homepageInvalid;
    return;
  }
  homepageError.value = '';
  homepageInput.value = parsed.url;
  commit({ homepage: parsed.url });
}

function resetHomepage(): void {
  homepageInput.value = DEFAULT_BROWSER_URL;
  homepageError.value = '';
  commit({ homepage: DEFAULT_BROWSER_URL });
}

function applyCustomRules(showToast = false): void {
  if (customRulesDraft.value === local.value.customRules && !showToast) return;
  commit({ customRules: customRulesDraft.value });
  if (showToast) {
    overlay.pushToast({
      level: 'success',
      title: copy.value.customRulesAppliedToast,
      durationMs: 2000,
      recordInCenter: false,
    });
  }
}

function addAllowlistedDomain(): void {
  const raw = newDomainInput.value.trim().toLowerCase();
  if (!raw) return;
  let host = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      host = new URL(raw).hostname.toLowerCase();
    } catch {
      return;
    }
  } else {
    host = raw.replace(/^www\./, '').replace(/\/.*$/, '').replace(/^\.+|\.+$/g, '');
  }
  if (!host.includes('.') || /\s/.test(host)) return;
  if (!local.value.allowlistedDomains.includes(host)) {
    commit({ allowlistedDomains: [...local.value.allowlistedDomains, host] });
  }
  newDomainInput.value = '';
}

function removeAllowlistedDomain(domain: string): void {
  commit({
    allowlistedDomains: local.value.allowlistedDomains.filter((d) => d !== domain),
  });
}

function isUrlSubscribed(url: string): boolean {
  const norm = url.trim().toLowerCase();
  return local.value.filterLists.some((f) => f.url.trim().toLowerCase() === norm);
}

function isDownloadingUrl(url: string): boolean {
  return downloadingUrls.value.has(url.trim());
}

async function downloadAndUpsertFilterList(rawUrl: string): Promise<void> {
  const trimmed = rawUrl.trim();
  filterUrlError.value = '';
  if (!/^https?:\/\/\S+/i.test(trimmed)) {
    filterUrlError.value = copy.value.subsInvalidUrl;
    return;
  }

  const nextSet = new Set(downloadingUrls.value);
  nextSet.add(trimmed);
  downloadingUrls.value = nextSet;

  try {
    const res = await fetchBrowserFilterList(trimmed);
    const existingIdx = local.value.filterLists.findIndex(
      (f) => f.url === res.url || f.url === trimmed
    );
    const entry: BrowserFilterSubscription = {
      url: res.url,
      name: res.title,
      enabled: existingIdx >= 0 ? local.value.filterLists[existingIdx].enabled : true,
      ruleCount: res.ruleCount,
      lastUpdatedAt: res.updatedAt,
      lastError: null,
    };

    const nextLists = [...local.value.filterLists];
    if (existingIdx >= 0) {
      nextLists[existingIdx] = entry;
    } else {
      nextLists.unshift(entry);
    }

    commit({ filterLists: nextLists });
    if (newFilterUrlInput.value.trim() === trimmed) {
      newFilterUrlInput.value = '';
    }
    overlay.pushToast({
      level: 'success',
      title: copy.value.subsAddedToast(res.title, res.ruleCount),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const existingIdx = local.value.filterLists.findIndex((f) => f.url === trimmed);
    if (existingIdx >= 0) {
      const nextLists = [...local.value.filterLists];
      nextLists[existingIdx] = { ...nextLists[existingIdx], lastError: msg };
      commit({ filterLists: nextLists });
    } else {
      filterUrlError.value = msg;
    }
    overlay.pushToast({
      level: 'error',
      title: copy.value.subsErrorToast,
      message: msg,
    });
  } finally {
    const doneSet = new Set(downloadingUrls.value);
    doneSet.delete(trimmed);
    downloadingUrls.value = doneSet;
  }
}

async function handleAddFilterListSubmit(): Promise<void> {
  await downloadAndUpsertFilterList(newFilterUrlInput.value);
}

function toggleFilterListEnabled(url: string, enabled: boolean): void {
  const nextLists = local.value.filterLists.map((f) =>
    f.url === url ? { ...f, enabled } : f
  );
  commit({ filterLists: nextLists });
}

async function removeFilterList(url: string): Promise<void> {
  const nextLists = local.value.filterLists.filter((f) => f.url !== url);
  commit({ filterLists: nextLists });
  await deleteBrowserFilterList(url);
}

async function updateAllFilterLists(): Promise<void> {
  if (isUpdatingAll.value || local.value.filterLists.length === 0) return;
  isUpdatingAll.value = true;
  try {
    const urls = local.value.filterLists.map((f) => f.url);
    for (const url of urls) {
      await downloadAndUpsertFilterList(url);
    }
  } finally {
    isUpdatingAll.value = false;
  }
}

function restoreAllDefaults(): void {
  const def = getDefaultBrowserSettings();
  homepageInput.value = def.homepage;
  homepageError.value = '';
  customRulesDraft.value = def.customRules;
  commit(def);
}
</script>

<template>
  <div class="space-y-7 pb-6">
    <!-- Section 1: Startup & Search -->
    <section class="space-y-3.5">
      <div class="flex items-center justify-between gap-2">
        <h4 class="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
          <Globe :size="12.5" />
          <span>{{ copy.secStartup }}</span>
        </h4>
        <button
          type="button"
          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[11.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
          @click="restoreAllDefaults"
        >
          <RotateCcw :size="11.5" />
          <span>{{ copy.resetAllBtn }}</span>
        </button>
      </div>

      <!-- Homepage -->
      <div class="space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
              {{ copy.homepageLabel }}
            </div>
            <div class="text-[12px] text-[var(--vs-text-muted)]">
              {{ copy.homepageDesc }}
            </div>
          </div>

          <div class="flex items-center gap-1.5">
            <input
              v-model="homepageInput"
              type="text"
              spellcheck="false"
              class="w-[220px] px-2.5 py-1.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] font-mono text-[var(--vs-text-primary)] focus:outline-none focus:border-[var(--vs-accent)]"
              @change="saveHomepage"
              @keyup.enter="saveHomepage"
            />
            <button
              type="button"
              class="px-2.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
              @click="resetHomepage"
            >
              {{ copy.homepageReset }}
            </button>
          </div>
        </div>
        <p v-if="homepageError" class="text-[11.5px] text-[var(--vs-danger)]">
          {{ homepageError }}
        </p>
      </div>

      <!-- Search Engine -->
      <div class="flex flex-wrap items-center justify-between gap-4 py-1">
        <div>
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ copy.searchEngineLabel }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)]">
            {{ copy.searchEngineDesc }}
          </div>
        </div>
        <DropdownSelect
          :model-value="local.searchEngine"
          :options="searchEngineOptions"
          :aria-label="copy.searchEngineLabel"
          @update:model-value="(val) => commit({ searchEngine: val as SearchEngineId })"
        />
      </div>

      <!-- Open Markdown Links in Built-in Browser -->
      <div class="flex items-center justify-between gap-4 py-1">
        <div>
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ copy.externalLinksLabel }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)]">
            {{ copy.externalLinksDesc }}
          </div>
        </div>
        <ToggleSwitch
          :checked="local.openExternalLinks"
          :aria-label="copy.externalLinksLabel"
          @change="(val) => commit({ openExternalLinks: val })"
        />
      </div>
    </section>

    <!-- Section 2: Ad & Tracker Shield -->
    <section class="space-y-3.5 pt-2 border-t border-[var(--vs-border)]">
      <h4 class="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        <ShieldCheck :size="12.5" />
        <span>{{ copy.secShield }}</span>
      </h4>

      <div class="flex items-center justify-between gap-4">
        <div>
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ copy.adblockLabel }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)]">
            {{ copy.adblockDesc }}
          </div>
        </div>
        <ToggleSwitch
          :checked="local.adblockEnabled"
          :aria-label="copy.adblockLabel"
          @change="(val) => commit({ adblockEnabled: val })"
        />
      </div>

      <div
        class="pl-3.5 ml-1 border-l-2 border-[var(--vs-border)] space-y-3 transition-opacity"
        :class="!local.adblockEnabled ? 'opacity-50 pointer-events-none' : ''"
      >
        <div class="flex items-center justify-between gap-4">
          <div>
            <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)]">
              {{ copy.easyListLabel }}
            </div>
            <div class="text-[11.5px] text-[var(--vs-text-muted)]">
              {{ copy.easyListDesc }}
            </div>
          </div>
          <ToggleSwitch
            :checked="local.easyListEnabled"
            :aria-label="copy.easyListLabel"
            @change="(val) => commit({ easyListEnabled: val })"
          />
        </div>

        <div class="flex items-center justify-between gap-4">
          <div>
            <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)]">
              {{ copy.easyPrivacyLabel }}
            </div>
            <div class="text-[11.5px] text-[var(--vs-text-muted)]">
              {{ copy.easyPrivacyDesc }}
            </div>
          </div>
          <ToggleSwitch
            :checked="local.easyPrivacyEnabled"
            :aria-label="copy.easyPrivacyLabel"
            @change="(val) => commit({ easyPrivacyEnabled: val })"
          />
        </div>

        <div class="flex items-center justify-between gap-4">
          <div>
            <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)]">
              {{ copy.cosmeticLabel }}
            </div>
            <div class="text-[11.5px] text-[var(--vs-text-muted)]">
              {{ copy.cosmeticDesc }}
            </div>
          </div>
          <ToggleSwitch
            :checked="local.cosmeticFilteringEnabled"
            :aria-label="copy.cosmeticLabel"
            @change="(val) => commit({ cosmeticFilteringEnabled: val })"
          />
        </div>
      </div>

      <div class="flex items-center justify-between gap-4 pt-1">
        <div>
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ copy.popupLabel }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)]">
            {{ copy.popupDesc }}
          </div>
        </div>
        <ToggleSwitch
          :checked="local.blockPopups"
          :aria-label="copy.popupLabel"
          @change="(val) => commit({ blockPopups: val })"
        />
      </div>
    </section>

    <!-- Section 3: Filter List Subscriptions (Download from URL) -->
    <section class="space-y-3.5 pt-2 border-t border-[var(--vs-border)]">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 class="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
            <Link2 :size="12.5" />
            <span>{{ copy.secSubscriptions }}</span>
          </h4>
          <p class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
            {{ copy.subsDesc }}
          </p>
        </div>

        <button
          v-if="local.filterLists.length > 0"
          type="button"
          :disabled="isUpdatingAll"
          class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--vs-radius-sm)] text-[11.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-50 cursor-pointer shrink-0"
          @click="updateAllFilterLists"
        >
          <RefreshCw :size="12" :class="isUpdatingAll ? 'animate-spin' : ''" />
          <span>{{ copy.subsUpdateAll }}</span>
        </button>
      </div>

      <!-- URL Paste Input + Download Button -->
      <div class="space-y-2">
        <form class="flex flex-wrap items-center gap-2" @submit.prevent="handleAddFilterListSubmit">
          <input
            v-model="newFilterUrlInput"
            type="url"
            spellcheck="false"
            :placeholder="copy.subsPlaceholder"
            class="flex-1 min-w-[240px] px-3 py-1.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] font-mono text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)]"
            @input="filterUrlError = ''"
          />
          <button
            type="submit"
            :disabled="isDownloadingUrl(newFilterUrlInput) || !newFilterUrlInput.trim()"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] disabled:opacity-50 cursor-pointer shrink-0"
          >
            <Download :size="13" />
            <span>
              {{ isDownloadingUrl(newFilterUrlInput) ? copy.subsDownloading : copy.subsAddBtn }}
            </span>
          </button>
        </form>

        <p v-if="filterUrlError" class="text-[11.5px] text-[var(--vs-danger)]">
          {{ filterUrlError }}
        </p>

        <!-- One-Click Popular Filter Lists -->
        <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span class="text-[11.5px] text-[var(--vs-text-muted)] mr-0.5">
            {{ copy.subsQuickAdd }}
          </span>
          <button
            v-for="preset in RECOMMENDED_FILTER_LISTS"
            :key="preset.url"
            type="button"
            :disabled="isDownloadingUrl(preset.url)"
            class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border transition-colors cursor-pointer disabled:opacity-50"
            :class="
              isUrlSubscribed(preset.url)
                ? 'border-[var(--vs-accent)]/40 bg-[var(--vs-accent-subtle)] text-[var(--vs-accent)]'
                : 'border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-[var(--vs-text-secondary)] hover:border-[var(--vs-border-strong)] hover:text-[var(--vs-text-primary)]'
            "
            :title="preset.url"
            @click="downloadAndUpsertFilterList(preset.url)"
          >
            <RefreshCw v-if="isDownloadingUrl(preset.url)" :size="11" class="animate-spin" />
            <Check v-else-if="isUrlSubscribed(preset.url)" :size="11" />
            <Plus v-else :size="11" />
            <span>{{ i18n.lang === 'en' ? preset.labelEn : preset.labelVi }}</span>
          </button>
        </div>
      </div>

      <!-- Subscribed Lists Stack -->
      <p v-if="local.filterLists.length === 0" class="text-[12px] text-[var(--vs-text-muted)]">
        {{ copy.subsEmpty }}
      </p>

      <div v-else class="space-y-2">
        <div
          v-for="item in local.filterLists"
          :key="item.url"
          class="p-3 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex items-start justify-between gap-3"
        >
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[12.5px] font-semibold text-[var(--vs-text-primary)] truncate">
                {{ item.name }}
              </span>
              <span class="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-[var(--vs-bg-elevated)] text-[var(--vs-text-secondary)]">
                {{ copy.subsRuleCount(item.ruleCount) }}
              </span>
            </div>
            <div class="text-[11px] font-mono text-[var(--vs-text-muted)] truncate mt-0.5" :title="item.url">
              {{ item.url }}
            </div>
            <div v-if="item.lastError" class="text-[11px] text-[var(--vs-danger)] mt-0.5">
              {{ item.lastError }}
            </div>
            <div v-else-if="item.lastUpdatedAt" class="text-[11px] text-[var(--vs-text-muted)] mt-0.5">
              {{ copy.subsUpdated(item.lastUpdatedAt) }}
            </div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              :disabled="isDownloadingUrl(item.url)"
              :title="copy.subsRefreshAria"
              :aria-label="copy.subsRefreshAria"
              class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] disabled:opacity-40 cursor-pointer"
              @click="downloadAndUpsertFilterList(item.url)"
            >
              <RefreshCw :size="13" :class="isDownloadingUrl(item.url) ? 'animate-spin' : ''" />
            </button>
            <ToggleSwitch
              :checked="item.enabled"
              :aria-label="item.name"
              @change="(val) => toggleFilterListEnabled(item.url, val)"
            />
            <button
              type="button"
              :title="copy.subsDeleteAria"
              :aria-label="copy.subsDeleteAria"
              class="w-7 h-7 rounded-[var(--vs-radius-sm)] flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-danger-subtle)] hover:text-[var(--vs-danger)] cursor-pointer"
              @click="removeFilterList(item.url)"
            >
              <Trash2 :size="13" />
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- Section 4: Custom Filter Rules & Trusted Allowlist -->
    <section class="space-y-4 pt-2 border-t border-[var(--vs-border)]">
      <h4 class="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        <Shield :size="12.5" />
        <span>{{ copy.secRules }}</span>
      </h4>

      <!-- Custom Filter Rules -->
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div>
            <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
              {{ copy.customRulesLabel }}
            </div>
            <div class="text-[11.5px] text-[var(--vs-text-muted)] mt-0.5">
              {{ copy.customRulesDesc }}
            </div>
          </div>
          <button
            type="button"
            class="shrink-0 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] cursor-pointer"
            @click="applyCustomRules(true)"
          >
            {{ copy.applyRulesBtn }}
          </button>
        </div>

        <textarea
          v-model="customRulesDraft"
          rows="4"
          spellcheck="false"
          placeholder="||ads.example.com^&#10;@@||trusted-site.org^&#10;##.banner-ad"
          class="w-full px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12px] font-mono text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)] select-text"
          @blur="applyCustomRules(false)"
        />
      </div>

      <!-- Allowlisted Domains -->
      <div class="space-y-2.5">
        <div>
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ copy.allowlistLabel }}
          </div>
          <div class="text-[11.5px] text-[var(--vs-text-muted)]">
            {{ copy.allowlistDesc }}
          </div>
        </div>

        <form class="flex items-center gap-2" @submit.prevent="addAllowlistedDomain">
          <input
            v-model="newDomainInput"
            type="text"
            spellcheck="false"
            :placeholder="copy.domainPlaceholder"
            class="flex-1 max-w-[260px] px-2.5 py-1.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] font-mono text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)]"
          />
          <button
            type="submit"
            class="inline-flex items-center gap-1 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer"
          >
            <Plus :size="13" />
            <span>{{ copy.addDomainBtn }}</span>
          </button>
        </form>

        <p v-if="local.allowlistedDomains.length === 0" class="text-[12px] text-[var(--vs-text-muted)]">
          {{ copy.noAllowlist }}
        </p>

        <div v-else class="flex flex-wrap gap-1.5">
          <span
            v-for="dom in local.allowlistedDomains"
            :key="dom"
            class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-mono border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] text-[var(--vs-text-primary)]"
          >
            <span>{{ dom }}</span>
            <button
              type="button"
              :aria-label="dom"
              class="text-[var(--vs-text-muted)] hover:text-[var(--vs-danger)] cursor-pointer"
              @click="removeAllowlistedDomain(dom)"
            >
              <X :size="12" />
            </button>
          </span>
        </div>
      </div>
    </section>

    <!-- Section 4: Session & Advanced -->
    <section class="space-y-3.5 pt-2 border-t border-[var(--vs-border)]">
      <h4 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ copy.secSession }}
      </h4>

      <div class="flex items-center justify-between gap-4">
        <div>
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ copy.incognitoLabel }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)]">
            {{ copy.incognitoDesc }}
          </div>
        </div>
        <ToggleSwitch
          :checked="local.incognito"
          :aria-label="copy.incognitoLabel"
          @change="(val) => commit({ incognito: val })"
        />
      </div>

      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
            {{ copy.userAgentLabel }}
          </div>
          <div class="text-[12px] text-[var(--vs-text-muted)]">
            {{ copy.userAgentDesc }}
          </div>
        </div>
        <DropdownSelect
          :model-value="local.userAgentPreset"
          :options="userAgentOptions"
          placement="up"
          :aria-label="copy.userAgentLabel"
          @update:model-value="(val) => commit({ userAgentPreset: val as UserAgentPreset })"
        />
      </div>
    </section>
  </div>
</template>
