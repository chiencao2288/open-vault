type StyleListener = (cssText: string) => void;

/**
 * In-memory stylesheet registry for active plugins.
 *
 * Unlike global `<style>` injection into `document.head`, this registry stores
 * sanitized, scoped CSS per plugin and notifies mounted Shadow DOM hosts directly
 * so plugin stylesheets can never pollute VaultShell's host UI.
 */
export class PluginStyleRegistry {
  private readonly styles = new Map<string, string>();
  private readonly listeners = new Map<string, Set<StyleListener>>();

  /**
   * Stores or updates the isolated CSS string for a plugin and notifies mounted hosts.
   *
   * @param pluginId - Target plugin identifier.
   * @param cssText - Sanitized, scoped stylesheet string.
   */
  set(pluginId: string, cssText: string): void {
    this.styles.set(pluginId, cssText);
    const set = this.listeners.get(pluginId);
    if (set) {
      for (const listener of set) {
        listener(cssText);
      }
    }
  }

  /**
   * Reads the current isolated stylesheet for a plugin.
   *
   * @param pluginId - Target plugin identifier.
   * @returns Isolated CSS text, or empty string if none registered.
   */
  get(pluginId: string): string {
    return this.styles.get(pluginId) ?? '';
  }

  /**
   * Removes a plugin's registered CSS and notifies mounted hosts with an empty sheet.
   *
   * @param pluginId - Target plugin identifier.
   */
  clear(pluginId: string): void {
    this.styles.delete(pluginId);
    const set = this.listeners.get(pluginId);
    if (set) {
      for (const listener of set) {
        listener('');
      }
    }
  }

  /**
   * Subscribes a Shadow DOM host to live stylesheet updates for `pluginId`.
   *
   * @param pluginId - Target plugin identifier.
   * @param listener - Callback invoked immediately and on every subsequent style update.
   * @returns Unsubscribe cleanup function.
   */
  subscribe(pluginId: string, listener: StyleListener): () => void {
    let set = this.listeners.get(pluginId);
    if (!set) {
      set = new Set();
      this.listeners.set(pluginId, set);
    }
    set.add(listener);
    listener(this.get(pluginId));
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(pluginId);
      }
    };
  }
}

/** Shared isolated plugin stylesheet registry singleton. */
export const pluginStyleRegistry = new PluginStyleRegistry();
