<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Shield } from 'lucide-vue-next';
import type { PluginPermission } from '../../types';
import { getPermissionMetaLocalized } from '../../lib/i18n/permissions';
import { useI18nStore } from '../../stores/i18n.store';
import { useOverlayStore } from '../../stores/overlay.store';
import CheckBox from '../ui/CheckBox.vue';

const i18n = useI18nStore();
const overlay = useOverlayStore();

const promptValue = ref('');
const promptInputRef = ref<HTMLInputElement | null>(null);
const selectedPermissions = ref<Set<PluginPermission>>(new Set());

const permMeta = computed(() => getPermissionMetaLocalized(i18n.lang));

watch(
  () => overlay.activeDialog,
  async (dialog) => {
    if (!dialog) return;
    if (dialog.kind === 'prompt') {
      promptValue.value = dialog.defaultValue ?? '';
      await nextTick();
      promptInputRef.value?.focus();
      promptInputRef.value?.select();
    } else if (dialog.kind === 'permissions') {
      selectedPermissions.value = new Set([
        ...dialog.manifest.permissions.required,
        ...dialog.initialGranted,
      ]);
    }
  }
);

function toggleOptionalPerm(perm: PluginPermission): void {
  const next = new Set(selectedPermissions.value);
  if (next.has(perm)) next.delete(perm);
  else next.add(perm);
  selectedPermissions.value = next;
}

function submitPrompt(): void {
  const dlg = overlay.activeDialog;
  if (dlg?.kind === 'prompt') {
    dlg.resolve(promptValue.value);
  }
}

