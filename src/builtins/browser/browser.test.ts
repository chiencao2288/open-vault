import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createEmptyShieldStats,
  DEFAULT_BROWSER_URL,
  formatBlockedBadge,
  isHostnameAllowlisted,
  normalizeBrowserInput,
  normalizeBrowserSettings,
  resolveUserAgentString,
  toBrowserEngineConfig,
} from './browserState';

test('normalizeBrowserSettings applies safe defaults and validates homepage & allowlist', () => {
  const clean = normalizeBrowserSettings({
    homepage: 'https://example.org/start',
    searchEngine: 'brave',
    openExternalLinks: false,
    adblockEnabled: false,
    incognito: true,
    userAgentPreset: 'firefox_desktop',
    allowlistedDomains: ['Example.COM', '.sub.domain.org.', 'invalid_no_dot'],
    customRules: '||ads.test^',
  });

  assert.equal(clean.homepage, 'https://example.org/start');
  assert.equal(clean.searchEngine, 'brave');
  assert.equal(clean.openExternalLinks, false);
  assert.equal(clean.adblockEnabled, false);
  assert.equal(clean.easyListEnabled, true);
  assert.equal(clean.incognito, true);
  assert.equal(clean.userAgentPreset, 'firefox_desktop');
  assert.deepEqual(clean.allowlistedDomains, ['example.com', 'sub.domain.org']);
  assert.equal(clean.customRules, '||ads.test^');

  const dangerousHomepage = normalizeBrowserSettings({ homepage: 'javascript:alert(1)' });
  assert.equal(dangerousHomepage.homepage, DEFAULT_BROWSER_URL);
});

test('normalizeBrowserInput supports configured search engines, homepage, and rejects dangerous schemes', () => {
  assert.equal(
    normalizeBrowserInput('', { homepage: 'https://rust-lang.org', searchEngine: 'google' }).url,
    'https://rust-lang.org'
  );
  assert.equal(
    normalizeBrowserInput('open vault microkernel', {
      homepage: DEFAULT_BROWSER_URL,
      searchEngine: 'google',
    }).url,
    'https://www.google.com/search?q=open%20vault%20microkernel'
  );
  assert.equal(
    normalizeBrowserInput('tauri v2', { homepage: DEFAULT_BROWSER_URL, searchEngine: 'brave' }).url,
    'https://search.brave.com/search?q=tauri%20v2'
  );
  assert.equal(
    normalizeBrowserInput('github.com/chiencao2288').url,
    'https://github.com/chiencao2288'
  );
  assert.equal(
    normalizeBrowserInput('localhost:3000').url,
    'http://localhost:3000/'
  );
  assert.equal(normalizeBrowserInput('javascript:alert(1)').ok, false);
  assert.equal(normalizeBrowserInput('file:///etc/passwd').ok, false);
});

test('isHostnameAllowlisted & toBrowserEngineConfig match subdomains and map UA header cleanly', () => {
  assert.equal(isHostnameAllowlisted('news.example.com', ['example.com']), true);
  assert.equal(isHostnameAllowlisted('notexample.com', ['example.com']), false);

  const settings = normalizeBrowserSettings({
    userAgentPreset: 'chrome_desktop',
    filterLists: [
      {
        url: 'https://abpvn.com/android/abpvn.txt',
        name: 'ABPVN List',
        enabled: true,
        ruleCount: 4200,
        lastUpdatedAt: 1700000000000,
      },
      {
        url: 'https://easylist.to/easylist/easylist.txt',
        name: 'EasyList',
        enabled: false,
        ruleCount: 70000,
        lastUpdatedAt: 1700000000000,
      },
      {
        url: 'javascript:alert(1)',
        name: 'Evil',
        enabled: true,
        ruleCount: 1,
        lastUpdatedAt: null,
      },
    ],
  });
  const engineCfg = toBrowserEngineConfig(settings);
  assert.equal(engineCfg.adblockEnabled, true);
  assert.equal(engineCfg.blockPopups, true);
  assert.equal(engineCfg.userAgent, resolveUserAgentString('chrome_desktop'));
  assert.equal(settings.filterLists.length, 2);
  assert.deepEqual(engineCfg.filterListUrls, ['https://abpvn.com/android/abpvn.txt']);
});

test('formatBlockedBadge and createEmptyShieldStats produce clean toolbar counters', () => {
  assert.equal(formatBlockedBadge(0), '');
  assert.equal(formatBlockedBadge(-5), '');
  assert.equal(formatBlockedBadge(1), '1');
  assert.equal(formatBlockedBadge(42.9), '42');
  assert.equal(formatBlockedBadge(999), '999');
  assert.equal(formatBlockedBadge(1000), '999+');

  const empty = createEmptyShieldStats('browser-main');
  assert.equal(empty.sessionId, 'browser-main');
  assert.equal(empty.totalBlocked, 0);
  assert.equal(empty.filtersReady, false);
});
