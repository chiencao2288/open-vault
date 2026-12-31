import { acceptHMRUpdate, defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type {
  ContextMenuEntry,
  DialogRequest,
  NotificationItem,
  PluginManifest,
  PluginPermission,
  ToastItem,
  ToastLevel,
} from '../types';

/**
 * Pinia store owning transient global UI overlays:
 * - Toast stack
 * - Notification center history
 * - Custom desktop context menu
 * - Promise-based modal dialogs (confirm, prompt, plugin permissions)
 */
export const useOverlayStore = defineStore('overlay', () => {
  const toasts = ref<ToastItem[]>([]);
  const notifications = ref<NotificationItem[]>([]);
  const activeDialog = ref<DialogRequest | null>(null);
  const contextMenu = ref<{ x: number; y: number; entries: ContextMenuEntry[] } | null>(null);

  const unreadCount = computed(() => notifications.value.filter((n) => !n.read).length);

  /**
   * Displays a floating toast notification and optionally records it in the notification center.
   *
   * @param opts - Toast display configuration.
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
        source: opts.source || 'VaultShell',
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
      window.setTimeout(() => {
        dismissToast(id);
      }, durationMs);
    }
  }

  /**
   * Dismisses a single floating toast by ID.
   *
   * @param id - Toast identifier.
   */
  function dismissToast(id: string): void {
    toasts.value = toasts.value.filter((item) => item.id !== id);
  }

  /** Clears all currently visible floating toasts (does not erase inbox history). */
  function clearToasts(): void {
    toasts.value = [];
  }

  /** Marks every notification in the drawer as read. */
  function markAllNotificationsRead(): void {
    notifications.value = notifications.value.map((n) => ({ ...n, read: true }));
  }

  /** Clears all entries from the notification center history. */
  function clearNotifications(): void {
    notifications.value = [];
  }

  /**
   * Opens the custom desktop context menu at viewport coordinates `(x, y)`.
   *
   * @param x - Client X position.
   * @param y - Client Y position.
   * @param entries - Action items and separators to display.
   */
  function openContextMenu(x: number, y: number, entries: ContextMenuEntry[]): void {
    contextMenu.value = { x, y, entries };
  }

  /** Closes the currently visible context menu, if any. */
  function closeContextMenu(): void {
    contextMenu.value = null;
  }

  /**
   * Opens a single-button informational dialog and resolves once dismissed.
   *
   * @param opts - Modal title, message, and optional acknowledge button label.
   */
  function alert(opts: {
    title: string;
    message: string;
    confirmLabel?: string;
  }): Promise<void> {
    return new Promise((resolve) => {
      activeDialog.value = {
        kind: 'alert',
        ...opts,
        resolve: () => {
          activeDialog.value = null;
          resolve();
        },
      };
    });
  }

  /**
   * Opens a confirmation modal and resolves to `true` (confirmed) or `false` (cancelled).
   *
   * @param opts - Modal title, message, button labels, and danger styling flag.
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
      activeDialog.value = {
        kind: 'confirm',
        ...opts,
        resolve: (ok) => {
          activeDialog.value = null;
          resolve(ok);
        },
      };
    });
  }

  /**
   * Opens a single-line text input modal and resolves to the entered string or `null`.
   *
   * @param opts - Modal title, prompt message, placeholder, default value, and submit label.
   * @returns Promise resolving to the entered text or `null` if cancelled.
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
      activeDialog.value = {
        kind: 'prompt',
        ...opts,
        resolve: (val) => {
          activeDialog.value = null;
          resolve(val);
        },
      };
    });
  }

  /**
   * Opens the plugin permission approval dialog and resolves to the approved permissions
   * or `null` when denied/cancelled.
   *
   * @param manifest - Target plugin manifest.
   * @param initialGranted - Currently granted permissions.
   * @returns Promise resolving to approved permission list or `null`.
   */
  function requestPluginPermissions(
    manifest: PluginManifest,
    initialGranted: PluginPermission[]
  ): Promise<PluginPermission[] | null> {
    return new Promise((resolve) => {
      activeDialog.value = {
        kind: 'permissions',
        manifest,
        initialGranted,
        resolve: (granted) => {
          activeDialog.value = null;
          resolve(granted);
        },
      };
    });
  }

  return {
    toasts,
    notifications,
    unreadCount,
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
    requestPluginPermissions,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useOverlayStore, import.meta.hot));
}
