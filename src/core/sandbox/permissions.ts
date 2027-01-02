import { eventBus } from '../kernel/eventBus';
import type { PluginPermission } from '../types';

/** All recognized Open Vault plugin capability permissions. */
export const ALL_PLUGIN_PERMISSIONS: readonly PluginPermission[] = [
  'vault:read',
  'vault:write',
  'ui:view',
  'ui:notify',
  'theme:css',
  'theme:global',
  'settings:storage',
  'net:fetch',
  'secrets:storage',
  'clipboard:access',
] as const;

/**
 * Error thrown when an External plugin attempts to invoke a host API without the required capability.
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
 * Checks whether an unknown value is a valid {@link PluginPermission}.
 *
 * @param  value
 *         Candidate permission string.
 * @returns `true` if `value` is a recognized capability string.
 */
export function isValidPluginPermission(value: unknown): value is PluginPermission {
  return typeof value === 'string' && (ALL_PLUGIN_PERMISSIONS as readonly string[]).includes(value);
}

/**
 * Enforces that `granted` contains `required`, emitting `plugin:permission-denied`
 * and throwing {@link PluginPermissionError} when unauthorized.
 *
 * @param  pluginId
 *         Active plugin identifier.
 * @param  granted
 *         Set of capabilities explicitly granted by the user.
 * @param  required
 *         Capability required by the invoked host operation.
 * @throws {PluginPermissionError}
 *         When `required` has not been granted to `pluginId`.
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
