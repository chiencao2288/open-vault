import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isSafeWallpaperUrl,
  normalizeWallpaperOptions,
  sanitizeGlobalThemeTokens,
} from './globalOverride';

test('sanitizeGlobalThemeTokens keeps whitelisted tokens and drops dangerous values', () => {
  const result = sanitizeGlobalThemeTokens({
    '--vs-bg-app': 'rgba(20, 28, 38, 0.72)',
    '--vs-glass-blur': '16px',
    '--vs-accent': '#38bdf8',
    '--unknown-var': '#fff',
    '--vs-border': 'red; } body { display: none',
    '--vs-bg-sidebar': 'url(javascript:alert(1))',
  });
  assert.deepEqual(result, {
    '--vs-bg-app': 'rgba(20, 28, 38, 0.72)',
    '--vs-glass-blur': '16px',
    '--vs-accent': '#38bdf8',
  });
});

test('isSafeWallpaperUrl allows https/http/blob/data:image and rejects javascript/svg/file', () => {
  assert.equal(isSafeWallpaperUrl('https://example.com/bg.jpg'), true);
  assert.equal(isSafeWallpaperUrl('blob:null/abc-123'), true);
  assert.equal(isSafeWallpaperUrl('data:image/png;base64,AAAA'), true);
  assert.equal(isSafeWallpaperUrl('javascript:alert(1)'), false);
  assert.equal(isSafeWallpaperUrl('data:image/svg+xml;base64,AAAA'), false);
  assert.equal(isSafeWallpaperUrl('file:///etc/passwd'), false);
});

test('normalizeWallpaperOptions clamps blur and dim values safely', () => {
  assert.deepEqual(normalizeWallpaperOptions({ blurPx: 999, dimOpacity: -2 }), {
    blurPx: 64,
    dimOpacity: 0,
  });
  assert.deepEqual(normalizeWallpaperOptions({ blurPx: 14, dimOpacity: 0.4 }), {
    blurPx: 14,
    dimOpacity: 0.4,
  });
});
