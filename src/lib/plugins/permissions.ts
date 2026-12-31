import type { PluginPermission } from '../../types';
import { eventBus } from '../event-bus/eventBus';

/** All recognized VaultShell plugin capability permissions. */
export const ALL_PLUGIN_PERMISSIONS: readonly PluginPermission[] = [
  'vault:read',
  'vault:write',
  'ui:view',
  'ui:notify',
  'theme:css',
  'theme:global',
  'settings:storage',
  'net:fetch',
] as const;

/**
 * Error thrown when a plugin attempts to invoke a host API without the required permission.
 */
export class PluginPermissionError extends Error {
  readonly pluginId: string;
  readonly permission: PluginPermission;

  constructor(pluginId: string, permission: PluginPermission) {
    super(`Plugin "${pluginId}" attempted "${permission}" without permission.`);
    this.name = 'PluginPermissionError';
    this.pluginId = pluginId;
    this.permission = permission;
  }
}

/**
 * Checks whether a value is a valid {@link PluginPermission}.
 *
 * @param value - Unknown input value.
 * @returns `true` if `value` is a recognized permission string.
 */
export function isValidPluginPermission(value: unknown): value is PluginPermission {
  return typeof value === 'string' && (ALL_PLUGIN_PERMISSIONS as readonly string[]).includes(value);
}

/**
 * Enforces that `granted` contains `required`, emitting a `plugin:permission-denied`
 * event and throwing {@link PluginPermissionError} when unauthorized.
 *
 * @param pluginId - Active plugin identifier.
 * @param granted - Granted permission set for the plugin.
 * @param required - Capability required by the invoked host API.
 * @throws {PluginPermissionError} When the capability has not been granted.
 */
export function assertPluginPermission(
  pluginId: string,
  granted: ReadonlySet<PluginPermission>,
  required: PluginPermission
): void {
  if (!granted.has(required)) {
    eventBus.emit('plugin:permission-denied', { pluginId, permission: required });
    throw new PluginPermissionError(pluginId, required);
  }
}
