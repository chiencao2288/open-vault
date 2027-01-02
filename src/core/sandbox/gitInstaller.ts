import { parsePluginManifest } from './manifest';
import { hostFetch } from './netFetch';

/**
 * Normalized descriptor parsed from a GitHub or GitLab repository URL or shorthand.
 */
export interface ParsedGitRepo {
  provider: 'github' | 'gitlab';
  owner: string;
  repo: string;
  ref?: string;
}

/**
 * Downloaded plugin bundle files fetched from a Git repository or GitHub Release.
 */
export interface FetchedGitPluginBundle {
  manifestJson: string;
  mainJs: string;
  stylesCss?: string;
  sourceRef: string;
}

const SAFE_GIT_OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;
const SAFE_GIT_REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SAFE_GIT_REF_RE = /^[A-Za-z0-9._/-]{1,128}$/;
const ALLOWED_RELEASE_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
]);

function assertSafeGitIdentifier(label: string, value: string, pattern: RegExp): string {
  if (!pattern.test(value) || value === '.' || value === '..' || value.includes('..')) {
    throw new Error(`Invalid Git ${label}: "${value}".`);
  }
  return value;
}

function assertSafeGitRef(ref: string): string {
  if (
    !SAFE_GIT_REF_RE.test(ref) ||
    ref.startsWith('-') ||
    ref.startsWith('/') ||
    ref.endsWith('/') ||
    ref.startsWith('.') ||
    ref.endsWith('.') ||
    ref.includes('..') ||
    ref.includes('//') ||
    ref.includes('@{')
  ) {
    throw new Error(`Invalid Git branch or tag reference: "${ref}".`);
  }
  return ref;
}

function isAllowedGitHubDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_RELEASE_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Parses a GitHub or GitLab URL (HTTPS, SSH, or `owner/repo` shorthand) into a normalized
 * {@link ParsedGitRepo}, preserving slash-containing branch names such as `feature/new-ui`
 * while rejecting flag injection, `ext::`/`file://` protocols, and path traversal.
 *
 * @param  input
 *         Repository URL or `owner/repo` shorthand.
 * @param  refOverride
 *         Optional explicit branch, tag, or commit SHA override.
 * @returns Parsed {@link ParsedGitRepo}.
 * @throws {Error}
 *         If the repository format is empty, malformed, unsafe, or uses an unsupported host.
 */
export function parseGitRepoUrl(input: string, refOverride?: string): ParsedGitRepo {
  const rawTrimmed = input.trim();
  if (!rawTrimmed) {
    throw new Error('Git repository URL cannot be empty.');
  }
  if (/[\x00-\x1f\x7f\s]/.test(rawTrimmed)) {
    throw new Error('Git repository URL cannot contain whitespace or control characters.');
  }
  if (rawTrimmed.startsWith('-')) {
    throw new Error('Git repository URL cannot start with "-".');
  }
  if (/^(?:ext::|file:|ssh:|git:|http:)/i.test(rawTrimmed)) {
    throw new Error('Only HTTPS GitHub/GitLab URLs, git@github.com/git@gitlab.com SSH URLs, or "owner/repo" shorthand are supported.');
  }

  const trimmed = rawTrimmed.replace(/\.git$/i, '').replace(/\/+$/, '');

  let provider: 'github' | 'gitlab' = 'github';
  let owner = '';
  let repo = '';
  let parsedRef: string | undefined;

  const sshMatch = trimmed.match(/^git@(github\.com|gitlab\.com):([^/]+)\/([^/]+)$/i);
  if (sshMatch) {
    provider = sshMatch[1].toLowerCase().includes('gitlab') ? 'gitlab' : 'github';
    owner = sshMatch[2];
    repo = sshMatch[3].replace(/\.git$/i, '');
  } else if (/^https:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new Error('Invalid Git repository URL.');
    }
    if (url.username || url.password) {
      throw new Error('Embedded credentials in Git repository URLs are not permitted.');
    }
    if (url.search || url.hash) {
      throw new Error('Query strings and fragments are not permitted in Git repository URLs.');
    }
    const host = url.hostname.toLowerCase();
    if (host === 'github.com' || host === 'www.github.com') {
      provider = 'github';
    } else if (host === 'gitlab.com' || host === 'www.gitlab.com') {
      provider = 'gitlab';
    } else {
      throw new Error('Only GitHub and GitLab repositories are supported.');
    }

    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 2) {
      throw new Error('Repository URL must include owner and repository name.');
    }
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');

    // Preserve full slash-delimited branch refs like `tree/feature/my-branch`
    if (provider === 'github' && (parts[2] === 'tree' || parts[2] === 'blob') && parts.length >= 4) {
      parsedRef = parts.slice(3).join('/');
    } else if (provider === 'gitlab' && parts[2] === '-' && (parts[3] === 'tree' || parts[3] === 'blob') && parts.length >= 5) {
      parsedRef = parts.slice(4).join('/');
    }
  } else {
    if (trimmed.includes(':') || trimmed.includes('@') || trimmed.includes('?') || trimmed.includes('#')) {
      throw new Error('Use "owner/repo" or a full HTTPS GitHub/GitLab URL.');
    }
    const parts = trimmed.split('/').filter(Boolean);
    if (parts.length !== 2) {
      throw new Error('Use "owner/repo" or a full GitHub/GitLab URL.');
    }
    owner = parts[0];
    repo = parts[1];
  }

  owner = assertSafeGitIdentifier('owner', owner, SAFE_GIT_OWNER_RE);
  repo = assertSafeGitIdentifier('repository name', repo, SAFE_GIT_REPO_RE);

  const rawRef = refOverride?.trim() || parsedRef;
  const ref = rawRef ? assertSafeGitRef(rawRef) : undefined;
  return { provider, owner, repo, ref };
}

