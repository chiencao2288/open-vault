import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampMenuPosition,
  shouldBlockDesktopShortcut,
  shouldPreventMouseDownDefault,
} from './desktopGuard';

test('shouldBlockDesktopShortcut blocks DevTools, View Source, Reload, and history shortcuts', () => {
  const base = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
  assert.equal(shouldBlockDesktopShortcut({ ...base, key: 'F12', code: 'F12' }).blocked, true);
  assert.equal(shouldBlockDesktopShortcut({ ...base, key: 'F5', code: 'F5' }).blocked, true);
  assert.equal(
    shouldBlockDesktopShortcut({ ...base, key: 'I', code: 'KeyI', ctrlKey: true, shiftKey: true })
      .blocked,
    true
  );
  assert.equal(
    shouldBlockDesktopShortcut({ ...base, key: 'u', code: 'KeyU', ctrlKey: true }).blocked,
    true
  );
  assert.equal(
    shouldBlockDesktopShortcut({ ...base, key: 'r', code: 'KeyR', ctrlKey: true }).blocked,
    true
  );
  assert.equal(
    shouldBlockDesktopShortcut({ ...base, key: 'ArrowLeft', code: 'ArrowLeft', altKey: true })
      .blocked,
    true
  );
});

test('shouldBlockDesktopShortcut allows Open Vault and standard editing shortcuts', () => {
  const base = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
  assert.equal(
    shouldBlockDesktopShortcut({ ...base, key: 's', code: 'KeyS', ctrlKey: true }).blocked,
    false
  );
  assert.equal(
    shouldBlockDesktopShortcut({ ...base, key: 'k', code: 'KeyK', ctrlKey: true }).blocked,
    false
  );
  assert.equal(
    shouldBlockDesktopShortcut({ ...base, key: 'b', code: 'KeyB', ctrlKey: true, shiftKey: true })
      .blocked,
    false
  );
});

test('shouldPreventMouseDownDefault blocks side/middle clicks and chrome accidental selections', () => {
  assert.equal(
    shouldPreventMouseDownDefault({
      button: 1,
      detail: 1,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      isSelectableTarget: true,
      isEditableTarget: false,
      isInteractiveControl: false,
    }),
    true
  );
  assert.equal(
    shouldPreventMouseDownDefault({
      button: 0,
      detail: 2,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      isSelectableTarget: false,
      isEditableTarget: false,
      isInteractiveControl: true,
    }),
    true
  );
  assert.equal(
    shouldPreventMouseDownDefault({
      button: 0,
      detail: 1,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      isSelectableTarget: true,
      isEditableTarget: true,
      isInteractiveControl: false,
    }),
    false
  );
});

test('clampMenuPosition keeps floating menu inside viewport bounds', () => {
  const clamped = clampMenuPosition(1400, 880, 220, 180, 1440, 900, 8);
  assert.equal(clamped.left, 1440 - 220 - 8);
  assert.equal(clamped.top, 900 - 180 - 8);
});
