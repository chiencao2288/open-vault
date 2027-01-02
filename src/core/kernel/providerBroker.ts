import { ref } from 'vue';
import type {
  Disposable,
  ExportedProviderDescriptor,
  ProviderBindingMap,
  ProviderRegistration,
  ProviderRequestDeclaration,
} from '../types';
import { eventBus } from './eventBus';

interface RegisteredProviderEntry extends ExportedProviderDescriptor {
  invoke: (methodName: string, payload: unknown) => Promise<unknown>;
  activeRejectors: Set<(err: Error) => void>;
}

function safeClone<T>(value: T): T {
  if (value === undefined || value === null) return value;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      return JSON.parse(JSON.stringify(value)) as T;
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Shared Capability Provider Broker connecting exporter plugins (Built-in or External)
 * with consumer plugins strictly through user-approved slot bindings.
 *
 * All request payloads and responses are structured-cloned so consumers can never
 * read a provider's internal closures, memory, or API secrets.
 */
export class ProviderBroker {
  private readonly providers = new Map<string, RegisteredProviderEntry>();
  private readonly consumerRequests = new Map<string, Map<string, ProviderRequestDeclaration>>();

  /** Reactive catalog of active exported providers for Settings & Install UI dropdowns. */
  readonly exportedProviders = ref<ExportedProviderDescriptor[]>([]);

  /** Reactive binding table: `consumerPluginId -> { [requestSlot]: providerKey | null }`. */
  readonly bindings = ref<ProviderBindingMap>({});

  private syncExportedRef(): void {
    this.exportedProviders.value = Array.from(this.providers.values())
      .map((entry) => ({
        providerKey: entry.providerKey,
        ownerPluginId: entry.ownerPluginId,
        ownerName: entry.ownerName,
        providerId: entry.providerId,
        label: entry.label,
        description: entry.description,
        methods: [...entry.methods],
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'vi'));
  }

  /**
   * Registers a shared Provider exported by an active Built-in or External plugin.
   *
   * @param  reg
   *         Provider metadata and async method invoker.
   * @returns Disposable handle unregistering this Provider and aborting in-flight calls.
   */
  registerProvider(reg: ProviderRegistration): Disposable {
    const providerKey = `${reg.ownerPluginId}:${reg.providerId}`;
    this.unregisterProviderKey(providerKey);

    const entry: RegisteredProviderEntry = {
      providerKey,
      ownerPluginId: reg.ownerPluginId,
      ownerName: reg.ownerName,
      providerId: reg.providerId,
      label: reg.label,
      description: reg.description,
      methods: [...reg.methods],
      invoke: reg.invoke,
      activeRejectors: new Set(),
    };

    this.providers.set(providerKey, entry);
    this.syncExportedRef();
    eventBus.emit('provider:changed', { providerId: reg.providerId });

    return {
      dispose: () => this.unregisterProviderKey(providerKey),
    };
  }

  /**
   * Unregisters a single provider by composite key and rejects any in-flight calls.
   *
   * @param  providerKey
   *         Composite provider key (`"${ownerPluginId}:${providerId}"`).
   */
  unregisterProviderKey(providerKey: string): void {
    const existing = this.providers.get(providerKey);
    if (!existing) return;
    this.providers.delete(providerKey);
    for (const rejectCall of Array.from(existing.activeRejectors)) {
      rejectCall(new Error(`Provider "${existing.label}" was deactivated during the call.`));
    }
    existing.activeRejectors.clear();
    this.syncExportedRef();
    eventBus.emit('provider:changed', { providerId: existing.providerId });
  }

  /**
   * Unregisters every Provider exported by `ownerPluginId` and clears its consumer request registry.
   *
   * @param  ownerPluginId
   *         Plugin identifier being deactivated or uninstalled.
   */
  unregisterByPlugin(ownerPluginId: string): void {
    const keysToRemove: string[] = [];
    for (const [key, entry] of this.providers.entries()) {
      if (entry.ownerPluginId === ownerPluginId) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      this.unregisterProviderKey(key);
    }
    this.consumerRequests.delete(ownerPluginId);
  }

  /**
   * Declares the requested provider slots authorized for a consumer plugin.
   *
   * @param  consumerPluginId
   *         Consumer plugin identifier.
   * @param  requests
   *         Array of {@link ProviderRequestDeclaration} items from the plugin manifest or Built-in definition.
   */
  registerConsumerRequests(
    consumerPluginId: string,
    requests: ProviderRequestDeclaration[]
  ): void {
    const slotMap = new Map<string, ProviderRequestDeclaration>();
    for (const req of requests) {
      slotMap.set(req.slot, req);
    }
    this.consumerRequests.set(consumerPluginId, slotMap);
  }

  /**
   * Lists all currently active exported Providers, optionally filtered by `providerId`.
   *
   * @param  providerId
   *         Optional well-known provider contract identifier (e.g. `'ai.chat'`).
   * @returns Matching active {@link ExportedProviderDescriptor} entries.
   */
  listExportedProviders(providerId?: string): ExportedProviderDescriptor[] {
    if (!providerId) return [...this.exportedProviders.value];
    return this.exportedProviders.value.filter((p) => p.providerId === providerId);
  }

  /**
   * Binds a consumer plugin's request slot to a specific exported Provider key (or `null` to unbind).
   *
   * @param  consumerPluginId
   *         Consumer plugin identifier.
   * @param  slot
   *         Local slot key declared under `manifest.providers.request`.
   * @param  providerKey
   *         Target composite key (`"${ownerPluginId}:${providerId}"`), or `null` to disconnect.
   */
  setBinding(consumerPluginId: string, slot: string, providerKey: string | null): void {
    const current = this.bindings.value[consumerPluginId] ?? {};
    this.bindings.value = {
      ...this.bindings.value,
      [consumerPluginId]: {
        ...current,
        [slot]: providerKey || null,
      },
    };
  }

  /**
   * Replaces all slot bindings for a consumer plugin at once.
   *
   * @param  consumerPluginId
   *         Consumer plugin identifier.
   * @param  slotMap
   *         Map of `requestSlot -> providerKey | null`.
   */
  setPluginBindings(consumerPluginId: string, slotMap: Record<string, string | null>): void {
    this.bindings.value = {
      ...this.bindings.value,
      [consumerPluginId]: { ...slotMap },
    };
  }

  /**
   * Removes persisted bindings for an uninstalled plugin.
   *
   * @param  consumerPluginId
   *         Plugin identifier being uninstalled.
   */
  deletePluginBindings(consumerPluginId: string): void {
    const next = { ...this.bindings.value };
    delete next[consumerPluginId];
    this.bindings.value = next;
  }

  /**
   * Hydrates the entire binding table from `.vaultshell/config.json`.
   *
   * @param  snapshot
   *         Persisted {@link ProviderBindingMap}.
   */
  hydrateBindings(snapshot: ProviderBindingMap): void {
    const clean: ProviderBindingMap = {};
    for (const [pluginId, slots] of Object.entries(snapshot || {})) {
      if (slots && typeof slots === 'object') {
        clean[pluginId] = { ...slots };
      }
    }
    this.bindings.value = clean;
  }

  /**
   * Reads the currently bound `providerKey` for a consumer plugin's request slot.
   *
   * @param  consumerPluginId
   *         Consumer plugin identifier.
   * @param  slot
   *         Local request slot key.
   * @returns Bound composite `providerKey`, or `null` if unbound.
   */
  getBinding(consumerPluginId: string, slot: string): string | null {
    return this.bindings.value[consumerPluginId]?.[slot] ?? null;
  }

  /**
   * Returns a cloned snapshot of all bindings for a single consumer plugin.
   *
   * @param  consumerPluginId
   *         Consumer plugin identifier.
   * @returns Cloned slot-to-providerKey map.
   */
  getPluginBindings(consumerPluginId: string): Record<string, string | null> {
    return { ...(this.bindings.value[consumerPluginId] ?? {}) };
  }

  /**
   * Invokes a method on a shared Provider bound to the calling plugin's requested slot.
   *
   * Arguments and return values are structured-cloned so the consumer never gains
   * direct reference access to the provider's internal state or secrets.
   *
   * @param  callerPluginId
   *         Authenticated identifier of the plugin requesting the call.
   * @param  requestSlot
   *         Local slot key declared under `manifest.providers.request`.
   * @param  methodName
   *         Public method name exposed by the target Provider.
   * @param  payload
   *         Serializable argument payload forwarded to the Provider handler.
   * @returns A promise resolving with the cloned result returned by the Provider.
   * @throws {Error}
   *         If `requestSlot` was not declared or no active Provider is bound.
   */
  async callProvider<T = unknown>(
    callerPluginId: string,
    requestSlot: string,
    methodName: string,
    payload?: unknown
  ): Promise<T> {
    const declaredSlots = this.consumerRequests.get(callerPluginId);
    const reqDecl = declaredSlots?.get(requestSlot);
    if (!reqDecl) {
      throw new Error(
        `Plugin "${callerPluginId}" attempted to call undeclared provider slot "${requestSlot}".`
      );
    }

    const boundKey = this.getBinding(callerPluginId, requestSlot);
    if (!boundKey) {
      throw new Error(
        `No provider is connected to slot "${requestSlot}" (${reqDecl.providerId}) for "${callerPluginId}".`
      );
    }

    const target = this.providers.get(boundKey);
    if (!target) {
      throw new Error(
        `Bound provider "${boundKey}" for slot "${requestSlot}" is not currently active.`
      );
    }

    if (target.providerId !== reqDecl.providerId) {
      throw new Error(
        `Provider "${boundKey}" exports "${target.providerId}", not required "${reqDecl.providerId}".`
      );
    }

    if (target.methods.length > 0 && !target.methods.includes(methodName)) {
      throw new Error(
        `Provider "${target.label}" does not expose method "${methodName}".`
      );
    }

    const clonedPayload = safeClone(payload);

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const onAbort = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      target.activeRejectors.add(onAbort);

      Promise.resolve(target.invoke(methodName, clonedPayload))
        .then((res) => {
          target.activeRejectors.delete(onAbort);
          if (settled) return;
          settled = true;
          resolve(safeClone(res) as T);
        })
        .catch((err) => {
          target.activeRejectors.delete(onAbort);
          if (settled) return;
          settled = true;
          reject(err instanceof Error ? err : new Error(String(err)));
        });
    });
  }

  /**
   * Invokes `methodName` on the first currently active Provider exporting `providerId`.
   *
   * Intended exclusively for trusted in-process Core and Built-in callers (never exposed
   * to sandboxed external plugins via `ctx.providers`) to query optional capabilities
   * without requiring an explicit per-plugin Settings slot binding.
   *
   * @param  providerId
   *         Well-known exported Provider contract identifier (e.g. `'web.browser'`).
   * @param  methodName
   *         Public method name exposed by the target Provider.
   * @param  payload
   *         Optional serializable argument payload structured-cloned before invocation.
   * @returns A discriminated union `{ handled: true, result }` when an active matching
   *          Provider handled the call, or `{ handled: false }` when none is active.
   */
  async invokeFirstExported<T = unknown>(
    providerId: string,
    methodName: string,
    payload?: unknown
  ): Promise<{ handled: true; result: T } | { handled: false }> {
    let target: RegisteredProviderEntry | undefined;
    for (const entry of this.providers.values()) {
      if (
        entry.providerId === providerId &&
        (entry.methods.length === 0 || entry.methods.includes(methodName))
      ) {
        target = entry;
        break;
      }
    }

    if (!target) {
      return { handled: false };
    }

    const clonedPayload = safeClone(payload);

    return new Promise<{ handled: true; result: T }>((resolve, reject) => {
      let settled = false;
      const onAbort = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      target.activeRejectors.add(onAbort);

      Promise.resolve(target.invoke(methodName, clonedPayload))
        .then((res) => {
          target.activeRejectors.delete(onAbort);
          if (settled) return;
          settled = true;
          resolve({ handled: true, result: safeClone(res) as T });
        })
        .catch((err) => {
          target.activeRejectors.delete(onAbort);
          if (settled) return;
          settled = true;
          reject(err instanceof Error ? err : new Error(String(err)));
        });
    });
  }

  /** Clears all active providers and consumer request declarations (e.g. on Vault close). */
  clearAll(): void {
    for (const key of Array.from(this.providers.keys())) {
      this.unregisterProviderKey(key);
    }
    this.consumerRequests.clear();
    this.bindings.value = {};
  }
}

/** Shared Micro-Kernel Provider Broker singleton. */
export const providerBroker = new ProviderBroker();
