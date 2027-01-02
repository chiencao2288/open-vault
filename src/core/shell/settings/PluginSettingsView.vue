<script setup lang="ts">
import { computed } from 'vue';
import { Plug, Shield } from 'lucide-vue-next';
import { getPermissionMetaLocalized } from '../../i18n/permissions';
import { eventBus } from '../../kernel/eventBus';
import { providerBroker } from '../../kernel/providerBroker';
import SandboxedPluginFrame from '../../sandbox/SandboxedPluginFrame.vue';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import { usePluginsStore } from '../../stores/plugins.store';
import { useVaultStore } from '../../stores/vault.store';
import type {
  BuiltinPluginState,
  InstalledPluginRecord,
  PluginSettingFieldDef,
  ProviderRequestDeclaration,
} from '../../types';
import DropdownSelect, { type DropdownOption } from '../ui/DropdownSelect.vue';
import ToggleSwitch from '../ui/ToggleSwitch.vue';

const props = defineProps<{
  externalPlugin?: InstalledPluginRecord | null;
  builtinPlugin?: BuiltinPluginState | null;
}>();

const i18n = useI18nStore();
const overlay = useOverlayStore();
const pluginsStore = usePluginsStore();
const vault = useVaultStore();

const pluginId = computed(
  () => props.externalPlugin?.manifest.id ?? props.builtinPlugin?.definition.id ?? ''
);

const pluginName = computed(() =>
  props.externalPlugin
    ? props.externalPlugin.manifest.name
    : props.builtinPlugin
      ? i18n.t(props.builtinPlugin.definition.nameKey)
      : ''
);

const pluginVersion = computed(
  () => props.externalPlugin?.manifest.version ?? props.builtinPlugin?.definition.version ?? ''
);

const pluginDescription = computed(() =>
  props.externalPlugin
    ? props.externalPlugin.manifest.description
    : props.builtinPlugin
      ? i18n.t(props.builtinPlugin.definition.descKey)
      : ''
);

const pluginData = computed<Record<string, unknown>>(
  () => props.externalPlugin?.data ?? props.builtinPlugin?.data ?? {}
);

const providerRequests = computed<ProviderRequestDeclaration[]>(
  () =>
    props.externalPlugin?.manifest.providers?.request ??
    props.builtinPlugin?.definition.providers?.request ??
    []
);

const externalSettingsTab = computed(() =>
  props.externalPlugin ? pluginsStore.getExternalSettingsTab(props.externalPlugin.manifest.id) : undefined
);

const declarativeFields = computed<PluginSettingFieldDef[]>(
  () =>
    externalSettingsTab.value?.fields ??
    props.builtinPlugin?.definition.settingsFields ??
    []
);

const hasStoragePerm = computed(() =>
  props.builtinPlugin
    ? true
    : Boolean(props.externalPlugin?.grantedPermissions.includes('settings:storage'))
);

const permMeta = computed(() => getPermissionMetaLocalized(i18n.lang));

const permissionRows = computed(() => {
  if (!props.externalPlugin) return [];
  const required = props.externalPlugin.manifest.permissions.required;
  const optional = props.externalPlugin.manifest.permissions.optional ?? [];
  const all = Array.from(new Set([...required, ...optional]));
  return all.map((perm) => ({
    perm,
    label: permMeta.value[perm]?.label || perm,
    description:
      props.externalPlugin!.manifest.permissions.reasons?.[perm] ||
      permMeta.value[perm]?.description ||
      '',
    required: required.includes(perm),
    granted: props.externalPlugin!.grantedPermissions.includes(perm),
  }));
});

function getProviderOptions(req: ProviderRequestDeclaration): DropdownOption[] {
  const exporters = providerBroker.listExportedProviders(req.providerId);
  return [
    { value: '', label: i18n.t('common.none') },
    ...exporters.map((e) => ({
      value: e.providerKey,
      label: `${e.label} (${e.ownerName})`,
    })),
  ];
}

function getBoundProviderValue(slot: string): string {
  return providerBroker.getBinding(pluginId.value, slot) ?? '';
}

function handleProviderChange(slot: string, value: string): void {
  void vault.setPluginProviderBinding(pluginId.value, slot, value || null);
}

function updateField(key: string, value: string | number | boolean): void {
  const next = { ...pluginData.value, [key]: value };
  void vault.savePluginData(pluginId.value, next);
}

