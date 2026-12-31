import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIsolatedPluginStylesheet,
  isolatePluginCss,
  stripDangerousPluginCss,
} from './cssIsolation';

test('stripDangerousPluginCss blocks @import, --vs-* overrides, and javascript urls', () => {
  const hostile = `
    @import url("https://evil.example/global.css");
    :root { --vs-bg-app: #ff00ff !important; --my-plugin-accent: #22c55e; }
    .card { background: url(javascript:alert(1)); color: red; }
  `;
  const cleaned = stripDangerousPluginCss(hostile);
  assert.equal(cleaned.includes('@import'), false);
  assert.equal(cleaned.includes('--vs-bg-app'), false);
  assert.equal(cleaned.includes('javascript:'), false);
  assert.equal(cleaned.includes('--my-plugin-accent: #22c55e'), true);
});

test('isolatePluginCss remaps html/body/:root and prefixes global selectors', () => {
  const css = `
    body { display: none !important; }
    button, .pill { border-radius: 99px; }
    @media (min-width: 600px) {
      h1 { font-size: 20px; }
    }
  `;
  const scoped = isolatePluginCss('demo-plugin', css);
  assert.equal(scoped.includes('[data-vs-plugin-root="demo-plugin"] { display: none !important; }'), true);
  assert.equal(scoped.includes('[data-vs-plugin-root="demo-plugin"] button, [data-vs-plugin-root="demo-plugin"] .pill'), true);
  assert.equal(scoped.includes('@media (min-width: 600px)'), true);
  assert.equal(scoped.includes('[data-vs-plugin-root="demo-plugin"] h1'), true);
});

test('buildIsolatedPluginStylesheet blocks --vs-* variables while allowing plugin tokens', () => {
  const sheet = buildIsolatedPluginStylesheet(
    'probe',
    'body { background: hotpink; } .badge { color: var(--probe-color); }',
    {
      variables: {
        '--vs-bg-app': '#000',
        '--probe-color': '#38bdf8',
      },
      customCss: 'p { margin: 0; }',
    }
  );
  assert.equal(sheet.includes('--vs-bg-app: #000'), false);
  assert.equal(sheet.includes('--probe-color: #38bdf8;'), true);
  assert.equal(sheet.includes('[data-vs-plugin-root="probe"] .badge'), true);
  assert.equal(sheet.includes('[data-vs-plugin-root="probe"] p'), true);
});
