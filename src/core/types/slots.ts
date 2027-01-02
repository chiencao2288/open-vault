import type { Component } from 'vue';
import type { OpenTab } from './index';
import type { PluginViewDescriptor } from './plugin';

/**
 * Horizontal alignment region inside the Action Bar or Status Bar.
 */
export type PluginBarAlignment = 'left' | 'center' | 'right';

/**
 * Side of the shell frame where a Dock ribbon action or sidebar panel mounts.
 */
export type SlotSide = 'left' | 'right';

/**
 * Visual emphasis tone for Status Bar entries.
 */
export type StatusBarTone = 'default' | 'muted' | 'accent';

/**
 * Props injected into Built-in Vue components rendered inside a {@link FileViewerSlot}.
 */
export interface FileViewerComponentProps {
  /** Active workspace tab descriptor. */
  tab: OpenTab;
  /** Emits updated text content back to the active tab buffer. */
  onChange: (nextContent: string) => void;
  /** Saves the active tab immediately to disk. */
  onSave: () => void | Promise<void>;
}

/**
 * Registration for Slot 1: File Viewer (`FileViewerSlot`).
 *
 * External plugins register with `priority >= 100` so they naturally override
 * Built-in viewers (`priority: 0..50`) without mutating built-in state.
 */
export interface FileViewerSlot {
  /** Unique slot registration key (`"<pluginId>:<viewId>"`). */
  id: string;
  /** Owning Built-in or External plugin identifier. */
  pluginId: string;
  /** Human-readable name of the owning plugin. */
  pluginName: string;
  /** Display label for this file viewer. */
  label: string;
  /** Normalized file extensions handled by this viewer (e.g. `['.md', '.markdown']`). */
  extensions: string[];
  /** Optional custom predicate for advanced file matching (used by Built-in viewers). */
  matcher?: (tab: OpenTab) => boolean;
  /** Viewer resolution priority (`0..50` Built-in, `>= 100` External). */
  priority: number;
  /** Built-in Vue component renderer (mutually exclusive with `sandboxView`). */
  component?: Component;
  /** Sandboxed HTML/CSS/JS descriptor for External plugins. */
  sandboxView?: PluginViewDescriptor;
  /** Plugin-local view identifier used for `postMessage` routing. */
  viewId?: string;
}

/**
 * Registration for Slot 2: Virtual Tab (`VirtualTabSlot`).
 *
 * Renders non-file tabs such as the Built-in Embedded Browser or an External plugin
 * dashboard (`vs-view://<pluginId>/<viewId>`).
 */
export interface VirtualTabSlot {
  /** Unique registration key (`"<pluginId>:<viewId>"`). */
  id: string;
  /** Owning Built-in or External plugin identifier. */
  pluginId: string;
  /** Human-readable name of the owning plugin. */
  pluginName: string;
  /** Plugin-local virtual view identifier. */
  viewId: string;
  /** Default tab title when opened. */
  title: string;
  /** Optional Lucide icon component (Built-in) or kebab-case icon name (External). */
  icon?: Component | string;
  /** Built-in Vue component renderer (mutually exclusive with `sandboxView`). */
  component?: Component;
  /** Sandboxed HTML/CSS/JS descriptor for External plugins. */
  sandboxView?: PluginViewDescriptor;
}

/**
 * Registration for Slot 3: Left or Right Dock Sidebar Panel (`SidebarPanelSlot`).
 */
export interface SidebarPanelSlot {
  /** Globally unique panel identifier (e.g. `'builtin.explorer:files'`, `'my-plugin:panel'`). */
  id: string;
  /** Owning Built-in or External plugin identifier. */
  pluginId: string;
  /** Target dock side (`'left'` or `'right'`). */
  side: SlotSide;
  /** Panel display title (or reactive getter for live i18n updates). */
  title: string | (() => string);
  /** Optional Lucide Vue icon component (Built-in). */
  icon?: Component;
  /** Optional Lucide kebab-case icon name (External). */
  iconName?: string;
  /** Fallback text/emoji glyph when no Lucide icon is provided. */
  iconText?: string;
  /** Sort priority within the target dock ribbon (lower renders first). */
  order: number;
  /** Built-in Vue component renderer (mutually exclusive with `sandboxView`). */
  component?: Component;
  /** Sandboxed HTML/CSS/JS descriptor for External plugins. */
  sandboxView?: PluginViewDescriptor;
}

