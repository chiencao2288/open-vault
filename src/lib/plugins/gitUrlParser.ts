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
 * Parses a GitHub or GitLab URL or `owner/repo` shorthand into a normalized {@link ParsedGitRepo}.
 *
 * @param input - Repository URL (HTTPS, SSH, or `owner/repo` shorthand).
 * @param refOverride - Optional branch, tag, or commit ref override.
 * @returns Parsed {@link ParsedGitRepo}.
 * @throws {Error} When the repository format is empty or unsupported.
 */
export function parseGitRepoUrl(input: string, refOverride?: string): ParsedGitRepo {
  const trimmed = input.trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Git repository URL cannot be empty.');
  }

  let provider: 'github' | 'gitlab' = 'github';
  let owner = '';
  let repo = '';
  let parsedRef: string | undefined;

  const sshMatch = trimmed.match(/^git@(github\.com|gitlab\.com):([^/]+)\/(.+)$/i);
  if (sshMatch) {
    provider = sshMatch[1].toLowerCase().includes('gitlab') ? 'gitlab' : 'github';
    owner = sshMatch[2];
    repo = sshMatch[3].replace(/\.git$/i, '');
  } else if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new Error('Invalid Git repository URL.');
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

    if ((parts[2] === 'tree' || parts[2] === 'blob') && parts[3]) {
      parsedRef = parts[3];
    } else if (parts[2] === '-' && parts[3] === 'tree' && parts[4]) {
      parsedRef = parts[4];
    }
  } else {
    const parts = trimmed.split('/').filter(Boolean);
    if (parts.length !== 2) {
      throw new Error('Use "owner/repo" or a full GitHub/GitLab URL.');
    }
    owner = parts[0];
    repo = parts[1];
  }

  const ref = refOverride?.trim() || parsedRef;
  return { provider, owner, repo, ref };
}
