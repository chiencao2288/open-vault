<script setup lang="ts">
import { computed } from 'vue';
import { Shield } from 'lucide-vue-next';
import type { InstalledPluginRecord } from '../../types';
import { getPermissionMetaLocalized } from '../../lib/i18n/permissions';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import { usePluginsStore } from '../../stores/plugins.store';
import { useVaultStore } from '../../stores/vault.store';
import DropdownSelect from '../ui/DropdownSelect.vue';
import ToggleSwitch from '../ui/ToggleSwitch.vue';
import SandboxedPluginFrame from '../viewers/SandboxedPluginFrame.vue';

const props = defineProps<{
  plugin: InstalledPluginRecord;
}>();

const i18n = useI18nStore();
const overlay = useOverlayStore();
const pluginsStore = usePluginsStore();
const vault = useVaultStore();

const settingsTab = computed(() => pluginsStore.getSettingsTab(props.plugin.manifest.id));
const hasStoragePerm = computed(() =>
  props.plugin.grantedPermissions.includes('settings:storage')
);

const permMeta = computed(() => getPermissionMetaLocalized(i18n.lang));

const permissionRows = computed(() => {
  const required = props.plugin.manifest.permissions.required;
  const optional = props.plugin.manifest.permissions.optional ?? [];
  const all = Array.from(new Set([...required, ...optional]));
  return all.map((perm) => ({
    perm,
    label: permMeta.value[perm]?.label || perm,
    description:
      props.plugin.manifest.permissions.reasons?.[perm] || permMeta.value[perm]?.description || '',
    required: required.includes(perm),
    granted: props.plugin.grantedPermissions.includes(perm),
  }));
});

function updateField(key: string, value: string | number | boolean): void {
  const next = { ...props.plugin.data, [key]: value };
  void vault.savePluginData(props.plugin.manifest.id, next);
}

function handleSaveData(next: Record<string, unknown>): void {
  void vault.savePluginData(props.plugin.manifest.id, next);
}

function handleNotify(level: string, title: string, message?: string): void {
  const lvl =
    level === 'success' || level === 'warning' || level === 'error' ? level : 'info';
  overlay.pushToast({ source: props.plugin.manifest.name, level: lvl, title, message });
}
</script>

<template>
  <div class="space-y-6 pb-6">
    <!-- Plugin Header -->
    <div class="flex items-start justify-between gap-4 pb-4 border-b border-[var(--vs-border)]">
      <div>
        <div class="flex items-center gap-2">
          <h3 class="text-[15px] font-semibold text-[var(--vs-text-primary)]">
            {{ plugin.manifest.name }}
          </h3>
          <span class="text-[11.5px] font-mono text-[var(--vs-text-muted)]">
            v{{ plugin.manifest.version }}
          </span>
        </div>
        <p class="text-[12.5px] text-[var(--vs-text-secondary)] mt-1">
          {{ plugin.manifest.description }}
        </p>
      </div>

      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer shrink-0"
        @click="vault.configurePluginPermissions(plugin.manifest.id)"
      >
        <Shield :size="13" />
        <span>{{ i18n.t('plugins.permissionsBtn') }}</span>
      </button>
    </div>

    <!-- Section 1: Requested & Granted Permissions -->
    <section class="space-y-3">
      <h4 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('plugins.permissionsBtn') }}
      </h4>

      <p
        v-if="permissionRows.length === 0"
        class="text-[12.5px] text-[var(--vs-text-muted)]"
      >
        {{ i18n.t('plugins.noPerms') }}
      </p>

      <div v-else class="space-y-2">
        <div
          v-for="row in permissionRows"
          :key="row.perm"
          class="flex items-center justify-between gap-3 px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)]"
        >
          <div class="min-w-0">
            <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)]">
              {{ row.label }}
            </div>
            <div v-if="row.description" class="text-[11.5px] text-[var(--vs-text-muted)] truncate">
              {{ row.description }}
            </div>
          </div>
          <span
            class="text-[11px] px-2 py-0.5 rounded font-medium shrink-0"
            :class="
              row.granted
                ? 'bg-emerald-500/15 text-emerald-500'
                : 'bg-[var(--vs-bg-elevated)] text-[var(--vs-text-muted)]'
            "
          >
            {{ row.granted ? i18n.t('plugins.statusActive') : i18n.t('plugins.statusIdle') }}
          </span>
        </div>
      </div>
    </section>

    <!-- Section 2: Plugin Settings -->
    <section class="space-y-3.5 pt-2 border-t border-[var(--vs-border)]">
      <h4 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('pluginTab.settingsSection') }}
      </h4>

      <div
        v-if="!hasStoragePerm"
        class="flex items-center justify-between gap-3 p-3.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)]"
      >
        <span class="text-[12.5px] text-[var(--vs-text-muted)]">
          {{ i18n.t('pluginTab.noStoragePerm') }}
        </span>
        <button
          type="button"
          class="px-3 py-1 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] cursor-pointer"
          @click="vault.quickGrantPluginPermission(plugin.manifest.id, 'settings:storage')"
        >
          {{ i18n.t('pluginTab.grantPerm') }}
        </button>
      </div>

      <template v-else>
        <!-- Declarative Plugin Fields -->
        <div
          v-if="settingsTab?.fields && settingsTab.fields.length > 0"
          class="space-y-3"
        >
          <div
            v-for="field in settingsTab.fields"
            :key="field.key"
            class="flex items-center justify-between gap-4 py-1.5"
          >
            <div>
              <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
                {{ field.label }}
              </div>
              <div v-if="field.description" class="text-[12px] text-[var(--vs-text-muted)]">
                {{ field.description }}
              </div>
            </div>

            <ToggleSwitch
              v-if="field.type === 'boolean'"
              :checked="Boolean(plugin.data[field.key] ?? field.defaultValue)"
              :aria-label="field.label"
              @change="(val) => updateField(field.key, val)"
            />

            <DropdownSelect
              v-else-if="field.type === 'select' && field.options"
              :model-value="String(plugin.data[field.key] ?? field.defaultValue)"
              :options="field.options"
              :aria-label="field.label"
              @update:model-value="(val) => updateField(field.key, val)"
            />

            <input
              v-else
              :type="field.type === 'number' ? 'number' : 'text'"
              :value="String(plugin.data[field.key] ?? field.defaultValue ?? '')"
              class="w-[180px] px-2.5 py-1.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] text-[var(--vs-text-primary)] focus:outline-none focus:border-[var(--vs-accent)]"
              @change="
                (e) =>
                  updateField(
                    field.key,
                    field.type === 'number'
                      ? Number((e.target as HTMLInputElement).value)
                      : (e.target as HTMLInputElement).value
                  )
              "
            />
          </div>
        </div>

        <!-- Sandboxed Custom HTML Settings View -->
        <div v-if="settingsTab?.view" class="pt-1">
          <SandboxedPluginFrame
            :key="`settings:${plugin.manifest.id}`"
            :plugin-id="plugin.manifest.id"
            :view-key="`settings:${plugin.manifest.id}`"
            kind="settings"
            :descriptor="settingsTab.view"
            :data="plugin.data"
            class-name="w-full min-h-[260px]"
            @save-data="handleSaveData"
            @notify="handleNotify"
          />
        </div>

        <p
          v-if="!settingsTab?.fields?.length && !settingsTab?.view"
          class="text-[12.5px] text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('pluginTab.noFields') }}
        </p>
      </template>
    </section>
  </div>
</template>
