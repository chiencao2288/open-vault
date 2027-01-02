<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { Eye, EyeOff, KeyRound, Plug, Shield } from 'lucide-vue-next';
import { getPermissionMetaLocalized } from '../../i18n/permissions';
import { providerBroker } from '../../kernel/providerBroker';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import type { PluginPermission, ProviderRequestDeclaration } from '../../types';
import { restoreFocusSafe, trapFocusInContainer } from '../focusTrap';
import CheckBox from '../ui/CheckBox.vue';
import DropdownSelect, { type DropdownOption } from '../ui/DropdownSelect.vue';

const i18n = useI18nStore();
const overlay = useOverlayStore();

const dialogCardRef = ref<HTMLElement | null>(null);
const alertConfirmBtnRef = ref<HTMLButtonElement | null>(null);
const confirmCancelBtnRef = ref<HTMLButtonElement | null>(null);
const confirmPrimaryBtnRef = ref<HTMLButtonElement | null>(null);
const permApproveBtnRef = ref<HTMLButtonElement | null>(null);

const promptValue = ref('');
const promptInputRef = ref<HTMLInputElement | null>(null);
const passwordValue = ref('');
const showPassword = ref(false);
const passwordInputRef = ref<HTMLInputElement | null>(null);
const selectedPermissions = ref<Set<PluginPermission>>(new Set());
const selectedBindings = ref<Record<string, string | null>>({});
let previouslyFocused: HTMLElement | null = null;

const permMeta = computed(() => getPermissionMetaLocalized(i18n.lang));

watch(
  () => overlay.activeDialog,
  async (dialog, prev) => {
    if (!dialog) {
      showPassword.value = false;
      const target = previouslyFocused;
      previouslyFocused = null;
      await nextTick();
      restoreFocusSafe(target);
      return;
    }
    if (!prev) {
      previouslyFocused = document.activeElement as HTMLElement | null;
    }
    showPassword.value = false;
    if (dialog.kind === 'prompt') {
      promptValue.value = dialog.defaultValue ?? '';
      await nextTick();
      promptInputRef.value?.focus();
      promptInputRef.value?.select();
    } else if (dialog.kind === 'password') {
      passwordValue.value = '';
      await nextTick();
      passwordInputRef.value?.focus();
    } else if (dialog.kind === 'alert') {
      await nextTick();
      alertConfirmBtnRef.value?.focus();
    } else if (dialog.kind === 'confirm') {
      await nextTick();
      // For destructive confirmations, focus Cancel so an accidental Enter never deletes data.
      if (dialog.danger) {
        confirmCancelBtnRef.value?.focus();
      } else {
        confirmPrimaryBtnRef.value?.focus();
      }
    } else if (dialog.kind === 'permissions') {
      selectedPermissions.value = new Set([
        ...dialog.manifest.permissions.required,
        ...dialog.initialGranted,
      ]);
      await nextTick();
      permApproveBtnRef.value?.focus();
    } else if (dialog.kind === 'installConfirm') {
      selectedPermissions.value = new Set([
        ...dialog.manifest.permissions.required,
        ...dialog.initialGranted,
      ]);
      selectedBindings.value = { ...dialog.initialBindings };
      await nextTick();
      permApproveBtnRef.value?.focus();
    }
  },
  { immediate: true, flush: 'post' }
);

onBeforeUnmount(() => {
  const target = previouslyFocused;
  previouslyFocused = null;
  if (target) {
    queueMicrotask(() => restoreFocusSafe(target));
  }
});

function handleDialogKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Tab') {
    trapFocusInContainer(dialogCardRef.value, event);
  }
}

function toggleOptionalPerm(perm: PluginPermission): void {
  const next = new Set(selectedPermissions.value);
  if (next.has(perm)) next.delete(perm);
  else next.add(perm);
  selectedPermissions.value = next;
}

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

function setProviderSlot(slot: string, value: string): void {
  selectedBindings.value = {
    ...selectedBindings.value,
    [slot]: value || null,
  };
}

function submitPrompt(): void {
  const dlg = overlay.activeDialog;
  if (dlg?.kind === 'prompt') {
    dlg.resolve(promptValue.value);
  }
}

function submitPassword(): void {
  const dlg = overlay.activeDialog;
  if (dlg?.kind === 'password') {
    const val = passwordValue.value;
    passwordValue.value = '';
    showPassword.value = false;
    dlg.resolve(val);
  }
}

