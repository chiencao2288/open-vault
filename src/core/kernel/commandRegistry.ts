import { ref } from 'vue';
import { isEditableElement } from '../platform/desktopGuard';
import type { CommandItem, Disposable } from '../types';

const SHORTCUT_OVERRIDES_STORAGE_KEY = 'openvault:shortcutOverrides';

/**
 * Parsed keyboard shortcut descriptor used to match `KeyboardEvent` instances.
 */
export interface ParsedShortcut {
  mod: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

const KEY_ALIASES: Record<string, string> = {
  space: ' ',
  spacebar: ' ',
  esc: 'escape',
  return: 'enter',
  del: 'delete',
  plus: '+',
  minus: '-',
  up: 'arrowup',
  down: 'arrowdown',
  left: 'arrowleft',
  right: 'arrowright',
};

function normalizeKeyToken(raw: string): string {
  const lower = raw.trim().toLowerCase();
  return KEY_ALIASES[lower] ?? lower;
}

function codeToShortcutKey(code?: string): string | null {
  if (!code) return null;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  switch (code) {
    case 'Space':
      return ' ';
    case 'Comma':
      return ',';
    case 'Period':
      return '.';
    case 'Slash':
      return '/';
    case 'Backslash':
      return '\\';
    case 'Minus':
      return '-';
    case 'Equal':
      return '=';
    case 'BracketLeft':
      return '[';
    case 'BracketRight':
      return ']';
    case 'Semicolon':
      return ';';
    case 'Quote':
      return "'";
    case 'Backquote':
      return '`';
    default:
      return null;
  }
}

function displayKeyFromParsed(key: string): string {
  if (key === ' ') return 'Space';
  if (key === '+') return 'Plus';
  if (key === 'arrowup') return 'ArrowUp';
  if (key === 'arrowdown') return 'ArrowDown';
  if (key === 'arrowleft') return 'ArrowLeft';
  if (key === 'arrowright') return 'ArrowRight';
  if (key.length === 1) return key.toUpperCase();
  return key[0].toUpperCase() + key.slice(1);
}

/**
 * Splits a shortcut string on `+` while preserving a trailing or standalone `+` key
 * (such as `'Ctrl++'` or `'Ctrl+Shift++'`).
 */
function splitShortcutTokens(shortcut: string): string[] {
  const trimmed = shortcut.trim();
  if (!trimmed) return [];
  if (trimmed === '+') return ['+'];

  const tokens: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '+') {
      if (current.trim()) {
        tokens.push(current.trim());
        current = '';
      } else if (i === trimmed.length - 1 || trimmed[i + 1] === ' ') {
        tokens.push('+');
      }
    } else {
      current += ch;
    }
  }
  if (current.trim()) {
    tokens.push(current.trim());
  }
  return tokens;
}

/**
 * Parses a human-readable shortcut string (e.g. `'Ctrl+Shift+M'`, `'Mod+K'`, `'Alt+Space'`,
 * `'Ctrl++'`) into normalized modifier flags and a lowercased key token.
 *
 * @param  shortcut
 *         Shortcut string declared by a Core, Built-in, or External command.
 * @returns Parsed shortcut descriptor, or `null` if invalid or empty.
 */
export function parseShortcutString(shortcut?: string): ParsedShortcut | null {
  if (!shortcut || !shortcut.trim()) return null;
  const parts = splitShortcutTokens(shortcut).map((p) => p.toLowerCase());
  if (parts.length === 0) return null;

  let mod = false;
  let shift = false;
  let alt = false;
  let key = '';

  for (const part of parts) {
    if (part === 'ctrl' || part === 'cmd' || part === 'meta' || part === 'mod' || part === 'ctrl/cmd') {
      mod = true;
    } else if (part === 'shift') {
      shift = true;
    } else if (part === 'alt' || part === 'option') {
      alt = true;
    } else {
      key = normalizeKeyToken(part);
    }
  }

  if (!key) return null;
  return { mod, shift, alt, key };
}

/**
 * Canonicalizes a valid shortcut string into deterministic modifier ordering
 * (`Ctrl+Alt+Shift+<Key>`) so persisted overrides and conflict checks stay consistent.
 *
 * @param  shortcut
 *         Raw shortcut string.
 * @returns Canonicalized shortcut string, or trimmed input if empty/unparseable.
 */
export function normalizeShortcutString(shortcut: string): string {
  const trimmed = shortcut.trim();
  if (!trimmed) return '';
  const parsed = parseShortcutString(trimmed);
  if (!parsed) return trimmed;

  const tokens: string[] = [];
  if (parsed.mod) tokens.push('Ctrl');
  if (parsed.alt) tokens.push('Alt');
  if (parsed.shift) tokens.push('Shift');
  tokens.push(displayKeyFromParsed(parsed.key));
  return tokens.join('+');
}

