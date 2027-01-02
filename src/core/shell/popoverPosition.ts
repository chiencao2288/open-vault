/**
 * Anchor rectangle representing a trigger element in viewport coordinates.
 */
export interface PopoverAnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Input parameters for {@link computeDropdownPosition}.
 */
export interface DropdownPositionInput {
  anchor: PopoverAnchorRect;
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  preferredPlacement?: 'down' | 'up';
  gap?: number;
  padding?: number;
  maxMenuHeight?: number;
}

/**
 * Computed viewport-clamped CSS coordinates and placement for a floating dropdown menu.
 */
export interface DropdownPositionResult {
  left: number;
  top: number;
  minWidth: number;
  maxHeight: number;
  placement: 'down' | 'up';
}

/**
 * Computes viewport-clamped fixed coordinates for a dropdown listbox anchored to a trigger button.
 *
 * Automatically flips between `'down'` and `'up'` placement when the preferred side lacks room,
 * clamps horizontal alignment within `padding` of viewport edges, and caps `maxHeight` so the
 * listbox remains scrollable inside tight viewports.
 *
 * @param  input
 *         Anchor rect, menu dimensions, viewport bounds, and placement preferences.
 * @returns Viewport-safe coordinates, minimum width, max height, and resolved placement.
 */
export function computeDropdownPosition(input: DropdownPositionInput): DropdownPositionResult {
  const gap = input.gap ?? 6;
  const padding = input.padding ?? 8;
  const maxMenuHeight = input.maxMenuHeight ?? 240;
  const preferred = input.preferredPlacement ?? 'down';

  const spaceBelow = Math.max(0, input.viewportHeight - input.anchor.bottom - gap - padding);
  const spaceAbove = Math.max(0, input.anchor.top - gap - padding);
  const desiredHeight = Math.min(Math.max(input.menuHeight, 44), maxMenuHeight);

  let placement: 'down' | 'up' = preferred;
  if (preferred === 'down' && spaceBelow < desiredHeight && spaceAbove > spaceBelow) {
    placement = 'up';
  } else if (preferred === 'up' && spaceAbove < desiredHeight && spaceBelow > spaceAbove) {
    placement = 'down';
  }

  const availableVertical = placement === 'down' ? spaceBelow : spaceAbove;
  const maxHeight = Math.max(88, Math.min(maxMenuHeight, availableVertical));
  const effectiveHeight = Math.min(desiredHeight, maxHeight);

  let top =
    placement === 'down'
      ? input.anchor.bottom + gap
      : input.anchor.top - gap - effectiveHeight;

  const maxTop = Math.max(padding, input.viewportHeight - effectiveHeight - padding);
  top = Math.min(Math.max(padding, top), maxTop);

  const effectiveWidth = Math.max(input.anchor.width, input.menuWidth);
  // Right-align with trigger by default (keeps right-side settings dropdowns crisp), then clamp.
  let left = input.anchor.right - effectiveWidth;
  const maxLeft = Math.max(padding, input.viewportWidth - effectiveWidth - padding);
  left = Math.min(Math.max(padding, left), maxLeft);

  return {
    left: Math.round(left),
    top: Math.round(top),
    minWidth: Math.round(input.anchor.width),
    maxHeight: Math.round(maxHeight),
    placement,
  };
}