function confirmInstall(): void {
  const dlg = overlay.activeDialog;
  if (dlg?.kind === 'installConfirm') {
    dlg.resolve({
      grantedPermissions: Array.from(selectedPermissions.value),
      providerBindings: { ...selectedBindings.value },
    });
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="overlay.activeDialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vs-dialog-title"
      class="fixed inset-0 z-[80] flex items-center justify-center bg-[var(--vs-backdrop)] p-4"
      @mousedown.self="overlay.cancelActiveDialog()"
      @keydown="handleDialogKeyDown"
    >
      <!-- Alert Dialog -->
      <div
        v-if="overlay.activeDialog.kind === 'alert'"
        ref="dialogCardRef"
        class="w-full max-w-[420px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl p-5 space-y-4"
      >
        <div class="min-w-0">
          <h3 id="vs-dialog-title" class="text-[14.5px] font-semibold text-[var(--vs-text-primary)] break-words">
            {{ overlay.activeDialog.title }}
          </h3>
          <p class="text-[12.5px] text-[var(--vs-text-secondary)] mt-1.5 leading-relaxed break-words">
            {{ overlay.activeDialog.message }}
          </p>
        </div>

        <div class="flex items-center justify-end">
          <button
            ref="alertConfirmBtnRef"
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] transition-colors cursor-pointer"
            @click="overlay.activeDialog.resolve()"
          >
            {{ overlay.activeDialog.confirmLabel || i18n.t('common.confirm') }}
          </button>
        </div>
      </div>

      <!-- Confirm Dialog -->
      <div
        v-else-if="overlay.activeDialog.kind === 'confirm'"
        ref="dialogCardRef"
        class="w-full max-w-[420px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl p-5 space-y-4"
      >
        <div class="min-w-0">
          <h3 id="vs-dialog-title" class="text-[14.5px] font-semibold text-[var(--vs-text-primary)] break-words">
            {{ overlay.activeDialog.title }}
          </h3>
          <p class="text-[12.5px] text-[var(--vs-text-secondary)] mt-1.5 leading-relaxed break-words">
            {{ overlay.activeDialog.message }}
          </p>
        </div>

        <div class="flex items-center justify-end gap-2">
          <button
            ref="confirmCancelBtnRef"
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
            @click="overlay.activeDialog.resolve(false)"
          >
            {{ overlay.activeDialog.cancelLabel || i18n.t('common.cancel') }}
          </button>
          <button
            ref="confirmPrimaryBtnRef"
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium transition-colors cursor-pointer"
            :class="
              overlay.activeDialog.danger
                ? 'bg-[var(--vs-danger-solid)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-danger-solid-hover)]'
                : 'bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)]'
            "
            @click="overlay.activeDialog.resolve(true)"
          >
            {{ overlay.activeDialog.confirmLabel || i18n.t('common.confirm') }}
          </button>
        </div>
      </div>

      <!-- Prompt Dialog -->
      <form
        v-else-if="overlay.activeDialog.kind === 'prompt'"
        ref="dialogCardRef"
        class="w-full max-w-[420px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl p-5 space-y-4"
        @submit.prevent="submitPrompt"
      >
        <div class="min-w-0">
          <h3 id="vs-dialog-title" class="text-[14.5px] font-semibold text-[var(--vs-text-primary)] break-words">
            {{ overlay.activeDialog.title }}
          </h3>
          <p
            v-if="overlay.activeDialog.message"
            class="text-[12.5px] text-[var(--vs-text-secondary)] mt-1 leading-relaxed break-words"
          >
            {{ overlay.activeDialog.message }}
          </p>
        </div>

        <input
          ref="promptInputRef"
          v-model="promptValue"
          type="text"
          :placeholder="overlay.activeDialog.placeholder"
          class="w-full px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[13px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)] focus:ring-2 focus:ring-[var(--vs-accent)]/25"
        />

        <div class="flex items-center justify-end gap-2">
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
            @click="overlay.activeDialog.resolve(null)"
          >
            {{ overlay.activeDialog.cancelLabel || i18n.t('common.cancel') }}
          </button>
          <button
            type="submit"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] transition-colors cursor-pointer"
          >
            {{ overlay.activeDialog.confirmLabel || i18n.t('common.confirm') }}
          </button>
        </div>
      </form>

      <!-- Masked Password Prompt Dialog (Keystore Unlock / Master Password) -->
      <form
        v-else-if="overlay.activeDialog.kind === 'password'"
        ref="dialogCardRef"
        class="w-full max-w-[420px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl p-5 space-y-4"
        @submit.prevent="submitPassword"
      >
        <div class="flex items-start gap-3">
          <div
            class="w-9 h-9 rounded-[var(--vs-radius-sm)] flex items-center justify-center bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))] shrink-0"
          >
            <KeyRound :size="17" />
          </div>
          <div class="min-w-0 flex-1">
            <h3 id="vs-dialog-title" class="text-[14.5px] font-semibold text-[var(--vs-text-primary)] break-words">
              {{ overlay.activeDialog.title }}
            </h3>
            <p
              v-if="overlay.activeDialog.message"
              class="text-[12.5px] text-[var(--vs-text-secondary)] mt-1 leading-relaxed break-words"
            >
              {{ overlay.activeDialog.message }}
            </p>
          </div>
        </div>

        <div class="relative">
          <input
            ref="passwordInputRef"
            v-model="passwordValue"
            :type="showPassword ? 'text' : 'password'"
            autocomplete="current-password"
            :placeholder="overlay.activeDialog.placeholder || i18n.t('general.keystorePwPlaceholder')"
            class="w-full pl-3 pr-9 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[13px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)] focus:ring-2 focus:ring-[var(--vs-accent)]/25"
          />
          <button
            type="button"
            :aria-label="showPassword ? i18n.t('dialog.hidePassword') : i18n.t('dialog.showPassword')"
            :title="showPassword ? i18n.t('dialog.hidePassword') : i18n.t('dialog.showPassword')"
            class="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded flex items-center justify-center text-[var(--vs-text-muted)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer transition-colors"
            @click="showPassword = !showPassword"
          >
            <EyeOff v-if="showPassword" :size="14" />
            <Eye v-else :size="14" />
          </button>
        </div>

        <div class="flex items-center justify-end gap-2">
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
            @click="overlay.activeDialog.resolve(null)"
          >
            {{ overlay.activeDialog.cancelLabel || i18n.t('common.cancel') }}
          </button>
          <button
            type="submit"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] transition-colors cursor-pointer"
          >
            {{ overlay.activeDialog.confirmLabel || i18n.t('common.apply') }}
          </button>
        </div>
      </form>

      <!-- Plugin Permissions OR 1-Step Install Confirmation Dialog (Hủy / Áp dụng) -->
      <div
        v-else-if="
          overlay.activeDialog.kind === 'permissions' ||
          overlay.activeDialog.kind === 'installConfirm'
        "
        ref="dialogCardRef"
        class="w-full max-w-[520px] max-h-[85vh] flex flex-col rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl overflow-hidden"
      >
        <!-- Pinned Header -->
        <div class="shrink-0 flex items-start gap-3 px-5 pt-5 pb-3.5 border-b border-[var(--vs-border)]">
          <div
            class="w-9 h-9 rounded-[var(--vs-radius-sm)] flex items-center justify-center bg-[var(--vs-accent-subtle)] text-[var(--vs-accent-text,var(--vs-accent))] shrink-0"
          >
            <Shield :size="18" />
          </div>
          <div class="min-w-0 flex-1">
            <h3 id="vs-dialog-title" class="text-[14.5px] font-semibold text-[var(--vs-text-primary)] break-words">
              {{
                overlay.activeDialog.kind === 'installConfirm'
                  ? i18n.t('overlay.installTitle', { name: overlay.activeDialog.manifest.name })
                  : i18n.t('overlay.permTitle', { name: overlay.activeDialog.manifest.name })
              }}
            </h3>
            <p class="text-[12px] text-[var(--vs-text-secondary)] mt-1 leading-relaxed break-words">
              {{
                overlay.activeDialog.kind === 'installConfirm'
                  ? i18n.t('overlay.installDesc')
                  : i18n.t('overlay.permDesc')
              }}
            </p>
          </div>
        </div>

        <!-- Scrollable Body -->
        <div class="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
          <!-- Required Permissions -->
          <div v-if="overlay.activeDialog.manifest.permissions.required.length > 0" class="space-y-2">
            <div class="text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
              {{ i18n.t('overlay.permRequired') }}
            </div>
            <div
              v-for="perm in overlay.activeDialog.manifest.permissions.required"
              :key="perm"
              class="p-2.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex items-start gap-2.5"
            >
              <CheckBox
                :checked="true"
                disabled
                :aria-label="permMeta[perm]?.label || perm"
                class="mt-0.5"
              />
              <div class="min-w-0 flex-1">
                <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)] break-words">
                  {{ permMeta[perm]?.label || perm }}
                </div>
                <div class="text-[11.5px] text-[var(--vs-text-muted)] break-words">
                  {{
                    overlay.activeDialog.manifest.permissions.reasons?.[perm] ||
                    permMeta[perm]?.description
                  }}
                </div>
              </div>
            </div>
          </div>

          <!-- Optional Permissions -->
          <div
            v-if="
              overlay.activeDialog.manifest.permissions.optional &&
              overlay.activeDialog.manifest.permissions.optional.length > 0
            "
            class="space-y-2"
          >
            <div class="text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
              {{ i18n.t('overlay.permOptional') }}
            </div>
            <div
              v-for="perm in overlay.activeDialog.manifest.permissions.optional"
              :key="perm"
              role="checkbox"
              :aria-checked="selectedPermissions.has(perm)"
              tabindex="0"
              class="p-2.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex items-start gap-2.5 cursor-pointer hover:bg-[var(--vs-bg-hover)] transition-colors"
              @click="toggleOptionalPerm(perm)"
              @keydown.space.prevent="toggleOptionalPerm(perm)"
              @keydown.enter.prevent="toggleOptionalPerm(perm)"
            >
              <CheckBox
                :checked="selectedPermissions.has(perm)"
                tabindex="-1"
                aria-hidden="true"
                class="mt-0.5 pointer-events-none"
              />
              <div class="min-w-0 flex-1">
                <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)] break-words">
                  {{ permMeta[perm]?.label || perm }}
                </div>
                <div class="text-[11.5px] text-[var(--vs-text-muted)] break-words">
                  {{
                    overlay.activeDialog.manifest.permissions.reasons?.[perm] ||
                    permMeta[perm]?.description
                  }}
                </div>
              </div>
            </div>
          </div>

          <!-- Requested Provider Bindings (1-Step Install Flow) -->
          <div
            v-if="
              overlay.activeDialog.kind === 'installConfirm' &&
              overlay.activeDialog.manifest.providers?.request &&
              overlay.activeDialog.manifest.providers.request.length > 0
            "
            class="space-y-2 pt-2 border-t border-[var(--vs-border)]"
          >
            <div class="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--vs-text-muted)]">
              <Plug :size="12" />
              <span>{{ i18n.t('overlay.installProvidersTitle') }}</span>
            </div>

            <div
              v-for="req in overlay.activeDialog.manifest.providers.request"
              :key="req.slot"
              class="p-2.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex flex-wrap items-center justify-between gap-3"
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
                  class="text-[11px] text-[var(--vs-warning)] mt-0.5"
                >
                  {{ i18n.t('pluginTab.providerNoExporters', { id: req.providerId }) }}
                </div>
                <div v-else-if="req.description" class="text-[11.5px] text-[var(--vs-text-muted)] mt-0.5 break-words">
                  {{ req.description }}
                </div>
              </div>

              <DropdownSelect
                :model-value="selectedBindings[req.slot] ?? ''"
                :options="getProviderOptions(req)"
                :aria-label="req.label"
                @update:model-value="(val) => setProviderSlot(req.slot, val)"
              />
            </div>
          </div>
        </div>

        <!-- Pinned Footer (Always Hủy / Áp dụng) -->
        <div class="shrink-0 flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--vs-border)] bg-[var(--vs-bg-elevated)]">
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] transition-colors cursor-pointer"
            @click="overlay.activeDialog.resolve(null)"
          >
            {{ i18n.t('overlay.permDeny') }}
          </button>
          <button
            ref="permApproveBtnRef"
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] transition-colors cursor-pointer"
            @click="
              overlay.activeDialog.kind === 'installConfirm'
                ? confirmInstall()
                : overlay.activeDialog.resolve(Array.from(selectedPermissions))
            "
          >
            {{ i18n.t('overlay.permApprove') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
