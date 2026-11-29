import { execFile } from 'child_process';
import { mkdir, mkdtemp, realpath, rm, symlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createRepositoryId,
  discoverRepositories,
  getRepositoryDisplayName,
  inferRepositoryKind,
  inferRepositoryPlatform,
  parseRepositoryName,
} from './repository-registry';

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

async function createGitRepository(repositoryPath: string): Promise<void> {
  await mkdir(repositoryPath, { recursive: true });
  await execFileAsync('git', ['init', '--quiet', '--initial-branch=main', repositoryPath]);
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('repository registry helpers', () => {
  it('parses repository names from SSH and HTTPS remotes', () => {
    expect(parseRepositoryName('git@example.com:mobile/demo_app_android.git', '/tmp/repo')).toBe(
      'demo_app_android',
    );
    expect(parseRepositoryName('https://example.com/mobile/demo_app_ios.git', '/tmp/repo')).toBe(
      'demo_app_ios',
    );
  });

  it('infers platform from repository identity', () => {
    expect(inferRepositoryPlatform('demo_app_android', '/workspace/worktrees/task')).toBe('android');
    expect(inferRepositoryPlatform('demo_app_harmony', '/workspace/worktrees/task')).toBe('harmony');
    expect(inferRepositoryPlatform('demo_app_ios', '/workspace/worktrees/task')).toBe('ios');
    expect(inferRepositoryPlatform('tooling', '/workspace/repo')).toBe('other');
  });

  it('distinguishes base repositories and linked worktrees', () => {
    const root = '/workspace/demoapp';
    expect(inferRepositoryKind('/workspace/demoapp/bases/android/demo_app_android', root)).toBe('base');
    expect(inferRepositoryKind('/workspace/demoapp/worktrees/feature-a', root)).toBe('worktree');
    expect(inferRepositoryKind('/workspace/other/repo', root)).toBe('repository');
  });

  it('uses the top-level worktree directory as the display name for nested repos', () => {
    expect(
      getRepositoryDisplayName(
        '/workspace/demoapp/worktrees/feature_x/android/demo_app_android',
        '/workspace/demoapp',
      ),
    ).toBe('feature_x');
    expect(
      getRepositoryDisplayName(
        '/workspace/demoapp/worktrees/feature_x/android/demo_app_android',
        '/workspace',
      ),
    ).toBe('feature_x');
  });

  it('creates stable path-derived ids', () => {
    expect(createRepositoryId('/workspace/repo')).toBe(createRepositoryId('/workspace/repo'));
    expect(createRepositoryId('/workspace/repo')).not.toBe(
      createRepositoryId('/workspace/another-repo'),
    );
  });

  it('discovers nested repositories when the workspace root is itself a Git repository', async () => {
    const workspaceRoot = await realpath(await mkdtemp(join(tmpdir(), 'codeeye-workspace-')));
    temporaryDirectories.push(workspaceRoot);

    const baseRepository = join(workspaceRoot, 'demoapp', 'bases', 'android', 'demo_app_android');
    const nestedWorktree = join(
      workspaceRoot,
      'demoapp',
      'worktrees',
      'feature_x',
      'android',
      'demo_app_android',
    );
    const runtimeRepository = join(workspaceRoot, 'runs', 'smoke', 'repo');

    await createGitRepository(workspaceRoot);
    await Promise.all([
      createGitRepository(baseRepository),
      createGitRepository(nestedWorktree),
      createGitRepository(runtimeRepository),
    ]);

    const repositories = await discoverRepositories(nestedWorktree, workspaceRoot);
    const repositoryPaths = repositories.map((repository) => repository.path);

    expect(repositoryPaths).toContain(workspaceRoot);
    expect(repositoryPaths).toContain(baseRepository);
    expect(repositoryPaths).toContain(nestedWorktree);
    expect(repositoryPaths).not.toContain(runtimeRepository);
  });

  it('discovers checkouts linked into the workspace and shows them at the link location', async () => {
    const sandbox = await realpath(await mkdtemp(join(tmpdir(), 'codeeye-links-')));
    temporaryDirectories.push(sandbox);
    const workspaceRoot = join(sandbox, 'workspace');
    const externalRepository = join(sandbox, 'elsewhere', 'demo_app_ios');
    await createGitRepository(workspaceRoot);
    await createGitRepository(externalRepository);
    await mkdir(join(workspaceRoot, 'repos', 'client'), { recursive: true });
    await symlink(externalRepository, join(workspaceRoot, 'repos', 'client', 'demo_app_ios'));
    // A link back to an ancestor must not loop or duplicate.
    await symlink(workspaceRoot, join(workspaceRoot, 'repos', 'loop'));

    const repositories = await discoverRepositories(workspaceRoot, workspaceRoot);
    const linked = repositories.filter((repository) => repository.path === externalRepository);

    expect(linked).toHaveLength(1);
    expect(linked[0].relativePath).toBe(join('repos', 'client', 'demo_app_ios'));
    expect(linked[0].platform).toBe('ios');
    expect(repositories.filter((repository) => repository.path === workspaceRoot)).toHaveLength(1);
  });
});
