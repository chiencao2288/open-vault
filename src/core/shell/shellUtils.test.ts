import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isElementVisiblyFocusable,
  prefersReducedMotion,
  resolveNextFocusIndex,
} from './focusTrap';
import { computeDropdownPosition } from './popoverPosition';

test('computeDropdownPosition opens downward when sufficient space exists below', () => {
  const pos = computeDropdownPosition({
    anchor: { left: 400, right: 560, top: 120, bottom: 152, width: 160, height: 32 },
    menuWidth: 180,
    menuHeight: 160,
    viewportWidth: 1280,
    viewportHeight: 800,
    preferredPlacement: 'down',
  });

  assert.equal(pos.placement, 'down');
  assert.equal(pos.top, 158);
  assert.equal(pos.left, 380);
  assert.equal(pos.minWidth, 160);
});

test('computeDropdownPosition flips upward when near the bottom viewport edge', () => {
  const pos = computeDropdownPosition({
    anchor: { left: 400, right: 560, top: 720, bottom: 752, width: 160, height: 32 },
    menuWidth: 180,
    menuHeight: 180,
    viewportWidth: 1280,
    viewportHeight: 800,
    preferredPlacement: 'down',
  });

  assert.equal(pos.placement, 'up');
  assert.ok(pos.top + 180 <= 720, `Expected upward menu above trigger, got top=${pos.top}`);
  assert.ok(pos.top >= 8);
});

test('computeDropdownPosition clamps horizontally when trigger is near the left viewport edge', () => {
  const pos = computeDropdownPosition({
    anchor: { left: 12, right: 112, top: 100, bottom: 132, width: 100, height: 32 },
    menuWidth: 260,
    menuHeight: 140,
    viewportWidth: 1280,
    viewportHeight: 800,
  });

  assert.equal(pos.left, 8);
  assert.ok(pos.left + 260 <= 1280 - 8);
});

test('computeDropdownPosition respects preferred upward placement and flips down if top is tight', () => {
  const flipsDown = computeDropdownPosition({
    anchor: { left: 300, right: 440, top: 24, bottom: 56, width: 140, height: 32 },
    menuWidth: 160,
    menuHeight: 160,
    viewportWidth: 1280,
    viewportHeight: 800,
    preferredPlacement: 'up',
  });
  assert.equal(flipsDown.placement, 'down');
  assert.equal(flipsDown.top, 62);
});

test('resolveNextFocusIndex cycles forward and backward cleanly across focusable counts', () => {
  assert.equal(resolveNextFocusIndex(0, 0, false), -1);
  assert.equal(resolveNextFocusIndex(-1, 3, false), 0);
  assert.equal(resolveNextFocusIndex(-1, 3, true), 2);
  assert.equal(resolveNextFocusIndex(2, 3, false), 0);
  assert.equal(resolveNextFocusIndex(0, 3, true), 2);
  assert.equal(resolveNextFocusIndex(1, 3, false), 2);
  assert.equal(resolveNextFocusIndex(1, 3, true), 0);
});

test('isElementVisiblyFocusable excludes disabled, hidden, aria-hidden, and negative tabIndex controls', () => {
  const makeStub = (opts: {
    disabled?: boolean;
    hidden?: boolean;
    ariaHidden?: string | null;
    tabIndex?: number;
    hiddenClass?: boolean;
    hiddenAncestor?: boolean;
  }) =>
    ({
      hasAttribute: (attr: string) =>
        (attr === 'disabled' && Boolean(opts.disabled)) ||
        (attr === 'hidden' && Boolean(opts.hidden)),
      getAttribute: (attr: string) => (attr === 'aria-hidden' ? (opts.ariaHidden ?? null) : null),
      tabIndex: opts.tabIndex ?? 0,
      classList: { contains: (cls: string) => cls === 'hidden' && Boolean(opts.hiddenClass) },
      closest: () => (opts.hiddenAncestor ? {} : null),
    }) as unknown as HTMLElement;

  assert.equal(isElementVisiblyFocusable(makeStub({})), true);
  assert.equal(isElementVisiblyFocusable(makeStub({ disabled: true })), false);
  assert.equal(isElementVisiblyFocusable(makeStub({ hidden: true })), false);
  assert.equal(isElementVisiblyFocusable(makeStub({ ariaHidden: 'true' })), false);
  assert.equal(isElementVisiblyFocusable(makeStub({ tabIndex: -1 })), false);
  assert.equal(isElementVisiblyFocusable(makeStub({ hiddenClass: true })), false);
  assert.equal(isElementVisiblyFocusable(makeStub({ hiddenAncestor: true })), false);
  assert.equal(prefersReducedMotion(), false);
});