function handleSaveData(next: Record<string, unknown>): void {
  void vault.savePluginData(pluginId.value, next);
}

function handlePluginMessage(event: string, payload: unknown): void {
  if (!props.externalPlugin) return;
  eventBus.emit('plugin:view-message', {
    pluginId: props.externalPlugin.manifest.id,
    viewKey: `incoming:settings:${props.externalPlugin.manifest.id}`,
    event,
    payload,
  });
}

function handleOpenFile(path: string): void {
  void vault.openFile(path);
}

function handleNotify(level: string, title: string, message?: string): void {
  const lvl =
    level === 'success' || level === 'warning' || level === 'error' ? level : 'info';
  overlay.pushToast({ source: pluginName.value, level: lvl, title, message });
}
</script>

<template>
  <div class="space-y-6 pb-6">
    <!-- Header -->
    <div class="flex items-start justify-between gap-4 pb-4 border-b border-[var(--vs-border)]">
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="text-[15px] font-semibold text-[var(--vs-text-primary)] truncate">
            {{ pluginName }}
          </h3>
          <span class="text-[11.5px] font-mono text-[var(--vs-text-muted)] shrink-0">
            v{{ pluginVersion }}
          </span>
        </div>
        <p class="text-[12.5px] text-[var(--vs-text-secondary)] mt-1 break-words">
          {{ pluginDescription }}
        </p>
      </div>

      <button
        v-if="externalPlugin"
        type="button"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--vs-radius-sm)] text-[12px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer shrink-0"
        @click="vault.configurePluginPermissions(externalPlugin.manifest.id)"
      >
        <Shield :size="13" />
        <span>{{ i18n.t('plugins.permissionsBtn') }}</span>
      </button>
    </div>

    <!-- Section 0: Connected Providers (Always rendered at top when declared) -->
    <section v-if="providerRequests.length > 0" class="space-y-3">
      <div>
        <h4 class="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
          <Plug :size="12.5" />
          <span>{{ i18n.t('pluginTab.providersSection') }}</span>
        </h4>
        <p class="text-[12px] text-[var(--vs-text-muted)] mt-0.5">
          {{ i18n.t('pluginTab.providersDesc') }}
        </p>
      </div>

      <div class="space-y-2">
        <div
          v-for="req in providerRequests"
          :key="req.slot"
          class="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)]"
        >
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-[12.5px] font-medium text-[var(--vs-text-primary)]">
                {{ req.label }}
              </span>
              <span class="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-[var(--vs-bg-elevated)] border border-[var(--vs-border)] text-[var(--vs-text-muted)]">
                {{ req.providerId }}
              </span>
              <span
                v-if="req.required"
                class="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))]"
              >
                {{ i18n.t('pluginTab.providerRequired') }}
              </span>
            </div>
            <div
              v-if="providerBroker.listExportedProviders(req.providerId).length === 0"
              class="text-[11.5px] text-[var(--vs-warning)] mt-0.5"
            >
              {{ i18n.t('pluginTab.providerNoExporters', { id: req.providerId }) }}
            </div>
            <div v-else-if="req.description" class="text-[11.5px] text-[var(--vs-text-muted)] mt-0.5">
              {{ req.description }}
            </div>
          </div>

          <DropdownSelect
            :model-value="getBoundProviderValue(req.slot)"
            :options="getProviderOptions(req)"
            :aria-label="req.label"
            @update:model-value="(val) => handleProviderChange(req.slot, val)"
          />
        </div>
      </div>
    </section>

    <!-- Section 1: Settings Fields / Custom Vue Component / Sandboxed Settings View -->
    <section
      class="space-y-3.5"
      :class="providerRequests.length > 0 ? 'pt-2 border-t border-[var(--vs-border)]' : ''"
    >
      <h4
        v-if="!builtinPlugin?.definition.settingsComponent"
        class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]"
      >
        {{ i18n.t('pluginTab.settingsSection') }}
      </h4>

      <div
        v-if="externalPlugin && !hasStoragePerm"
        class="flex items-center justify-between gap-3 p-3.5 rounded-[var(--vs-radius-md)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)]"
      >
        <span class="text-[12.5px] text-[var(--vs-text-muted)]">
          {{ i18n.t('pluginTab.noStoragePerm') }}
        </span>
        <button
          type="button"
          class="px-3 py-1 rounded-[var(--vs-radius-sm)] text-[12px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] cursor-pointer"
          @click="vault.quickGrantPluginPermission(externalPlugin.manifest.id, 'settings:storage')"
        >
          {{ i18n.t('pluginTab.grantPerm') }}
        </button>
      </div>

      <template v-else>
        <!-- Custom Built-in Vue Settings Component -->
        <component
          :is="builtinPlugin.definition.settingsComponent"
          v-if="builtinPlugin?.definition.settingsComponent"
          :data="pluginData"
          @save="handleSaveData"
        />

        <!-- Declarative Settings Fields -->
        <div v-if="declarativeFields.length > 0" class="space-y-3">
          <div
            v-for="field in declarativeFields"
            :key="field.key"
            class="flex flex-wrap items-center justify-between gap-4 py-1.5"
          >
            <div class="min-w-0 flex-1">
              <div class="text-[13px] font-medium text-[var(--vs-text-primary)]">
                {{ field.label }}
              </div>
              <div v-if="field.description" class="text-[12px] text-[var(--vs-text-muted)]">
                {{ field.description }}
              </div>
            </div>

            <ToggleSwitch
              v-if="field.type === 'boolean'"
              :checked="Boolean(pluginData[field.key] ?? field.defaultValue)"
              :aria-label="field.label"
              @change="(val) => updateField(field.key, val)"
            />

            <DropdownSelect
              v-else-if="field.type === 'select' && field.options"
              :model-value="String(pluginData[field.key] ?? field.defaultValue)"
              :options="field.options"
              :aria-label="field.label"
              @update:model-value="(val) => updateField(field.key, val)"
            />

            <input
              v-else
              :type="field.type === 'number' ? 'number' : 'text'"
              :aria-label="field.label"
              :value="String(pluginData[field.key] ?? field.defaultValue ?? '')"
              class="w-[180px] max-w-full px-2.5 py-1.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[12.5px] text-[var(--vs-text-primary)] focus:outline-none focus:border-[var(--vs-accent)]"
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

        <!-- Sandboxed External Custom HTML Settings View -->
        <div v-if="externalPlugin && externalSettingsTab?.view" class="pt-1">
          <SandboxedPluginFrame
            :key="`settings:${externalPlugin.manifest.id}`"
            :plugin-id="externalPlugin.manifest.id"
            :view-key="`settings:${externalPlugin.manifest.id}`"
            kind="settings"
            :descriptor="externalSettingsTab.view"
            :data="externalPlugin.data"
            class-name="w-full min-h-[260px]"
            @plugin-message="handlePluginMessage"
            @open-file="handleOpenFile"
            @save-data="handleSaveData"
            @notify="handleNotify"
          />
        </div>

        <p
          v-if="
            !builtinPlugin?.definition.settingsComponent &&
            declarativeFields.length === 0 &&
            !externalSettingsTab?.view
          "
          class="text-[12.5px] text-[var(--vs-text-muted)]"
        >
          {{ i18n.t('pluginTab.noFields') }}
        </p>
      </template>
    </section>

    <!-- Section 2: Granted Permissions Summary (External plugins only) -->
    <section v-if="externalPlugin" class="space-y-3 pt-2 border-t border-[var(--vs-border)]">
      <h4 class="text-[11.5px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
        {{ i18n.t('plugins.permissionsBtn') }}
      </h4>

      <p v-if="permissionRows.length === 0" class="text-[12.5px] text-[var(--vs-text-muted)]">
        {{ i18n.t('plugins.noPerms') }}
      </p>

      <div v-else class="space-y-2">
        <div
          v-for="row in permissionRows"
          :key="row.perm"
          class="flex items-center justify-between gap-3 px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)]"
        >
          <div class="min-w-0 flex-1">
            <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)]">
              {{ row.label }}
            </div>
            <div v-if="row.description" class="text-[11.5px] text-[var(--vs-text-muted)] break-words">
              {{ row.description }}
            </div>
          </div>
          <span
            class="text-[11px] px-2 py-0.5 rounded font-medium shrink-0"
            :class="
              row.granted
                ? 'bg-[var(--vs-success-subtle)] text-[var(--vs-success)]'
                : 'bg-[var(--vs-bg-elevated)] border border-[var(--vs-border)] text-[var(--vs-text-muted)]'
            "
          >
            {{ row.granted ? i18n.t('plugins.statusActive') : i18n.t('plugins.statusIdle') }}
          </span>
        </div>
      </div>
    </section>
  </div>
</template>
