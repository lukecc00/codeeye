import { createHash } from 'crypto';
import { access, readdir, realpath, stat } from 'fs/promises';
import { basename, isAbsolute, relative, resolve, sep } from 'path';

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

async function isDirectoryEntry(
  directory: string,
  entry: { name: string; isDirectory(): boolean; isSymbolicLink(): boolean },
): Promise<boolean> {
  if (entry.isDirectory()) return true;
  if (!entry.isSymbolicLink()) return false;
  // Workspaces often link existing checkouts in place (repos/<group>/<repo> -> elsewhere).
  try {
    return (await stat(resolve(directory, entry.name))).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Collects repositories below `directory`, keyed by physical path. The value is
 * the path as seen from the workspace root, so linked checkouts keep their
 * workspace location for display. `visited` holds physical directories already
 * walked, which stops symlink cycles and duplicate walks.
 */
async function collectRepositoryPaths(
  directory: string,
  depth: number,
  repositories: Map<string, string>,
  visited: Set<string> = new Set(),
): Promise<void> {
  if (depth > DISCOVERY_MAX_DEPTH) return;

  let physicalDirectory: string;
  try {
    physicalDirectory = await realpath(directory);
  } catch {
    return;
  }
  if (visited.has(physicalDirectory)) return;
  visited.add(physicalDirectory);

  if (await pathExists(resolve(directory, '.git'))) {
    if (!repositories.has(physicalDirectory)) repositories.set(physicalDirectory, directory);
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

  const children: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name)) continue;
    if (await isDirectoryEntry(directory, entry)) children.push(resolve(directory, entry.name));
  }

  await Promise.all(
    children.map((child) => collectRepositoryPaths(child, depth + 1, repositories, visited)),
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

function isInside(root: string, path: string): boolean {
  const value = relative(root, path);
  return value === '' || (value !== '..' && !value.startsWith(`..${sep}`) && !isAbsolute(value));
}

export async function inspectRepository(
  repositoryPath: string,
  workspaceRoot?: string,
  workspacePath?: string,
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
  // A checkout linked into the workspace is shown at its link location.
  const logicalPath =
    root && workspacePath && isInside(root, resolve(workspacePath)) ? resolve(workspacePath) : resolvedPath;
  const relativePath = root ? relative(root, logicalPath) || '.' : basename(resolvedPath);

  return {
    id: createRepositoryId(resolvedPath),
    name: getRepositoryDisplayName(logicalPath, root),
    repositoryName,
    platform: inferRepositoryPlatform(repositoryName, logicalPath),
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
  const repositoryPaths = new Map<string, string>();
  const resolvedWorkspaceRoot = workspaceRoot ? await realpath(resolve(workspaceRoot)) : undefined;

  if (resolvedWorkspaceRoot) {
    await collectRepositoryPaths(resolvedWorkspaceRoot, 0, repositoryPaths);
  }
  const resolvedInitialRepositoryPath = await realpath(resolve(initialRepositoryPath));
  if (!repositoryPaths.has(resolvedInitialRepositoryPath)) {
    repositoryPaths.set(resolvedInitialRepositoryPath, resolve(initialRepositoryPath));
  }

  const repositories: RepositoryInfo[] = [];
  for (const [repositoryPath, workspacePath] of repositoryPaths) {
    try {
      repositories.push(await inspectRepository(repositoryPath, resolvedWorkspaceRoot, workspacePath));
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
