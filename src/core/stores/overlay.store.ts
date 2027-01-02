import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref, shallowRef, toRaw } from 'vue';
import { hideAllEmbeddedBrowsers } from '../platform/windowControls';
import type {
  ContextMenuEntry,
  DialogRequest,
  InstallConfirmationResult,
  NotificationItem,
  PluginManifest,
  PluginPermission,
  ToastItem,
  ToastLevel,
} from '../types';

/**
 * Pinia store owning transient global UI overlays with a strict FIFO Dialog Queue
 * so concurrent dialogs never overwrite or orphan unresolved Promises.
 *
 * Automatically invokes {@link hideAllEmbeddedBrowsers} whenever a dialog or context
 * menu opens so native child webviews never obscure modal overlays.
 */
export const useOverlayStore = defineStore('core-overlay', () => {
  const toasts = ref<ToastItem[]>([]);
  const notifications = ref<NotificationItem[]>([]);
  const dialogQueue = shallowRef<DialogRequest[]>([]);
  const contextMenu = ref<{ x: number; y: number; entries: ContextMenuEntry[] } | null>(null);
  const toastTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const activeDialog = computed<DialogRequest | null>(() => dialogQueue.value[0] ?? null);
  const unreadCount = computed(() => notifications.value.filter((n) => !n.read).length);

  function enqueueDialog(req: DialogRequest): void {
    void hideAllEmbeddedBrowsers();
    dialogQueue.value = [...dialogQueue.value, req];
  }

  function dequeueDialog(target: DialogRequest): void {
    const rawTarget = toRaw(target);
    dialogQueue.value = dialogQueue.value.filter((item) => toRaw(item) !== rawTarget);
  }

  /**
   * Displays a floating toast notification and optionally records it in the Notification Center.
   *
   * @param  opts
   *         Toast display configuration.
   */
  function pushToast(opts: {
    level?: ToastLevel;
    title: string;
    message?: string;
    source?: string;
    durationMs?: number;
    recordInCenter?: boolean;
    enableOsNotification?: boolean;
    action?: { label: string; onClick: () => void };
  }): void {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const level: ToastLevel = opts.level ?? 'info';
    const durationMs = opts.durationMs ?? 3600;

    toasts.value.push({
      id,
      level,
      title: opts.title,
      message: opts.message,
      durationMs,
      action: opts.action,
    });

    if (opts.recordInCenter !== false) {
      notifications.value.unshift({
        id: `noti-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        source: opts.source || 'Open Vault',
        level,
        title: opts.title,
        body: opts.message,
        timestamp: Date.now(),
        read: false,
      });
      if (notifications.value.length > 60) {
        notifications.value.length = 60;
      }
    }

    if (
      opts.enableOsNotification &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'granted'
    ) {
      try {
        new window.Notification(opts.title, { body: opts.message });
      } catch {
        // Ignore OS notification errors
      }
    }

    if (durationMs > 0) {
      const timer = globalThis.setTimeout(() => {
        toastTimers.delete(id);
        dismissToast(id);
      }, durationMs);
      toastTimers.set(id, timer);
    }
  }

  /**
   * Dismisses a single floating toast by ID and cancels its auto-dismiss timer.
   *
   * @param  id
   *         Toast identifier.
   */
  function dismissToast(id: string): void {
    const timer = toastTimers.get(id);
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
      toastTimers.delete(id);
    }
    toasts.value = toasts.value.filter((item) => item.id !== id);
  }

  /** Clears all currently visible floating toasts and cancels all pending timers (preserves inbox history). */
  function clearToasts(): void {
    for (const timer of toastTimers.values()) {
      globalThis.clearTimeout(timer);
    }
    toastTimers.clear();
    toasts.value = [];
  }

  /** Marks every notification in the inbox as read. */
  function markAllNotificationsRead(): void {
    notifications.value = notifications.value.map((n) => ({ ...n, read: true }));
  }

  /** Clears all entries from the Notification Center history. */
  function clearNotifications(): void {
    notifications.value = [];
  }

  /**
   * Opens the custom context menu at viewport coordinates `(x, y)` and hides embedded browsers.
   *
   * @param  x
   *         Client X coordinate.
   * @param  y
   *         Client Y coordinate.
   * @param  entries
   *         Action items and separators.
   */
  function openContextMenu(x: number, y: number, entries: ContextMenuEntry[]): void {
    void hideAllEmbeddedBrowsers();
    contextMenu.value = { x, y, entries };
  }

  /** Closes the currently visible context menu, if any. */
  function closeContextMenu(): void {
    contextMenu.value = null;
  }

  /**
   * Queues an informational alert dialog and resolves once dismissed.
   *
   * @param  opts
   *         Modal title, message, and optional button label.
   */
  function alert(opts: {
    title: string;
    message: string;
    confirmLabel?: string;
  }): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      const req: DialogRequest = {
        kind: 'alert',
        ...opts,
        resolve: () => {
          if (settled) return;
          settled = true;
          dequeueDialog(req);
          resolve();
        },
      };
      enqueueDialog(req);
    });
  }

  /**
   * Queues a confirmation dialog and resolves to `true` (confirmed) or `false` (cancelled).
   *
   * @param  opts
   *         Modal title, message, button labels, and danger styling flag.
   * @returns Promise resolving to the user's boolean choice.
   */
  function confirm(opts: {
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
  }): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const req: DialogRequest = {
        kind: 'confirm',
        ...opts,
        resolve: (ok) => {
          if (settled) return;
          settled = true;
          dequeueDialog(req);
          resolve(ok);
        },
      };
      enqueueDialog(req);
    });
  }

  /**
   * Queues a single-line text input prompt and resolves to the entered string or `null`.
   *
   * @param  opts
   *         Modal title, optional message, placeholder, default value, and button labels.
   * @returns Promise resolving to entered text or `null` when cancelled.
   */
  function prompt(opts: {
    title: string;
    message?: string;
    placeholder?: string;
    defaultValue?: string;
    confirmLabel?: string;
    cancelLabel?: string;
  }): Promise<string | null> {
    return new Promise((resolve) => {
      let settled = false;
      const req: DialogRequest = {
        kind: 'prompt',
        ...opts,
        resolve: (val) => {
          if (settled) return;
          settled = true;
          dequeueDialog(req);
          resolve(val);
        },
      };
      enqueueDialog(req);
    });
  }

  /**
   * Queues a masked password input modal (used for Keystore Master Password unlock & setup).
   *
   * @param  opts
   *         Modal title, message, placeholder, and button labels.
   * @returns Promise resolving to the entered password string or `null` if cancelled.
   */
  function passwordPrompt(opts: {
    title: string;
    message?: string;
    placeholder?: string;
    confirmLabel?: string;
    cancelLabel?: string;
  }): Promise<string | null> {
    return new Promise((resolve) => {
      let settled = false;
      const req: DialogRequest = {
        kind: 'password',
        ...opts,
        resolve: (val) => {
          if (settled) return;
          settled = true;
          dequeueDialog(req);
          resolve(val);
        },
      };
      enqueueDialog(req);
    });
  }

  /**
   * Queues the Plugin Permissions review dialog (`Hủy / Áp dụng`).
   *
   * @param  manifest
   *         Target plugin manifest.
   * @param  initialGranted
   *         Currently granted capability list.
   * @returns Promise resolving to approved permissions or `null` when cancelled.
   */
  function requestPluginPermissions(
    manifest: PluginManifest,
    initialGranted: PluginPermission[]
  ): Promise<PluginPermission[] | null> {
    return new Promise((resolve) => {
      let settled = false;
      const req: DialogRequest = {
        kind: 'permissions',
        manifest,
        initialGranted,
        resolve: (granted) => {
          if (settled) return;
          settled = true;
          dequeueDialog(req);
          resolve(granted);
        },
      };
      enqueueDialog(req);
    });
  }

  /**
   * Queues the 1-Step Plugin Installation Confirmation dialog (`Hủy / Áp dụng`),
   * combining requested Permissions and Provider binding dropdowns before finalizing install.
   *
   * @param  manifest
   *         Manifest of the staged plugin about to be installed.
   * @param  initialGranted
   *         Pre-selected permission list.
   * @param  initialBindings
   *         Default provider slot bindings (`requestSlot -> providerKey | null`).
   * @returns Approved {@link InstallConfirmationResult}, or `null` if cancelled.
   */
  function confirmPluginInstall(
    manifest: PluginManifest,
    initialGranted: PluginPermission[],
    initialBindings: Record<string, string | null>
  ): Promise<InstallConfirmationResult | null> {
    return new Promise((resolve) => {
      let settled = false;
      const req: DialogRequest = {
        kind: 'installConfirm',
        manifest,
        initialGranted,
        initialBindings,
        resolve: (res) => {
          if (settled) return;
          settled = true;
          dequeueDialog(req);
          resolve(res);
        },
      };
      enqueueDialog(req);
    });
  }

  /** Dismisses the currently visible front-of-queue dialog with its cancellation value. */
  function cancelActiveDialog(): void {
    const dlg = activeDialog.value;
    if (!dlg) return;
    if (dlg.kind === 'alert') dlg.resolve();
    else if (dlg.kind === 'confirm') dlg.resolve(false);
    else dlg.resolve(null);
  }

  /** Cancels and resolves every pending dialog in the FIFO queue so no caller promise hangs. */
  function clearDialogs(): void {
    const pending = [...dialogQueue.value];
    for (const dlg of pending) {
      if (dlg.kind === 'alert') dlg.resolve();
      else if (dlg.kind === 'confirm') dlg.resolve(false);
      else dlg.resolve(null);
    }
    dialogQueue.value = [];
  }

  return {
    toasts,
    notifications,
    unreadCount,
    dialogQueue,
    activeDialog,
    contextMenu,
    pushToast,
    dismissToast,
    clearToasts,
    markAllNotificationsRead,
    clearNotifications,
    openContextMenu,
    closeContextMenu,
    alert,
    confirm,
    prompt,
    passwordPrompt,
    requestPluginPermissions,
    confirmPluginInstall,
    cancelActiveDialog,
    clearDialogs,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useOverlayStore, import.meta.hot));
}
