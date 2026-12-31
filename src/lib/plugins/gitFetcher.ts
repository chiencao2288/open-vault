import { parseGitRepoUrl } from './gitUrlParser';
import { parsePluginManifest } from './manifest';

/**
 * Downloaded plugin bundle files fetched from a Git repository or Release.
 */
export interface FetchedGitPluginBundle {
  manifestJson: string;
  mainJs: string;
  stylesCss?: string;
  sourceRef: string;
}

async function fetchTextIfOk(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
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
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) return null;
    const release = (await res.json()) as {
      tag_name?: string;
      assets?: Array<{ name: string; browser_download_url: string }>;
    };
    const assets = release.assets ?? [];
    const manifestAsset = assets.find((a) => a.name === 'manifest.json');
    const mainAsset = assets.find((a) => a.name === 'main.js');
    if (!manifestAsset || !mainAsset) return null;

    const [manifestJson, mainJs] = await Promise.all([
      fetchTextIfOk(manifestAsset.browser_download_url),
      fetchTextIfOk(mainAsset.browser_download_url),
    ]);
    if (!manifestJson || !mainJs) return null;

    const stylesAsset = assets.find((a) => a.name === 'styles.css');
    const stylesCss = stylesAsset ? (await fetchTextIfOk(stylesAsset.browser_download_url)) ?? undefined : undefined;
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
 * Fetches a VaultShell plugin bundle (`manifest.json`, `main.js`, optional `styles.css`)
 * from a GitHub or GitLab repository, preferring GitHub's latest release assets when no
 * branch/tag override is supplied.
 *
 * @param repoInput - Git repository URL or `owner/repo` shorthand.
 * @param refOverride - Optional branch, tag, or commit ref.
 * @returns Downloaded {@link FetchedGitPluginBundle}.
 * @throws {Error} When `manifest.json` or `main.js` cannot be fetched or fails validation.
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
    const base =
      parsed.provider === 'github'
        ? `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${encodeURIComponent(ref)}`
        : `https://gitlab.com/${parsed.owner}/${parsed.repo}/-/raw/${encodeURIComponent(ref)}`;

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