function encodeRefPath(ref: string): string {
  return ref
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function fetchTextIfOk(url: string): Promise<string | null> {
  try {
    const res = await hostFetch(url, { timeoutMs: 15000 });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function fetchFromGitHubRelease(
  owner: string,
  repo: string
): Promise<FetchedGitPluginBundle | null> {
  try {
    const res = await hostFetch(
      `https://api.github.com/repos/${owner}/${repo}/releases/latest`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'OpenVault-PluginInstaller/0.1',
        },
        timeoutMs: 15000,
      }
    );
    if (!res.ok) return null;
    const release = (await res.json()) as {
      tag_name?: string;
      assets?: Array<{ name: string; browser_download_url: string }>;
    };
    const assets = release.assets ?? [];
    const manifestAsset = assets.find((a) => a.name === 'manifest.json');
    if (!manifestAsset || !isAllowedGitHubDownloadUrl(manifestAsset.browser_download_url)) {
      return null;
    }

    const manifestJson = await fetchTextIfOk(manifestAsset.browser_download_url);
    if (!manifestJson) return null;
    const manifest = parsePluginManifest(manifestJson);

    const mainName = manifest.main.split('/').pop() || 'main.js';
    const mainAsset = assets.find((a) => a.name === mainName || a.name === manifest.main);
    if (!mainAsset || !isAllowedGitHubDownloadUrl(mainAsset.browser_download_url)) return null;

    const mainJs = await fetchTextIfOk(mainAsset.browser_download_url);
    if (!mainJs) return null;

    const stylesName = (manifest.styles || 'styles.css').split('/').pop() || 'styles.css';
    const stylesAsset = assets.find((a) => a.name === stylesName);
    const stylesCss =
      stylesAsset && isAllowedGitHubDownloadUrl(stylesAsset.browser_download_url)
        ? (await fetchTextIfOk(stylesAsset.browser_download_url)) ?? undefined
        : undefined;

    return {
      manifestJson,
      mainJs,
      stylesCss,
      sourceRef: release.tag_name || 'latest-release',
    };
  } catch {
    return null;
  }
}

/**
 * Fetches an Open Vault plugin bundle (`manifest.json`, `main.js`, optional `styles.css`)
 * from GitHub or GitLab using the Rust CORS-free {@link hostFetch} bridge.
 *
 * @param  repoInput
 *         Git repository URL or `owner/repo` shorthand.
 * @param  refOverride
 *         Optional branch, tag, or commit ref override.
 * @returns Downloaded {@link FetchedGitPluginBundle}.
 * @throws {Error}
 *         If `manifest.json` or `main.js` cannot be retrieved or fails validation.
 */
export async function fetchPluginFromGitRepo(
  repoInput: string,
  refOverride?: string
): Promise<FetchedGitPluginBundle> {
  const parsed = parseGitRepoUrl(repoInput, refOverride);

  if (parsed.provider === 'github' && !parsed.ref) {
    const releaseBundle = await fetchFromGitHubRelease(parsed.owner, parsed.repo);
    if (releaseBundle) {
      parsePluginManifest(releaseBundle.manifestJson);
      return releaseBundle;
    }
  }

  const candidateRefs = parsed.ref ? [parsed.ref] : ['main', 'master'];

  for (const ref of candidateRefs) {
    const encodedRef = encodeRefPath(ref);
    const base =
      parsed.provider === 'github'
        ? `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${encodedRef}`
        : `https://gitlab.com/${parsed.owner}/${parsed.repo}/-/raw/${encodedRef}`;

    const manifestJson = await fetchTextIfOk(`${base}/manifest.json`);
    if (!manifestJson) continue;

    const manifest = parsePluginManifest(manifestJson);
    const mainJs = await fetchTextIfOk(`${base}/${manifest.main}`);
    if (!mainJs) {
      throw new Error(`Found manifest.json on "${ref}", but could not fetch "${manifest.main}".`);
    }

    const stylesFile = manifest.styles || 'styles.css';
    const stylesCss = (await fetchTextIfOk(`${base}/${stylesFile}`)) ?? undefined;

    return {
      manifestJson,
      mainJs,
      stylesCss,
      sourceRef: ref,
    };
  }

  throw new Error(
    `Could not find manifest.json in ${parsed.owner}/${parsed.repo} (checked: ${candidateRefs.join(', ')}).`
  );
}
