<script setup lang="ts">
import { computed } from 'vue';
import {
  Cpu,
  ExternalLink,
  KeyRound,
  Layers,
  Plug,
  Shield,
} from 'lucide-vue-next';
import { isTauriRuntime, usePlatformCapabilities } from '../../platform/capabilities';
import { openExternalUrl } from '../../platform/windowControls';
import { useI18nStore } from '../../stores/i18n.store';

const i18n = useI18nStore();
const capabilities = usePlatformCapabilities();
const isNative = isTauriRuntime();
const appVersion = '0.1.0';

const platformLabel = computed(() => {
  const map: Record<string, string> = {
    linux: 'Linux',
    macos: 'macOS',
    windows: 'Windows',
    android: 'Android',
    ios: 'iOS',
    web: 'Web',
  };
  return map[capabilities.value.platform] ?? capabilities.value.platform;
});
</script>

<template>
  <div class="space-y-6 pb-6">
    <!-- Hero Card -->
    <div
      class="p-5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex items-center gap-4"
    >
      <div
        class="w-12 h-12 rounded-[var(--vs-radius-md)] flex items-center justify-center bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))] border border-[var(--vs-border)] shrink-0"
      >
        <Layers :size="24" />
      </div>
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <h3 class="text-[17px] font-semibold tracking-tight text-[var(--vs-text-primary)]">
            Open Vault
          </h3>
          <span
            class="text-[11px] font-mono px-2 py-0.5 rounded bg-[var(--vs-bg-elevated)] border border-[var(--vs-border)] text-[var(--vs-text-secondary)]"
          >
            v{{ appVersion }}
          </span>
        </div>
        <p class="text-[12.5px] text-[var(--vs-text-secondary)] mt-1 leading-relaxed">
          {{ i18n.t('about.tagline') }}
        </p>
      </div>
    </div>

    <!-- Core Architecture Highlights -->
    <section class="space-y-3">
      <h4 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('about.archTitle') }}
      </h4>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div
          class="p-3.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex items-start gap-3"
        >
          <Cpu :size="16" class="text-[var(--vs-accent-text,var(--vs-accent))] shrink-0 mt-0.5" />
          <div class="min-w-0">
            <div class="text-[12.5px] font-semibold text-[var(--vs-text-primary)]">
              {{ i18n.t('about.archKernelTitle') }}
            </div>
            <p class="text-[11.5px] text-[var(--vs-text-muted)] mt-1 leading-relaxed">
              {{ i18n.t('about.archKernelDesc') }}
            </p>
          </div>
        </div>

        <div
          class="p-3.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex items-start gap-3"
        >
          <Shield :size="16" class="text-[var(--vs-accent-text,var(--vs-accent))] shrink-0 mt-0.5" />
          <div class="min-w-0">
            <div class="text-[12.5px] font-semibold text-[var(--vs-text-primary)]">
              {{ i18n.t('about.archSandboxTitle') }}
            </div>
            <p class="text-[11.5px] text-[var(--vs-text-muted)] mt-1 leading-relaxed">
              {{ i18n.t('about.archSandboxDesc') }}
            </p>
          </div>
        </div>

        <div
          class="p-3.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex items-start gap-3"
        >
          <KeyRound :size="16" class="text-[var(--vs-accent-text,var(--vs-accent))] shrink-0 mt-0.5" />
          <div class="min-w-0">
            <div class="text-[12.5px] font-semibold text-[var(--vs-text-primary)]">
              {{ i18n.t('about.archKeystoreTitle') }}
            </div>
            <p class="text-[11.5px] text-[var(--vs-text-muted)] mt-1 leading-relaxed">
              {{ i18n.t('about.archKeystoreDesc') }}
            </p>
          </div>
        </div>

        <div
          class="p-3.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex items-start gap-3"
        >
          <Plug :size="16" class="text-[var(--vs-accent-text,var(--vs-accent))] shrink-0 mt-0.5" />
          <div class="min-w-0">
            <div class="text-[12.5px] font-semibold text-[var(--vs-text-primary)]">
              {{ i18n.t('about.archProvidersTitle') }}
            </div>
            <p class="text-[11.5px] text-[var(--vs-text-muted)] mt-1 leading-relaxed">
              {{ i18n.t('about.archProvidersDesc') }}
            </p>
          </div>
        </div>
      </div>
    </section>

    <!-- Runtime Info -->
    <section class="space-y-2.5 pt-2 border-t border-[var(--vs-border)]">
      <h4 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('about.runtimeTitle') }}
      </h4>

      <div
        class="rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] divide-y divide-[var(--vs-border)] text-[12.5px]"
      >
        <div class="px-3.5 py-2 flex items-center justify-between gap-4">
          <span class="text-[var(--vs-text-muted)] shrink-0">{{ i18n.t('about.versionLabel') }}</span>
          <span class="font-mono text-[var(--vs-text-primary)] truncate">{{ appVersion }}</span>
        </div>
        <div class="px-3.5 py-2 flex items-center justify-between gap-4">
          <span class="text-[var(--vs-text-muted)] shrink-0">{{ i18n.t('about.runtimeMode') }}</span>
          <span class="text-[var(--vs-text-primary)] truncate">
            {{ isNative ? i18n.t('about.runtimeTauri') : i18n.t('about.runtimeWeb') }}
          </span>
        </div>
        <div class="px-3.5 py-2 flex items-center justify-between gap-4">
          <span class="text-[var(--vs-text-muted)] shrink-0">{{ i18n.t('about.platform') }}</span>
          <span class="font-mono text-[var(--vs-text-primary)] truncate">
            {{ platformLabel }}
          </span>
        </div>
      </div>
    </section>

    <!-- External Links -->
    <section class="space-y-2.5 pt-2 border-t border-[var(--vs-border)]">
      <h4 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('about.linksTitle') }}
      </h4>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-surface)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer"
          @click="openExternalUrl('https://github.com/open-vault/open-vault')"
        >
          <span>{{ i18n.t('about.openRepo') }}</span>
          <ExternalLink :size="12" class="opacity-70" />
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-surface)] text-[var(--vs-text-primary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer"
          @click="openExternalUrl('https://github.com/open-vault/open-vault#plugins')"
        >
          <span>{{ i18n.t('about.openDocs') }}</span>
          <ExternalLink :size="12" class="opacity-70" />
        </button>
      </div>
    </section>
  </div>
</template>
