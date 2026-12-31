import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractThemePreviewSwatches,
  parseThemeCssHeader,
  resolveEffectiveBaseMode,
  slugifyThemeId,
} from './metadata';
import { buildThemeStarterFiles } from './templates';

test('slugifyThemeId normalizes Vietnamese diacritics cleanly', () => {
  assert.equal(slugifyThemeId('Giao diện Đêm Nhẹ'), 'giao-dien-dem-nhe');
});

test('parseThemeCssHeader reads metadata tags from CSS comments', () => {
  const css = '/*\n * @name Nord\n * @author Alice\n * @version 2.0.0\n * @mode dark\n */\n:root {}';
  const parsed = parseThemeCssHeader(css);
  assert.equal(parsed.name, 'Nord');
  assert.equal(parsed.author, 'Alice');
  assert.equal(parsed.version, '2.0.0');
  assert.equal(parsed.mode, 'dark');
});

test('extractThemePreviewSwatches extracts custom --vs-* variables with fallback', () => {
  const swatches = extractThemePreviewSwatches(':root { --vs-bg-app: #101520; --vs-accent: #7aa2f7; }', 'dark');
  assert.equal(swatches.bgApp, '#101520');
  assert.equal(swatches.accent, '#7aa2f7');
  assert.equal(swatches.bgSidebar, '#181818');
});

test('resolveEffectiveBaseMode respects explicit mode and falls back on auto', () => {
  assert.equal(resolveEffectiveBaseMode('dark', 'light'), 'light');
  assert.equal(resolveEffectiveBaseMode('light', 'auto'), 'light');
});

test('buildThemeStarterFiles generates valid manifest JSON and :root CSS', () => {
  const starter = buildThemeStarterFiles('Paper Warm', 'light');
  const parsed = JSON.parse(starter.manifestJson) as { id: string; mode: string };
  assert.equal(parsed.id, 'paper-warm');
  assert.equal(parsed.mode, 'light');
  assert.equal(starter.cssText.includes(':root'), true);
});