/**
 * Formats a DOM `KeyboardEvent` into a canonical Open Vault shortcut string
 * (e.g. `'Ctrl+Shift+P'`, `'Ctrl+,'`, `'Ctrl+Plus'`), returning `null` if only modifier keys
 * were pressed or if the shortcut lacks a primary modifier (`Ctrl`/`Cmd`/`Alt`) or function key.
 *
 * @param  event
 *         Keyboard event captured while recording a custom keybinding.
 * @returns Formatted canonical shortcut string, or `null` if incomplete/invalid.
 */
export function formatKeyboardEventShortcut(event: KeyboardEvent): string | null {
  const rawKey = event.key === ' ' ? ' ' : (event.key || '').trim();
  const lower = rawKey.toLowerCase();
  if (['control', 'meta', 'shift', 'alt', 'unidentified'].includes(lower)) {
    return null;
  }

  let effectiveKey = lower;
  if (!effectiveKey || effectiveKey === 'dead' || (event.altKey && rawKey.length === 1 && rawKey.charCodeAt(0) > 127)) {
    const fallback = codeToShortcutKey(event.code);
    if (!fallback) return null;
    effectiveKey = fallback;
  } else {
    effectiveKey = normalizeKeyToken(effectiveKey);
  }

  const isFnKey = /^f([1-9]|1[0-2])$/i.test(effectiveKey);
  const hasPrimaryModifier = event.ctrlKey || event.metaKey || event.altKey;
  if (!hasPrimaryModifier && !isFnKey) {
    return null;
  }

  const tokens: string[] = [];
  if (event.ctrlKey || event.metaKey) tokens.push('Ctrl');
  if (event.altKey) tokens.push('Alt');
  if (event.shiftKey) tokens.push('Shift');
  tokens.push(displayKeyFromParsed(effectiveKey));

  return tokens.join('+');
}

/**
 * Resolves a command's dynamic or static title/category string.
 *
 * @param  value
 *         String or zero-arg getter function.
 * @returns Resolved string value.
 */
export function resolveCommandText(value: string | (() => string)): string {
  return typeof value === 'function' ? value() : value;
}

/**
 * Loads user-customized keyboard shortcut overrides from `localStorage`.
 *
 * @returns Normalized `commandId -> shortcutString` map.
 */
