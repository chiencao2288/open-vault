import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isSafeWallpaperUrl,
  normalizeWallpaperOptions,
  sanitizeGlobalThemeTokens,
} from './globalOverride';
import {
  extractThemePreviewSwatches,
  parseThemeCssHeader,
  resolveEffectiveBaseMode,
  slugifyThemeId,
} from './metadata';
import { buildSnippetStarterFile, buildThemeStarterFiles } from './templates';

test('slugifyThemeId normalizes Vietnamese diacritics cleanly', () => {
  assert.equal(slugifyThemeId('Giao diện Đêm Nhẹ'), 'giao-dien-dem-nhe');
});

test('parseThemeCssHeader reads multi-line blocks and consecutive single-line /* @tag: value */ headers with colons', () => {
  const blockCss =
    '/*\n * @name Nord\n * @author Alice\n * @version 2.0.0\n * @mode dark\n */\n:root {}';
  const parsedBlock = parseThemeCssHeader(blockCss);
  assert.equal(parsedBlock.name, 'Nord');
  assert.equal(parsedBlock.author, 'Alice');
  assert.equal(parsedBlock.version, '2.0.0');
  assert.equal(parsedBlock.mode, 'dark');

  const singleLineCss = [
    '/* @name: Glass Night: Pro Edition */',
    '/* @author: Open Vault Team */',
    '/* @version: 1.4.0 */',
    '/* @mode: auto */',
    '/* @description: Glass theme: translucent surfaces */',
    ':root { --vs-accent: #38bdf8; }',
  ].join('\n');
  const parsedSingle = parseThemeCssHeader(singleLineCss);
  assert.equal(parsedSingle.name, 'Glass Night: Pro Edition');
  assert.equal(parsedSingle.author, 'Open Vault Team');
  assert.equal(parsedSingle.version, '1.4.0');
  assert.equal(parsedSingle.mode, 'auto');
  assert.equal(parsedSingle.description, 'Glass theme: translucent surfaces');
});

test('extractThemePreviewSwatches extracts custom --vs-* variables with fallback', () => {
  const swatches = extractThemePreviewSwatches(
    ':root { --vs-bg-app: #101520; --vs-accent: #7aa2f7; }',
    'dark'
  );
  assert.equal(swatches.bgApp, '#101520');
  assert.equal(swatches.accent, '#7aa2f7');
  assert.equal(swatches.bgSidebar, '#181818');
});

test('resolveEffectiveBaseMode respects explicit dark/light and falls back on auto', () => {
  assert.equal(resolveEffectiveBaseMode('dark', 'light'), 'light');
  assert.equal(resolveEffectiveBaseMode('light', 'dark'), 'dark');
  assert.equal(resolveEffectiveBaseMode('light', 'auto'), 'light');
  assert.equal(resolveEffectiveBaseMode('dark', 'auto'), 'dark');
  assert.equal(resolveEffectiveBaseMode('dark', undefined), 'dark');
});

test('sanitizeGlobalThemeTokens keeps whitelisted tokens (including glass tokens) and drops dangerous values', () => {
  const result = sanitizeGlobalThemeTokens({
    '--vs-bg-app': 'rgba(20, 28, 38, 0.72)',
    '--vs-glass-blur': '16px',
    '--vs-glass-opacity': '0.68',
    '--vs-accent': '#38bdf8',
    '--unknown-var': '#fff',
    '--vs-border': 'red; } body { display: none',
    '--vs-bg-sidebar': 'url(javascript:alert(1))',
  });
  assert.deepEqual(result, {
    '--vs-bg-app': 'rgba(20, 28, 38, 0.72)',
    '--vs-glass-blur': '16px',
    '--vs-glass-opacity': '0.68',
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

test('starter templates generate valid manifest JSON and clean :root CSS without !important', () => {
  const starter = buildThemeStarterFiles('Paper Warm', 'light');
  const parsed = JSON.parse(starter.manifestJson) as { id: string; mode: string };
  assert.equal(parsed.id, 'paper-warm');
  assert.equal(parsed.mode, 'light');
  assert.equal(starter.cssText.includes(':root'), true);
  assert.equal(starter.cssText.includes('!important'), false);

  const snippet = buildSnippetStarterFile('Wide Reader');
  assert.equal(snippet.id, 'wide-reader');
  assert.equal(snippet.cssText.includes(':root'), true);
});