/**
 * Registration for Slot 4: Dock Ribbon Action Button (`RibbonActionSlot`).
 */
export interface RibbonActionSlot {
  /** Globally unique action identifier (`"<pluginId>:<actionId>"`). */
  id: string;
  /** Owning Built-in or External plugin identifier. */
  pluginId: string;
  /** Target dock side (`'left'` or `'right'`). */
  side: SlotSide;
  /** Tooltip / aria-label text (or reactive getter for live i18n updates). */
  label: string | (() => string);
  /** Optional Lucide Vue icon component (Built-in). */
  icon?: Component;
  /** Optional Lucide kebab-case icon name (External). */
  iconName?: string;
  /** Fallback text/emoji glyph. */
  iconText?: string;
  /** Sort priority within the ribbon (lower renders first). */
  order: number;
  /** Optional active highlight getter or boolean. */
  active?: boolean | (() => boolean);
  /** Click handler invoked when the user activates this ribbon button. */
  onClick: () => void | Promise<void>;
}

/**
 * Registration for Slot 5: Workspace Action Bar Item (`ActionBarSlot`).
 *
 * Supports both simple declarative buttons (External or Built-in) and custom Vue
 * components (e.g. `builtin.markdown` mounting its `Write | Split | Read` switcher).
 */
export interface ActionBarSlot {
  /** Globally unique action bar entry identifier (`"<pluginId>:<itemId>"`). */
  id: string;
  /** Owning Built-in or External plugin identifier. */
  pluginId: string;
  /** Alignment zone inside the Action Bar (`'left' | 'center' | 'right'`). */
  align: PluginBarAlignment;
  /** Sort priority within the alignment zone (lower renders first). */
  priority: number;
  /** Optional list of file extensions that activate this entry. */
  extensions?: string[];
  /** Optional dynamic predicate evaluated against the active tab. */
  when?: (tab: OpenTab | null) => boolean;
  /** Custom Vue component rendered directly in the Action Bar (Built-in). */
  component?: Component;
  /** Declarative button label (used when `component` is omitted). */
  label?: string;
  /** Declarative button tooltip. */
  title?: string;
  /** Declarative button active highlight. */
  active?: boolean;
  /** Declarative button disabled state. */
  disabled?: boolean;
  /** Declarative button short glyph/text icon. */
  iconText?: string;
  /** Declarative button click handler. */
  onClick?: () => void | Promise<void>;
}

/**
 * Registration for Slot 6: Workspace Status Bar Item (`StatusBarSlot`).
 */
export interface StatusBarSlot {
  /** Globally unique status bar entry identifier (`"<pluginId>:<itemId>"`). */
  id: string;
  /** Owning Built-in or External plugin identifier. */
  pluginId: string;
  /** Alignment zone inside the Status Bar (`'left' | 'center' | 'right'`). */
  align: PluginBarAlignment;
  /** Sort priority within the alignment zone (lower renders first). */
  priority: number;
  /** Display label or reactive getter returning the current text. */
  label: string | (() => string);
  /** Optional tooltip text or reactive getter. */
  title?: string | (() => string);
  /** Optional visibility predicate evaluated reactively. */
  visible?: () => boolean;
  /** Optional short glyph/text icon prefix. */
  iconText?: string;
  /** Visual emphasis tone (`'default'`, `'muted'`, or `'accent'`). */
  tone?: StatusBarTone | (() => StatusBarTone);
  /** Active highlight state. */
  active?: boolean | (() => boolean);
  /** Optional click handler making the status bar item interactive. */
  onClick?: () => void | Promise<void>;
}