export function loadLocalShortcutOverrides(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(SHORTCUT_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

/**
 * Saves user-customized keyboard shortcut overrides to `localStorage`.
 *
 * @param  overrides
 *         Normalized `commandId -> shortcutString` map.
 */
export function saveLocalShortcutOverrides(overrides: Record<string, string>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SHORTCUT_OVERRIDES_STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Unified Micro-Kernel Command Registry managing Core, Built-in, and External plugin commands,
 * user-customizable shortcut overrides, and global shortcut dispatch.
 */
export class CommandRegistry {
  readonly commands = ref<CommandItem[]>([]);
  readonly shortcutOverrides = ref<Record<string, string>>(loadLocalShortcutOverrides());
  /** True while the Settings shortcut recorder is actively capturing a key combination. */
  readonly isRecordingShortcut = ref<boolean>(false);

  /**
   * Replaces active custom shortcut overrides (`commandId -> shortcutString`, `""` disables).
   *
   * @param  overrides
   *         Map of command IDs to custom shortcut strings.
   */
  setShortcutOverrides(overrides: Record<string, string>): void {
    const clean: Record<string, string> = {};
    for (const [id, val] of Object.entries(overrides || {})) {
      if (typeof val === 'string') {
        clean[id] = val.trim() ? normalizeShortcutString(val) : '';
      }
    }
    this.shortcutOverrides.value = clean;
    saveLocalShortcutOverrides(clean);
  }

  /**
   * Sets, clears (`""`), or resets (`null`) a single command's custom shortcut override.
   *
   * @param  commandId
   *         Target command identifier.
   * @param  shortcut
   *         Custom shortcut string, `""` to unbind, or `null` to restore default.
   */
  setCommandShortcut(commandId: string, shortcut: string | null): void {
    const next = { ...this.shortcutOverrides.value };
    if (shortcut === null) {
      delete next[commandId];
    } else {
      next[commandId] = shortcut.trim() ? normalizeShortcutString(shortcut) : '';
    }
    this.shortcutOverrides.value = next;
    saveLocalShortcutOverrides(next);
  }

  /** Clears all custom shortcut overrides, restoring default bindings across all commands. */
  resetShortcutOverrides(): void {
    this.shortcutOverrides.value = {};
    saveLocalShortcutOverrides({});
  }

  /**
   * Finds registered commands whose effective shortcut conflicts with `shortcut`
   * using parsed modifier/key equivalence (e.g. `'Mod+K'` matches `'Ctrl+K'`).
   *
   * @param  shortcut
   *         Candidate shortcut string to check.
   * @param  excludeCommandId
   *         Optional command ID to omit from conflict results.
   * @returns Array of conflicting {@link CommandItem} entries.
   */
  findConflictingCommands(shortcut: string, excludeCommandId?: string): CommandItem[] {
    const target = parseShortcutString(shortcut);
    if (!target) return [];
    const conflicts: CommandItem[] = [];
    for (const cmd of this.commands.value) {
      if (excludeCommandId && cmd.id === excludeCommandId) continue;
      const effective = this.getEffectiveShortcut(cmd);
      const parsed = parseShortcutString(effective);
      if (
        parsed &&
        parsed.mod === target.mod &&
        parsed.shift === target.shift &&
        parsed.alt === target.alt &&
        parsed.key === target.key
      ) {
        conflicts.push(cmd);
      }
    }
    return conflicts;
  }

  /**
   * Resolves the effective shortcut for a command after applying user overrides.
   *
   * @param  cmd
   *         Target command item.
   * @returns Effective shortcut string, or `undefined` if unbound/disabled.
   */
  getEffectiveShortcut(cmd: CommandItem): string | undefined {
    if (Object.prototype.hasOwnProperty.call(this.shortcutOverrides.value, cmd.id)) {
      const custom = this.shortcutOverrides.value[cmd.id];
      return custom ? custom : undefined;
    }
    return cmd.shortcut || undefined;
  }

  /**
   * Registers (or updates) a command in the global palette and shortcut table.
   *
   * @param  cmd
   *         Command descriptor including optional `shortcut`.
   * @returns Disposable handle unregistering this command.
   */
  register(cmd: CommandItem): Disposable {
    const next = this.commands.value.filter((c) => c.id !== cmd.id);
    next.push(cmd);
    this.commands.value = next;
    return {
      dispose: () => {
        this.commands.value = this.commands.value.filter((c) => c.id !== cmd.id);
      },
    };
  }

  /**
   * Removes every command registered by `source` (Built-in or External plugin ID).
   *
   * @param  source
   *         Command origin identifier.
   */
  unregisterBySource(source: string): void {
    this.commands.value = this.commands.value.filter((c) => c.source !== source);
  }

  /**
   * Finds a registered command by its globally unique ID.
   *
   * @param  id
   *         Command identifier.
   * @returns Matching {@link CommandItem} or `undefined`.
   */
  get(id: string): CommandItem | undefined {
    return this.commands.value.find((c) => c.id === id);
  }

  /**
   * Matches a `KeyboardEvent` against all registered commands using effective shortcuts
   * and executes the first matching command.
   *
   * @param  event
   *         DOM `KeyboardEvent` captured at the window level.
   * @returns `true` if a command matched and was invoked, `false` otherwise.
   */
  matchAndRunShortcut(event: KeyboardEvent): boolean {
    if (this.isRecordingShortcut.value) return false;
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return false;

    const eventMod = event.ctrlKey || event.metaKey;
    const rawKey = (event.key || '').toLowerCase();
    const eventKey = rawKey ? normalizeKeyToken(rawKey) : '';
    const fallbackCodeKey = codeToShortcutKey(event.code);

    if (
      (!eventKey && !fallbackCodeKey) ||
      eventKey === 'control' ||
      eventKey === 'meta' ||
      eventKey === 'shift' ||
      eventKey === 'alt'
    ) {
      return false;
    }

    // Inside editable fields (<input>, <textarea>, [contenteditable]), prevent non-Ctrl/Meta
    // and AltGr (Ctrl+Alt) combinations from hijacking normal text entry.
    const inEditable = isEditableElement(event.target);
    if (inEditable && (!eventMod || (event.ctrlKey && event.altKey))) {
      return false;
    }

    for (const cmd of this.commands.value) {
      const effectiveShortcut = this.getEffectiveShortcut(cmd);
      if (!effectiveShortcut) continue;
      const parsed = parseShortcutString(effectiveShortcut);
      if (!parsed) continue;
      if (parsed.mod !== eventMod || parsed.shift !== event.shiftKey || parsed.alt !== event.altKey) {
        continue;
      }

      const keyMatches =
        parsed.key === eventKey ||
        (fallbackCodeKey !== null && parsed.key === fallbackCodeKey);

      if (keyMatches) {
        event.preventDefault();
        void cmd.run();
        return true;
      }
    }
    return false;
  }

  /** Clears all registered commands (used on full teardown). */
  clearAll(): void {
    this.commands.value = [];
  }
}

/** Shared Micro-Kernel Command Registry singleton. */
export const commandRegistry = new CommandRegistry();
