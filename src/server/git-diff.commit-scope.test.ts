import { execFileSync } from 'child_process';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { GitDiffParser } from './git-diff';

const repositories: string[] = [];

function git(repositoryPath: string, args: string[], env?: Record<string, string>): string {
  return execFileSync('git', args, {
    cwd: repositoryPath,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  }).trim();
}

async function commitAs(
  repositoryPath: string,
  message: string,
  authorName: string,
  authorEmail: string,
): Promise<string> {
  git(repositoryPath, ['add', '.']);
  git(repositoryPath, ['commit', '-m', message], {
    GIT_AUTHOR_NAME: authorName,
    GIT_AUTHOR_EMAIL: authorEmail,
    GIT_COMMITTER_NAME: authorName,
    GIT_COMMITTER_EMAIL: authorEmail,
  });
  return git(repositoryPath, ['rev-parse', 'HEAD']);
}

afterEach(async () => {
  await Promise.all(
    repositories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('GitDiffParser selected commit scope', () => {
  it('combines selected commits while excluding an intervening teammate commit', async () => {
    const repositoryPath = await mkdtemp(join(tmpdir(), 'codeeye-selected-commits-test-'));
    repositories.push(repositoryPath);
    git(repositoryPath, ['init', '-b', 'main']);
    await writeFile(join(repositoryPath, 'mine.txt'), 'base\n');
    const base = await commitAs(repositoryPath, 'base', 'Maintainer', 'maintainer@example.com');

    await writeFile(join(repositoryPath, 'mine.txt'), 'base\nalice one\n');
    const aliceOne = await commitAs(repositoryPath, 'alice one', 'Alice', 'alice@example.com');

    await writeFile(join(repositoryPath, 'teammate.txt'), 'bob only\n');
    await commitAs(repositoryPath, 'bob', 'Bob', 'bob@example.com');

    await writeFile(join(repositoryPath, 'mine-two.txt'), 'alice two\n');
    const aliceTwo = await commitAs(repositoryPath, 'alice two', 'Alice', 'alice@example.com');

    const parser = new GitDiffParser(repositoryPath);
    const result = await parser.parseDiff({
      baseCommitish: base,
      targetCommitish: 'HEAD',
      commitIds: [aliceOne, aliceTwo],
    });

    expect(result.files.map((file) => file.path)).toEqual(['mine-two.txt', 'mine.txt']);
    expect(result.files.map((file) => file.path)).not.toContain('teammate.txt');
    expect(result.requestedCommitIds).toEqual([aliceOne, aliceTwo]);
    expect(git(repositoryPath, ['status', '--porcelain'])).toBe('');
  });

  it('accepts selected commits merged from a side branch outside the first-parent ancestry path', async () => {
    const repositoryPath = await mkdtemp(join(tmpdir(), 'codeeye-side-branch-selected-test-'));
    repositories.push(repositoryPath);
    git(repositoryPath, ['init', '-b', 'main']);
    await writeFile(join(repositoryPath, 'base.txt'), 'base\n');
    const root = await commitAs(repositoryPath, 'base', 'Maintainer', 'maintainer@example.com');

    git(repositoryPath, ['switch', '-c', 'feature', root]);
    await writeFile(join(repositoryPath, 'mine.txt'), 'alice\n');
    const aliceCommit = await commitAs(
      repositoryPath,
      'alice side branch',
      'Alice',
      'alice@example.com',
    );

    git(repositoryPath, ['switch', 'main']);
    await writeFile(join(repositoryPath, 'alpha.txt'), 'alpha\n');
    const alphaBase = await commitAs(
      repositoryPath,
      'alpha base',
      'Maintainer',
      'maintainer@example.com',
    );
    git(repositoryPath, ['merge', '--no-ff', 'feature', '-m', 'merge feature']);

    const parser = new GitDiffParser(repositoryPath);
    const result = await parser.parseDiff({
      baseCommitish: alphaBase,
      targetCommitish: 'HEAD',
      commitIds: [aliceCommit],
    });

    expect(result.files.map((file) => file.path)).toEqual(['mine.txt']);
    expect(result.requestedCommitIds).toEqual([aliceCommit]);
    expect(git(repositoryPath, ['status', '--porcelain'])).toBe('');
  });

  it('keeps later teammate edits when removing a selected commit', async () => {
    const repositoryPath = await mkdtemp(join(tmpdir(), 'codeeye-dependent-selected-test-'));
    repositories.push(repositoryPath);
    git(repositoryPath, ['init', '-b', 'main']);
    await writeFile(join(repositoryPath, 'shared.txt'), 'base\n');
    const base = await commitAs(repositoryPath, 'base', 'Maintainer', 'maintainer@example.com');

    await writeFile(join(repositoryPath, 'shared.txt'), 'base\nalice\n');
    const aliceCommit = await commitAs(repositoryPath, 'alice', 'Alice', 'alice@example.com');
    await writeFile(join(repositoryPath, 'shared.txt'), 'base\nalice adjusted by bob\nbob\n');
    await commitAs(repositoryPath, 'bob depends on alice', 'Bob', 'bob@example.com');

    const parser = new GitDiffParser(repositoryPath);
    const result = await parser.parseDiff({
      baseCommitish: base,
      targetCommitish: 'HEAD',
      commitIds: [aliceCommit],
    });

    expect(result.files).toEqual([]);
    expect(result.selectionWarnings).toEqual([`${aliceCommit.substring(0, 7)}:shared.txt`]);
    expect(result.requestedCommitIds).toEqual([aliceCommit]);
    expect(git(repositoryPath, ['status', '--porcelain'])).toBe('');
  });

  it('returns author metadata and marks merge commits', async () => {
    const repositoryPath = await mkdtemp(join(tmpdir(), 'codeeye-revisions-test-'));
    repositories.push(repositoryPath);
    git(repositoryPath, ['init', '-b', 'main']);
    git(repositoryPath, ['config', 'user.name', 'Alice']);
    git(repositoryPath, ['config', 'user.email', 'alice@example.com']);
    await writeFile(join(repositoryPath, 'file.txt'), 'base\n');
    await commitAs(repositoryPath, 'base', 'Alice', 'alice@example.com');

    const parser = new GitDiffParser(repositoryPath);
    const revisions = await parser.getRevisionOptions('main', 'HEAD');

    expect(revisions.currentUserName).toBe('Alice');
    expect(revisions.currentUserEmail).toBe('alice@example.com');
    expect(revisions.commits[0]).toMatchObject({
      authorName: 'Alice',
      authorEmail: 'alice@example.com',
      isMerge: false,
    });
  });

  it('limits returned revisions to avoid huge payloads', async () => {
    const repositoryPath = await mkdtemp(join(tmpdir(), 'codeeye-revisions-limit-test-'));
    repositories.push(repositoryPath);
    git(repositoryPath, ['init', '-b', 'main']);
    git(repositoryPath, ['config', 'user.name', 'Alice']);
    git(repositoryPath, ['config', 'user.email', 'alice@example.com']);

    await writeFile(join(repositoryPath, 'file.txt'), '0\n');
    const base = await commitAs(repositoryPath, 'commit-0', 'Alice', 'alice@example.com');
    for (let index = 1; index <= 4; index += 1) {
      await writeFile(join(repositoryPath, 'file.txt'), `${index}\n`);
      await commitAs(repositoryPath, `commit-${index}`, 'Alice', 'alice@example.com');
    }

    const parser = new GitDiffParser(repositoryPath);
    const revisions = await parser.getRevisionOptions(base, 'HEAD', 3);

    expect(revisions.commits).toHaveLength(3);
    expect(revisions.commits.map((commit) => commit.message)).toEqual([
      'commit-4',
      'commit-3',
      'commit-2',
    ]);
    expect(revisions.commitsTruncated).toBe(true);
    expect(revisions.commitLimit).toBe(3);
    expect(revisions.currentUserCommitIds).toHaveLength(4);
  });
});
