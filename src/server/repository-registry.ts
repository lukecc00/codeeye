import { createHash } from 'crypto';
import { access, readdir, realpath } from 'fs/promises';
import { basename, relative, resolve, sep } from 'path';

import { simpleGit } from 'simple-git';

import type { RepositoryInfo, RepositoryKind, RepositoryPlatform } from '../types/diff.js';

const DISCOVERY_MAX_DEPTH = 6;
const GIT_COMMAND_TIMEOUT_MS = 30_000;
const SKIPPED_DIRECTORIES = new Set([
  '.git',
  '.gradle',
  '.idea',
  '.repo',
  '.swiftpm',
  'Pods',
  'build',
  'dist',
  'node_modules',
  'runs',
  'vendor',
]);

const PLATFORM_ORDER: RepositoryPlatform[] = ['android', 'harmony', 'ios', 'other'];

function createGit(repositoryPath: string) {
  return simpleGit(repositoryPath, {
    timeout: { block: GIT_COMMAND_TIMEOUT_MS },
  });
}

export function createRepositoryId(repositoryPath: string): string {
  return createHash('sha256').update(resolve(repositoryPath)).digest('hex').slice(0, 16);
}

export function parseRepositoryName(remoteUrl: string | undefined, repositoryPath: string): string {
  if (!remoteUrl) return basename(repositoryPath);

  const normalized = remoteUrl.replace(/\\/g, '/').replace(/\.git$/u, '');
  const match = normalized.match(/(?:[:/])([^/:]+)$/u);
  return match?.[1] || basename(repositoryPath);
}

export function inferRepositoryPlatform(
  repositoryName: string,
  repositoryPath: string,
): RepositoryPlatform {
  const value = `${repositoryName} ${repositoryPath}`.toLowerCase();
  if (value.includes('harmony') || value.includes('ohos')) return 'harmony';
  if (value.includes('ios')) return 'ios';
  if (value.includes('android')) return 'android';
  return 'other';
}

export function inferRepositoryKind(
  repositoryPath: string,
  workspaceRoot?: string,
): RepositoryKind {
  const normalized = repositoryPath.split(sep).join('/');
  const workspaceRelative = workspaceRoot
    ? relative(resolve(workspaceRoot), resolve(repositoryPath)).split(sep).join('/')
    : normalized;

  if (workspaceRelative.startsWith('worktrees/') || normalized.includes('/worktrees/')) {
    return 'worktree';
  }
  if (workspaceRelative.startsWith('bases/') || normalized.includes('/bases/')) {
    return 'base';
  }
  return 'repository';
}

export function getRepositoryDisplayName(repositoryPath: string, workspaceRoot?: string): string {
  if (!workspaceRoot) return basename(repositoryPath);

  const pathParts = relative(resolve(workspaceRoot), resolve(repositoryPath)).split(sep);
  const worktreesIndex = pathParts.indexOf('worktrees');
  if (worktreesIndex >= 0 && pathParts[worktreesIndex + 1]) {
    return pathParts[worktreesIndex + 1];
  }
  return basename(repositoryPath);
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function collectRepositoryPaths(
  directory: string,
  depth: number,
  repositories: Set<string>,
): Promise<void> {
  if (depth > DISCOVERY_MAX_DEPTH) return;

  if (await pathExists(resolve(directory, '.git'))) {
    repositories.add(await realpath(directory));
    // A workspace container can itself be a Git repository while also owning
    // independent repositories below it. Keep scanning only at the requested
    // root; once a nested repository is found, stop before walking its source
    // tree and generated directories.
    if (depth > 0) return;
  }

  if (depth === DISCOVERY_MAX_DEPTH) return;

  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }

  await Promise.all(
    entries
      .filter(
        (entry) =>
          entry.isDirectory() &&
          !entry.name.startsWith('.') &&
          !SKIPPED_DIRECTORIES.has(entry.name),
      )
      .map((entry) =>
        collectRepositoryPaths(resolve(directory, entry.name), depth + 1, repositories),
      ),
  );
}

async function resolveDefaultBranch(
  repositoryPath: string,
  localBranches: string[],
): Promise<string | undefined> {
  const git = createGit(repositoryPath);
  try {
    const originHead = await git.raw(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
    const value = originHead.trim();
    if (value) return value;
  } catch {
    // Fall through to common branch names.
  }

  for (const name of ['alpha', 'main', 'master']) {
    if (localBranches.includes(name)) return name;
    try {
      await git.raw(['show-ref', '--verify', '--quiet', `refs/remotes/origin/${name}`]);
      return `origin/${name}`;
    } catch {
      // Continue to the next common branch.
    }
  }

  return undefined;
}

export async function inspectRepository(
  repositoryPath: string,
  workspaceRoot?: string,
): Promise<RepositoryInfo> {
  const resolvedPath = await realpath(resolve(repositoryPath));
  const git = createGit(resolvedPath);
  const [branchSummary, remoteConfig, branchRef] = await Promise.all([
    git.branchLocal(),
    git.getConfig('remote.origin.url'),
    git.revparse(['--abbrev-ref', 'HEAD']).catch(() => 'HEAD'),
  ]);
  const localBranches = Object.keys(branchSummary.branches);
  const currentBranch = branchRef.trim() === 'HEAD' ? '(detached HEAD)' : branchRef.trim();
  const remoteUrl = remoteConfig.value || undefined;
  const repositoryName = parseRepositoryName(remoteUrl, resolvedPath);
  const root = workspaceRoot ? await realpath(resolve(workspaceRoot)) : undefined;
  const relativePath = root ? relative(root, resolvedPath) || '.' : basename(resolvedPath);

  return {
    id: createRepositoryId(resolvedPath),
    name: getRepositoryDisplayName(resolvedPath, root),
    repositoryName,
    platform: inferRepositoryPlatform(repositoryName, resolvedPath),
    kind: inferRepositoryKind(resolvedPath, root),
    path: resolvedPath,
    relativePath,
    currentBranch,
    defaultBranch: await resolveDefaultBranch(resolvedPath, localBranches),
    remoteUrl,
  };
}

export async function discoverRepositories(
  initialRepositoryPath: string,
  workspaceRoot?: string,
): Promise<RepositoryInfo[]> {
  const repositoryPaths = new Set<string>();
  const resolvedInitialRepositoryPath = await realpath(resolve(initialRepositoryPath));
  const resolvedWorkspaceRoot = workspaceRoot ? await realpath(resolve(workspaceRoot)) : undefined;
  repositoryPaths.add(resolvedInitialRepositoryPath);

  if (resolvedWorkspaceRoot) {
    await collectRepositoryPaths(resolvedWorkspaceRoot, 0, repositoryPaths);
  }

  const repositories: RepositoryInfo[] = [];
  for (const repositoryPath of repositoryPaths) {
    try {
      repositories.push(await inspectRepository(repositoryPath, resolvedWorkspaceRoot));
    } catch (error) {
      console.warn(`跳过无法读取的 Git 仓库 ${repositoryPath}:`, error);
    }
  }

  return repositories.sort((left, right) => {
    const platformDifference =
      PLATFORM_ORDER.indexOf(left.platform) - PLATFORM_ORDER.indexOf(right.platform);
    if (platformDifference !== 0) return platformDifference;

    const kindDifference = left.kind.localeCompare(right.kind);
    if (kindDifference !== 0) return kindDifference;

    return left.name.localeCompare(right.name, 'zh-CN');
  });
}
