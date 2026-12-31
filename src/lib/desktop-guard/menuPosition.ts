/**
 * Clamps a floating context menu's `(x, y)` anchor so the rendered box always
 * fits within the active viewport with a consistent edge padding.
 *
 * @param x - Desired left coordinate in viewport pixels.
 * @param y - Desired top coordinate in viewport pixels.
 * @param menuWidth - Measured or estimated menu width in pixels.
 * @param menuHeight - Measured or estimated menu height in pixels.
 * @param viewportWidth - Current viewport width (`window.innerWidth`).
 * @param viewportHeight - Current viewport height (`window.innerHeight`).
 * @param padding - Minimum margin from viewport edges in pixels (default `8`).
 * @returns Clamped `{ left, top }` coordinates.
 */
export function clampMenuPosition(
  x: number,
  y: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  padding = 8
): { left: number; top: number } {
  const maxLeft = Math.max(padding, viewportWidth - menuWidth - padding);
  const maxTop = Math.max(padding, viewportHeight - menuHeight - padding);
  return {
    left: Math.min(Math.max(padding, x), maxLeft),
    top: Math.min(Math.max(padding, y), maxTop),
  };
}
