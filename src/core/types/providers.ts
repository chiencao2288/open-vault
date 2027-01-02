/**
 * Provider contract exported by a plugin inside `manifest.json`.
 */
export interface ProviderExportDeclaration {
  /** Well-known provider contract identifier (e.g. `'ai.chat'`, `'crypto.signer'`). */
  id: string;
  /** Human-readable provider display name shown in user dropdowns. */
  label: string;
  /** Optional brief description of capabilities provided. */
  description?: string;
  /** Optional list of public method names exposed on this provider. */
  methods?: string[];
}

/**
 * Provider dependency slot declared by a consumer plugin inside `manifest.json`.
 */
export interface ProviderRequestDeclaration {
  /** Local slot key referenced by `ctx.providers.call(slot, method, payload)`. */
  slot: string;
  /** Required provider contract identifier to match against active exporters (e.g. `'ai.chat'`). */
  providerId: string;
  /** Human-readable label shown in Settings and the install confirmation dialog. */
  label: string;
  /** Optional description explaining how the consumer uses this provider. */
  description?: string;
  /** Whether a bound provider is required for core plugin functionality. */
  required?: boolean;
}

/**
 * Declarative provider export and request metadata inside `PluginManifest`.
 */
export interface ManifestProvidersConfig {
  /** Providers implemented and exported by this plugin. */
  export?: ProviderExportDeclaration[];
  /** Provider slots consumed by this plugin and bound by the user. */
  request?: ProviderRequestDeclaration[];
}

/**
 * Descriptor of an active, callable Provider registered in the {@link ProviderBroker}.
 */
export interface ExportedProviderDescriptor {
  /** Globally unique composite key (`"${ownerPluginId}:${providerId}"`). */
  providerKey: string;
  /** Identifier of the Built-in or External plugin owning this provider. */
  ownerPluginId: string;
  /** Human-readable name of the owning plugin. */
  ownerName: string;
  /** Well-known provider contract identifier (e.g. `'ai.chat'`). */
  providerId: string;
  /** Human-readable label shown in provider binding dropdowns. */
  label: string;
  /** Optional provider description. */
  description?: string;
  /** Publicly callable method names. */
  methods: string[];
}

/**
 * Method handler dictionary registered by a Built-in provider implementation.
 */
export type ProviderHandlerMap = Record<string, (payload: unknown) => Promise<unknown> | unknown>;

/**
 * Runtime registration input accepted by {@link ProviderBroker.registerProvider}.
 */
export interface ProviderRegistration {
  /** Identifier of the plugin exporting this provider. */
  ownerPluginId: string;
  /** Human-readable name of the owning plugin. */
  ownerName: string;
  /** Well-known provider contract identifier (e.g. `'ai.chat'`). */
  providerId: string;
  /** Human-readable display label. */
  label: string;
  /** Optional description. */
  description?: string;
  /** List of public method names. */
  methods: string[];
  /** Async invoker bridging calls to either a Built-in handler or an External sandbox RPC. */
  invoke: (methodName: string, payload: unknown) => Promise<unknown>;
}

/**
 * Persisted map of provider bindings per consumer plugin:
 * `consumerPluginId -> { [requestSlot]: providerKey | null }`.
 */
export type ProviderBindingMap = Record<string, Record<string, string | null>>;
