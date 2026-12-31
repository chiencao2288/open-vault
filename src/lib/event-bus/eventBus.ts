import type { VaultShellEventMap } from '../../types';

type Listener<T> = (payload: T) => void;

/**
 * Lightweight, strongly-typed publish/subscribe event bus used to decouple
 * VaultShell core stores from sandboxed plugins.
 */
export class TypedEventBus<Events extends Record<string, unknown>> {
  private readonly listeners = new Map<keyof Events, Set<Listener<unknown>>>();

  /**
   * Subscribes a callback to a named event channel.
   *
   * @param event - Event channel identifier.
   * @param listener - Callback invoked whenever the event is emitted.
   * @returns Cleanup function that unsubscribes the listener.
   */
  on<K extends keyof Events>(event: K, listener: Listener<Events[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener<unknown>);
    return () => {
      set?.delete(listener as Listener<unknown>);
    };
  }

  /**
   * Emits a payload to every active subscriber on `event`, isolating handler errors.
   *
   * @param event - Event channel identifier.
   * @param payload - Strongly-typed event payload.
   */
  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of Array.from(set)) {
      try {
        (listener as Listener<Events[K]>)(payload);
      } catch (err) {
        console.error(`[EventBus] Listener failed on "${String(event)}":`, err);
      }
    }
  }
}

/** Shared VaultShell runtime event bus singleton. */
export const eventBus = new TypedEventBus<VaultShellEventMap>();
