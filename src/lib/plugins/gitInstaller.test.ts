import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGitRepoUrl } from './gitUrlParser';

test('parseGitRepoUrl parses owner/repo shorthand as GitHub', () => {
  const res = parseGitRepoUrl('vaultshell/kanban-plugin');
  assert.deepEqual(res, {
    provider: 'github',
    owner: 'vaultshell',
    repo: 'kanban-plugin',
    ref: undefined,
  });
});

test('parseGitRepoUrl parses GitHub tree URL with branch ref', () => {
  const res = parseGitRepoUrl('https://github.com/acme/note-tools/tree/v2.0.0');
  assert.deepEqual(res, {
    provider: 'github',
    owner: 'acme',
    repo: 'note-tools',
    ref: 'v2.0.0',
  });
});

test('parseGitRepoUrl parses GitLab HTTPS and SSH URLs', () => {
  const httpsRes = parseGitRepoUrl('https://gitlab.com/team/md-export.git', 'develop');
  assert.deepEqual(httpsRes, {
    provider: 'gitlab',
    owner: 'team',
    repo: 'md-export',
    ref: 'develop',
  });

  const sshRes = parseGitRepoUrl('git@gitlab.com:team/md-export.git');
  assert.deepEqual(sshRes, {
    provider: 'gitlab',
    owner: 'team',
    repo: 'md-export',
    ref: undefined,
  });
});

test('parseGitRepoUrl rejects unsupported hosts and malformed input', () => {
  assert.throws(() => parseGitRepoUrl(''));
  assert.throws(() => parseGitRepoUrl('https://bitbucket.org/a/b'));
});
