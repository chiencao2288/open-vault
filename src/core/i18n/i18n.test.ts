import assert from 'node:assert/strict';
import test from 'node:test';
import { EN_MESSAGES } from './en';
import { getPermissionMetaLocalized } from './permissions';
import { translate } from './translate';
import { VI_MESSAGES, type TranslationKey } from './vi';

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{(\w+)\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

test('VI_MESSAGES and EN_MESSAGES have exact key parity and non-empty values', () => {
  const viKeys = Object.keys(VI_MESSAGES).sort();
  const enKeys = Object.keys(EN_MESSAGES).sort();
  assert.deepEqual(enKeys, viKeys);

  for (const key of viKeys as TranslationKey[]) {
    assert.ok(VI_MESSAGES[key].trim().length > 0, `Empty VI value for ${key}`);
    assert.ok(EN_MESSAGES[key].trim().length > 0, `Empty EN value for ${key}`);
  }
});

test('VI_MESSAGES and EN_MESSAGES preserve identical interpolation placeholders', () => {
  for (const key of Object.keys(VI_MESSAGES) as TranslationKey[]) {
    const viTokens = extractPlaceholders(VI_MESSAGES[key]);
    const enTokens = extractPlaceholders(EN_MESSAGES[key]);
    assert.deepEqual(
      enTokens,
      viTokens,
      `Placeholder mismatch for key "${key}": vi=${viTokens.join(',')} vs en=${enTokens.join(',')}`
    );
  }
});

test('Vietnamese localization avoids mixed English parentheticals and enforces Hủy / Áp dụng', () => {
  const forbiddenParenthetical =
    /\((Keystore|CLI|Clipboard|Sandbox|Dev|Theme|Snippet|Desktop|Mobile|Modal|Dialog|Sidebar|Settings)\)/i;

  for (const [key, value] of Object.entries(VI_MESSAGES)) {
    assert.equal(
      forbiddenParenthetical.test(value),
      false,
      `Found mixed-language parenthetical in VI_MESSAGES["${key}"]: ${value}`
    );
  }

  const viPerms = getPermissionMetaLocalized('vi');
  for (const [perm, meta] of Object.entries(viPerms)) {
    assert.equal(
      forbiddenParenthetical.test(meta.label) || forbiddenParenthetical.test(meta.description),
      false,
      `Found mixed-language parenthetical in VI permission "${perm}"`
    );
  }

  assert.equal(VI_MESSAGES['overlay.permDeny'], 'Hủy');
  assert.equal(VI_MESSAGES['overlay.permApprove'], 'Áp dụng');
  assert.equal(EN_MESSAGES['overlay.permDeny'], 'Cancel');
  assert.equal(EN_MESSAGES['overlay.permApprove'], 'Apply');
});

test('translate resolves localized strings and interpolates parameters safely', () => {
  assert.equal(translate('vi', 'plugins.subInstalled', { count: 9 }), 'Đã cài (9)');
  assert.equal(translate('en', 'plugins.subInstalled', { count: 9 }), 'Installed (9)');
  assert.equal(translate('vi', 'toast.themeCreated', { name: 'Nord' }), 'Đã tạo chủ đề "Nord"');
  assert.equal(translate('en', 'toast.themeCreated', { name: 'Nord' }), 'Created theme "Nord"');
});

test('getPermissionMetaLocalized provides complete metadata for both languages', () => {
  const viPerms = getPermissionMetaLocalized('vi');
  const enPerms = getPermissionMetaLocalized('en');
  assert.deepEqual(Object.keys(enPerms).sort(), Object.keys(viPerms).sort());
  assert.ok(Object.keys(viPerms).length >= 10);
});