function cancelActive(): void {
  const dlg = overlay.activeDialog;
  if (!dlg) return;
  if (dlg.kind === 'alert') dlg.resolve();
  else if (dlg.kind === 'confirm') dlg.resolve(false);
  else if (dlg.kind === 'prompt') dlg.resolve(null);
  else if (dlg.kind === 'permissions') dlg.resolve(null);
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="overlay.activeDialog"
      role="dialog"
      aria-modal="true"
      class="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4"
      @mousedown.self="cancelActive"
    >
      <!-- Alert Dialog -->
      <div
        v-if="overlay.activeDialog.kind === 'alert'"
        class="w-full max-w-[420px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl p-5 space-y-4"
      >
        <div>
          <h3 class="text-[14.5px] font-semibold text-[var(--vs-text-primary)]">
            {{ overlay.activeDialog.title }}
          </h3>
          <p class="text-[12.5px] text-[var(--vs-text-secondary)] mt-1.5 leading-relaxed">
            {{ overlay.activeDialog.message }}
          </p>
        </div>

        <div class="flex items-center justify-end">
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] cursor-pointer"
            @click="overlay.activeDialog.resolve()"
          >
            {{ overlay.activeDialog.confirmLabel || i18n.t('common.confirm') }}
          </button>
        </div>
      </div>

      <!-- Confirm Dialog -->
      <div
        v-else-if="overlay.activeDialog.kind === 'confirm'"
        class="w-full max-w-[420px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl p-5 space-y-4"
      >
        <div>
          <h3 class="text-[14.5px] font-semibold text-[var(--vs-text-primary)]">
            {{ overlay.activeDialog.title }}
          </h3>
          <p class="text-[12.5px] text-[var(--vs-text-secondary)] mt-1.5 leading-relaxed">
            {{ overlay.activeDialog.message }}
          </p>
        </div>

        <div class="flex items-center justify-end gap-2">
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
            @click="overlay.activeDialog.resolve(false)"
          >
            {{ overlay.activeDialog.cancelLabel || i18n.t('common.cancel') }}
          </button>
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium cursor-pointer"
            :class="
              overlay.activeDialog.danger
                ? 'bg-red-600 text-white hover:bg-red-500'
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
        class="w-full max-w-[420px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl p-5 space-y-4"
        @submit.prevent="submitPrompt"
      >
        <div>
          <h3 class="text-[14.5px] font-semibold text-[var(--vs-text-primary)]">
            {{ overlay.activeDialog.title }}
          </h3>
          <p
            v-if="overlay.activeDialog.message"
            class="text-[12.5px] text-[var(--vs-text-secondary)] mt-1"
          >
            {{ overlay.activeDialog.message }}
          </p>
        </div>

        <input
          ref="promptInputRef"
          v-model="promptValue"
          type="text"
          :placeholder="overlay.activeDialog.placeholder"
          class="w-full px-3 py-2 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-input)] text-[13px] text-[var(--vs-text-primary)] placeholder:text-[var(--vs-text-muted)] focus:outline-none focus:border-[var(--vs-accent)]"
        />

        <div class="flex items-center justify-end gap-2">
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] hover:text-[var(--vs-text-primary)] cursor-pointer"
            @click="overlay.activeDialog.resolve(null)"
          >
            {{ overlay.activeDialog.cancelLabel || i18n.t('common.cancel') }}
          </button>
          <button
            type="submit"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] cursor-pointer"
          >
            {{ overlay.activeDialog.confirmLabel || i18n.t('common.confirm') }}
          </button>
        </div>
      </form>

      <!-- Plugin Permissions Approval Dialog -->
      <div
        v-else-if="overlay.activeDialog.kind === 'permissions'"
        class="w-full max-w-[480px] rounded-[var(--vs-radius-md)] border border-[var(--vs-border-strong)] bg-[var(--vs-bg-elevated)] shadow-2xl p-5 space-y-4"
      >
        <div class="flex items-start gap-3">
          <div
            class="w-9 h-9 rounded-[var(--vs-radius-sm)] flex items-center justify-center bg-[var(--vs-accent-subtle)] text-[var(--vs-accent)] shrink-0"
          >
            <Shield :size="18" />
          </div>
          <div>
            <h3 class="text-[14.5px] font-semibold text-[var(--vs-text-primary)]">
              {{ i18n.t('overlay.permTitle', { name: overlay.activeDialog.manifest.name }) }}
            </h3>
            <p class="text-[12px] text-[var(--vs-text-secondary)] mt-1">
              {{ i18n.t('overlay.permDesc') }}
            </p>
          </div>
        </div>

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
            <div class="min-w-0">
              <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)]">
                {{ permMeta[perm]?.label || perm }}
              </div>
              <div class="text-[11.5px] text-[var(--vs-text-muted)]">
                {{ overlay.activeDialog.manifest.permissions.reasons?.[perm] || permMeta[perm]?.description }}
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
            role="button"
            tabindex="0"
            class="p-2.5 rounded-[var(--vs-radius-sm)] border border-[var(--vs-border)] bg-[var(--vs-bg-surface)] flex items-start gap-2.5 cursor-pointer hover:bg-[var(--vs-bg-hover)] transition-colors"
            @click="toggleOptionalPerm(perm)"
            @keydown.space.prevent="toggleOptionalPerm(perm)"
            @keydown.enter.prevent="toggleOptionalPerm(perm)"
          >
            <CheckBox
              :checked="selectedPermissions.has(perm)"
              :aria-label="permMeta[perm]?.label || perm"
              class="mt-0.5 pointer-events-none"
            />
            <div class="min-w-0">
              <div class="text-[12.5px] font-medium text-[var(--vs-text-primary)]">
                {{ permMeta[perm]?.label || perm }}
              </div>
              <div class="text-[11.5px] text-[var(--vs-text-muted)]">
                {{ overlay.activeDialog.manifest.permissions.reasons?.[perm] || permMeta[perm]?.description }}
              </div>
            </div>
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] border border-[var(--vs-border-strong)] text-[var(--vs-text-secondary)] hover:bg-[var(--vs-bg-hover)] cursor-pointer"
            @click="overlay.activeDialog.resolve(null)"
          >
            {{ i18n.t('overlay.permDeny') }}
          </button>
          <button
            type="button"
            class="px-3.5 py-1.5 rounded-[var(--vs-radius-sm)] text-[12.5px] font-medium bg-[var(--vs-accent)] text-[var(--vs-accent-fg)] hover:bg-[var(--vs-accent-hover)] cursor-pointer"
            @click="overlay.activeDialog.resolve(Array.from(selectedPermissions))"
          >
            {{ i18n.t('overlay.permApprove') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
