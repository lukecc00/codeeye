import { simpleGit, type SimpleGit } from 'simple-git';
import { execFile } from 'child_process';
import { copyFile, mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { isAbsolute, join, resolve, sep } from 'path';
import type { ExecFileException } from 'child_process';

import { validateDiffArguments, shortHash, createCommitRangeString } from '../cli/utils.js';
import {
  type DiffChunk,
  type DiffFile,
  type DiffLine,
  type DiffResponse,
  type DiffSelection,
} from '../types/diff.js';
import {
  createDiffSelection,
  getMergeBaseTargetRef,
  normalizeBaseMode,
} from '../utils/diffSelection.js';

import { isGeneratedFile } from './generated-file-check.js';

const GIT_COMMAND_TIMEOUT_MS = 30_000;
const MAX_UNTRACKED_DIFF_FILES = 500;
const MAX_UNTRACKED_DIFF_CHARS = 32 * 1024 * 1024;
const GIT_DIFF_MAX_BUFFER = 50 * 1024 * 1024;
export const DEFAULT_REVISION_COMMIT_LIMIT = 1000;

interface ExecFileError extends Error {
  code?: number | string;
  stdout?: string | Buffer;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractGitApplyProblemPaths(message: string): string[] {
  const paths = new Set<string>();
  for (const line of message.split('\n')) {
    const trimmedLine = line.trim();
    const patchFailedMatch = trimmedLine.match(/^error: patch failed: (.+):\d+$/);
    const patchDoesNotApplyMatch = trimmedLine.match(/^error: (.+): patch does not apply$/);
    const missingIndexMatch = trimmedLine.match(/^error: (.+): does not exist in index$/);
    const conflictMatch = trimmedLine.match(/^Applied patch to '(.+)' with conflicts\.$/);
    const path =
      patchFailedMatch?.[1] ??
      patchDoesNotApplyMatch?.[1] ??
      missingIndexMatch?.[1] ??
      conflictMatch?.[1];
    if (path) {
      paths.add(path);
    }
  }
  return [...paths];
}

function extractUnmergedIndexPaths(output: string): string[] {
  const paths = new Set<string>();
  for (const entry of output.split('\0')) {
    const tabIndex = entry.indexOf('\t');
    if (tabIndex >= 0) {
      paths.add(entry.slice(tabIndex + 1));
    }
  }
  return [...paths];
}

function executeGit(
  repositoryPath: string,
  args: string[],
  env?: Record<string, string>,
  input?: string,
): Promise<string> {
  return new Promise((resolveOutput, reject) => {
    const child = execFile(
      'git',
      args,
      {
        cwd: repositoryPath,
        env: { ...process.env, ...env },
        timeout: GIT_COMMAND_TIMEOUT_MS,
        maxBuffer: GIT_DIFF_MAX_BUFFER,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr.trim() || error.message));
          return;
        }
        resolveOutput(stdout);
      },
    );
    if (input !== undefined) {
      child.stdin?.end(input);
    }
  });
}

export class GitDiffParser {
  private git: SimpleGit;
  private repoPath: string;
  private readonly resolvedCommitCache = new Map<string, { value: string; expiresAt: number }>();
  private static readonly RESOLVED_COMMIT_CACHE_TTL_MS = 5_000;
  private static readonly GENERATED_HEADER_SCAN_BYTES = 4 * 1024;
  private static readonly GITATTRIBUTES_CHECK_CHUNK_SIZE = 200;

  constructor(repoPath = process.cwd()) {
    this.repoPath = repoPath;
    this.git = simpleGit(repoPath, { timeout: { block: GIT_COMMAND_TIMEOUT_MS } });
  }

  private normalizeRepositoryRelativePath(filepath: string): string {
    if (filepath.length === 0) {
      throw new Error('文件路径无效');
    }

    const normalizedFilepath = filepath.replace(/\\/g, '/');
    const hasParentTraversal = normalizedFilepath.split('/').some((segment) => segment === '..');
    if (isAbsolute(filepath) || normalizedFilepath.startsWith('/') || hasParentTraversal) {
      throw new Error('文件路径超出仓库范围');
    }

    const repositoryPath = resolve(this.repoPath);
    const resolvedPath = resolve(repositoryPath, normalizedFilepath);
    if (resolvedPath !== repositoryPath && !resolvedPath.startsWith(`${repositoryPath}${sep}`)) {
      throw new Error('文件路径超出仓库范围');
    }

    return normalizedFilepath;
  }

  private async resolveBaseCommitish(selection: DiffSelection): Promise<string> {
    if (normalizeBaseMode(selection.baseMode) !== 'merge-base') {
      return selection.baseCommitish;
    }

    const targetRef = getMergeBaseTargetRef(selection.targetCommitish);
    const mergeBase = await this.git.raw(['merge-base', targetRef, selection.baseCommitish]);
    const resolved = mergeBase.trim();
    if (!resolved) {
      throw new Error(`${targetRef} 与 ${selection.baseCommitish} 没有共同祖先`);
    }
    return resolved;
  }

  private async isAncestorCommit(
    ancestorCommit: string,
    descendantCommit: string,
  ): Promise<boolean> {
    try {
      await executeGit(this.repoPath, [
        'merge-base',
        '--is-ancestor',
        ancestorCommit,
        descendantCommit,
      ]);
      return true;
    } catch {
      return false;
    }
  }

  private async getCurrentUserCommitIds(
    revisionRange: string,
    currentUserName: string,
    currentUserEmail: string,
  ): Promise<string[]> {
    const normalizedEmail = currentUserEmail.trim().toLowerCase();
    const normalizedName = currentUserName.trim().toLowerCase();
    const authorPattern = currentUserEmail.trim() || currentUserName.trim();
    if (!authorPattern) {
      return [];
    }

    const output = await this.git.raw([
      'log',
      '--date-order',
      '--no-merges',
      '--regexp-ignore-case',
      `--author=${escapeRegExp(authorPattern)}`,
      '--format=%H%x00%an%x00%ae%x1e',
      revisionRange,
    ]);
    return output
      .split('\x1e')
      .map((record) => record.trim())
      .filter(Boolean)
      .map((record) => {
        const [hash = '', authorName = '', authorEmail = ''] = record.split('\x00');
        return { hash, authorName, authorEmail };
      })
      .filter(({ hash, authorName, authorEmail }) => {
        if (!hash) {
          return false;
        }
        if (normalizedEmail) {
          return authorEmail.trim().toLowerCase() === normalizedEmail;
        }
        return Boolean(normalizedName) && authorName.trim().toLowerCase() === normalizedName;
      })
      .map(({ hash }) => hash);
  }

  private async restorePathFromIndexEntry(
    path: string,
    sourceEntry: string,
    env: Record<string, string>,
  ): Promise<void> {
    await executeGit(this.repoPath, ['update-index', '--force-remove', '--', path], env);
    const stageZero = sourceEntry
      .split('\n')
      .map((line) => line.match(/^(\d+) ([0-9a-f]+) 0\t/))
      .find((match): match is RegExpMatchArray => Boolean(match));
    if (stageZero) {
      await executeGit(
        this.repoPath,
        ['update-index', '--add', '--cacheinfo', `${stageZero[1]},${stageZero[2]},${path}`],
        env,
      );
    }
  }

  private async createSelectedCommitsDiff(
    baseCommitish: string,
    targetCommitish: string,
    commitIds: string[],
    ignoreWhitespace: boolean,
    contextLines?: number,
  ): Promise<{
    diffRaw: string;
    syntheticBaseHash: string;
    targetHash: string;
    warnings: string[];
  }> {
    if (commitIds.length === 0) {
      throw new Error('个人提交模式至少需要选择一个提交');
    }
    const uniqueCommitIds = [...new Set(commitIds)];

    const baseHash = (await executeGit(this.repoPath, ['rev-parse', baseCommitish])).trim();
    const targetHash = (await executeGit(this.repoPath, ['rev-parse', targetCommitish])).trim();
    const resolvedCommitIds: string[] = [];
    for (const commitId of uniqueCommitIds) {
      const resolved = (
        await executeGit(this.repoPath, ['rev-parse', `${commitId}^{commit}`])
      ).trim();
      const isReachableFromTarget = await this.isAncestorCommit(resolved, targetHash);
      const isAlreadyInBase = await this.isAncestorCommit(resolved, baseHash);
      if (!isReachableFromTarget || isAlreadyInBase) {
        throw new Error(`提交 ${commitId} 不在当前基准与目标之间`);
      }
      resolvedCommitIds.push(resolved);
    }
    const resolvedCommitIdSet = new Set(resolvedCommitIds);

    const orderedCommitIds = (
      await executeGit(
        this.repoPath,
        ['rev-list', '--topo-order', '--stdin', '--not', baseHash],
        undefined,
        `${resolvedCommitIds.join('\n')}\n`,
      )
    )
      .split('\n')
      .filter((commitId) => resolvedCommitIdSet.has(commitId));
    const snapshotRoot = await mkdtemp(join(tmpdir(), 'codeeye-commit-scope-'));
    const indexFile = join(snapshotRoot, 'index');
    const env = { GIT_INDEX_FILE: indexFile };
    const warnings: string[] = [];

    try {
      // Start from the complete target tree and remove only the selected commits.
      // This preserves files and context introduced by teammate commits, allowing a
      // selected commit to depend on merged work without forcing that work into the diff.
      await executeGit(this.repoPath, ['read-tree', targetHash], env);
      for (const commitId of orderedCommitIds) {
        const parents = (await executeGit(this.repoPath, ['show', '-s', '--format=%P', commitId]))
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        const parent = parents[0];
        if (!parent) {
          throw new Error(`无法处理根提交 ${commitId.substring(0, 7)}`);
        }

        const commitPatch = await executeGit(this.repoPath, [
          'diff',
          '--binary',
          '--full-index',
          '--no-renames',
          commitId,
          parent,
        ]);
        if (!commitPatch.trim()) {
          continue;
        }

        const probeIndexFile = join(snapshotRoot, `probe-${commitId}`);
        const probeEnv = { GIT_INDEX_FILE: probeIndexFile };
        await copyFile(indexFile, probeIndexFile);
        let fallbackChangedPaths: string[] | undefined;
        try {
          await executeGit(
            this.repoPath,
            ['apply', '--cached', '--3way', '--whitespace=nowarn', '-'],
            probeEnv,
            commitPatch,
          );
          await copyFile(probeIndexFile, indexFile);
          continue;
        } catch (error) {
          const failedPathSet = new Set(
            extractGitApplyProblemPaths(error instanceof Error ? error.message : ''),
          );
          extractUnmergedIndexPaths(
            await executeGit(this.repoPath, ['ls-files', '-u', '-z'], probeEnv).catch(() => ''),
          ).forEach((path) => failedPathSet.add(path));
          (
            await executeGit(
              this.repoPath,
              ['diff', '--cached', '--name-only', '--diff-filter=U', '-z'],
              probeEnv,
            ).catch(() => '')
          )
            .split('\0')
            .filter(Boolean)
            .forEach((path) => failedPathSet.add(path));

          if (failedPathSet.size > 0) {
            const changedPaths = (
              await executeGit(
                this.repoPath,
                ['diff', '--name-only', '--no-renames', '-z', parent, commitId, '--'],
                env,
              )
            )
              .split('\0')
              .filter(Boolean);
            const retryPaths = changedPaths.filter((path) => !failedPathSet.has(path));
            for (const path of failedPathSet) {
              warnings.push(`${commitId.substring(0, 7)}:${path}`);
            }
            if (retryPaths.length === 0) {
              continue;
            }

            const retryPatch = await executeGit(this.repoPath, [
              'diff',
              '--binary',
              '--full-index',
              '--no-renames',
              commitId,
              parent,
              '--',
              ...retryPaths,
            ]);
            if (!retryPatch.trim()) {
              continue;
            }

            const retryIndexFile = join(snapshotRoot, `retry-${commitId}`);
            const retryEnv = { GIT_INDEX_FILE: retryIndexFile };
            await copyFile(indexFile, retryIndexFile);
            try {
              await executeGit(
                this.repoPath,
                ['apply', '--cached', '--3way', '--whitespace=nowarn', '-'],
                retryEnv,
                retryPatch,
              );
              await copyFile(retryIndexFile, indexFile);
              continue;
            } catch {
              fallbackChangedPaths = retryPaths;
            }
          }
          // Fall back to the path-level isolation strategy when Git cannot leave
          // a mergeable index we can salvage. It is slower, but still keeps clean
          // paths from the same commit isolated.
        }

        const changedPaths =
          fallbackChangedPaths ??
          (
            await executeGit(
              this.repoPath,
              ['diff', '--name-only', '--no-renames', '-z', parent, commitId, '--'],
              env,
            )
          )
            .split('\0')
            .filter(Boolean);
        for (const path of changedPaths) {
          const previousEntry = await executeGit(
            this.repoPath,
            ['ls-files', '-s', '--', path],
            env,
          );
          const patch = await executeGit(this.repoPath, [
            'diff',
            '--binary',
            '--full-index',
            '--no-renames',
            commitId,
            parent,
            '--',
            path,
          ]);
          if (!patch.trim()) continue;

          try {
            await executeGit(
              this.repoPath,
              ['apply', '--cached', '--3way', '--whitespace=nowarn', '-'],
              env,
              patch,
            );
          } catch {
            // Keep the path exactly as it was before this reverse application.
            // This lets clean paths from the same commit remain isolated while
            // paths changed or migrated by later commits stay as target context.
            await this.restorePathFromIndexEntry(path, previousEntry, env);
            warnings.push(`${commitId.substring(0, 7)}:${path}`);
          }
        }
      }

      const treeHash = (await executeGit(this.repoPath, ['write-tree'], env)).trim();
      const syntheticBaseHash = (
        await executeGit(
          this.repoPath,
          ['commit-tree', treeHash, '-p', baseHash, '-m', 'CodeEye selected commits baseline'],
          {
            ...env,
            GIT_AUTHOR_NAME: 'CodeEye',
            GIT_AUTHOR_EMAIL: 'codeeye@example.invalid',
            GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
            GIT_COMMITTER_NAME: 'CodeEye',
            GIT_COMMITTER_EMAIL: 'codeeye@example.invalid',
            GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z',
          },
        )
      ).trim();
      const diffArgs = ['diff', syntheticBaseHash, targetHash];
      if (ignoreWhitespace) diffArgs.push('-w');
      if (contextLines !== undefined) diffArgs.push(`-U${contextLines}`);
      diffArgs.push('--no-ext-diff', '--color=never');
      const diffRaw = await executeGit(this.repoPath, diffArgs);
      return { diffRaw, syntheticBaseHash, targetHash, warnings };
    } finally {
      await rm(snapshotRoot, { recursive: true, force: true });
    }
  }

  async createDefaultWorkingTreeSelection(preferredBase?: string): Promise<DiffSelection> {
    if (preferredBase) {
      try {
        const mergeBase = await this.git.raw(['merge-base', 'HEAD', preferredBase]);
        if (mergeBase.trim()) {
          return createDiffSelection(preferredBase, '.', 'merge-base');
        }
      } catch {
        // Repositories with unrelated histories fall back to the current HEAD.
      }
    }

    return createDiffSelection('HEAD', '.');
  }

  async parseDiff(
    selection: DiffSelection,
    ignoreWhitespace = false,
    contextLines?: number,
    includeUntracked = false,
  ): Promise<DiffResponse> {
    const { targetCommitish, baseCommitish } = selection;
    const requestedBaseMode =
      normalizeBaseMode(selection.baseMode) === 'merge-base' ? 'merge-base' : undefined;

    try {
      // Validate arguments
      const validation = validateDiffArguments(targetCommitish, baseCommitish);
      if (!validation.valid) {
        throw new Error(validation.error);
      }

      const effectiveBaseCommitish = await this.resolveBaseCommitish(selection);
      let resolvedCommit: string;
      let diffArgs: string[] = [];
      let resolvedBaseCommitish = effectiveBaseCommitish;
      let resolvedTargetCommitish = targetCommitish;
      let attributesRef = targetCommitish;
      let precomputedDiffRaw: string | undefined;
      let selectionWarnings: string[] | undefined;

      if (selection.commitIds?.length) {
        if (['.', 'working', 'staged'].includes(targetCommitish)) {
          throw new Error('个人提交模式的目标必须是分支或提交');
        }
        const selectedDiff = await this.createSelectedCommitsDiff(
          effectiveBaseCommitish,
          targetCommitish,
          selection.commitIds,
          ignoreWhitespace,
          contextLines,
        );
        resolvedBaseCommitish = selectedDiff.syntheticBaseHash;
        resolvedTargetCommitish = selectedDiff.targetHash;
        resolvedCommit = `${selection.commitIds.length} 个选定提交（${shortHash(selectedDiff.syntheticBaseHash)}...${shortHash(selectedDiff.targetHash)}）`;
        attributesRef = selectedDiff.targetHash;
        precomputedDiffRaw = selectedDiff.diffRaw;
        selectionWarnings = selectedDiff.warnings.length > 0 ? selectedDiff.warnings : undefined;
      } else if (targetCommitish === 'working') {
        // Show unstaged changes (working vs staged)
        resolvedCommit = '工作区（未暂存更改）';
        diffArgs = [];
      } else if (targetCommitish === 'staged') {
        // Show staged changes against base commit
        const baseHash = await this.git.revparse([effectiveBaseCommitish]);
        resolvedCommit = `${shortHash(baseHash)} 对比暂存区（已暂存更改）`;
        resolvedBaseCommitish = shortHash(baseHash);
        diffArgs = ['--cached', effectiveBaseCommitish];
      } else if (targetCommitish === '.') {
        // Show all uncommitted changes against base commit
        const baseHash = await this.git.revparse([effectiveBaseCommitish]);
        resolvedCommit = `${shortHash(baseHash)} 对比工作区（全部未提交更改）`;
        resolvedBaseCommitish = shortHash(baseHash);
        diffArgs = [effectiveBaseCommitish];
      } else {
        // Both are regular commits: standard commit-to-commit comparison
        const targetHash = await this.git.revparse([targetCommitish]);
        const baseHash = await this.git.revparse([effectiveBaseCommitish]);
        resolvedCommit = createCommitRangeString(shortHash(baseHash), shortHash(targetHash));
        resolvedBaseCommitish = shortHash(baseHash);
        resolvedTargetCommitish = shortHash(targetHash);
        attributesRef = targetHash;
        diffArgs = [baseHash, targetHash];
      }

      if (!precomputedDiffRaw) {
        if (ignoreWhitespace) {
          diffArgs.push('-w');
        }

        if (contextLines !== undefined) {
          diffArgs.push(`-U${contextLines}`);
        }

        // Ignore external diff-tools to unify output.
        // https://github.com/yoshiko-pg/difit/issues/19
        diffArgs.push('--no-ext-diff', '--color=never');
      }

      // Single git invocation for better startup latency on large repositories.
      let diffRaw = precomputedDiffRaw ?? (await this.git.diff(diffArgs));
      if (includeUntracked && (targetCommitish === '.' || targetCommitish === 'working')) {
        const untrackedDiffRaw = await this.createUntrackedDiffText(ignoreWhitespace, contextLines);
        diffRaw = [diffRaw, untrackedDiffRaw].filter(Boolean).join('\n');
      }
      const files = await this.markGitattributesGeneratedFiles(
        this.parseUnifiedDiff(diffRaw),
        attributesRef,
      );

      return {
        commit: resolvedCommit,
        files,
        isEmpty: files.length === 0,
        baseCommitish: resolvedBaseCommitish,
        targetCommitish: resolvedTargetCommitish,
        requestedBaseCommitish: baseCommitish,
        requestedTargetCommitish: targetCommitish,
        requestedBaseMode,
        requestedCommitIds: selection.commitIds,
        selectionWarnings,
      };
    } catch (error) {
      throw new Error(
        `解析 ${targetCommitish} 与 ${baseCommitish} 的差异失败：${error instanceof Error ? error.message : '未知错误'}`,
      );
    }
  }

  private async listUntrackedFiles(): Promise<string[]> {
    const output = await this.git.raw(['ls-files', '--others', '--exclude-standard', '-z']);
    return output
      .split('\0')
      .filter(Boolean)
      .map((path) => this.normalizeRepositoryRelativePath(path));
  }

  private async execGitDiff(args: string[]): Promise<string> {
    const childProcess: typeof import('child_process') = await import('child_process');
    return new Promise((resolveDiff, reject) => {
      childProcess.execFile(
        'git',
        args,
        {
          cwd: this.repoPath,
          encoding: 'utf8',
          maxBuffer: GIT_DIFF_MAX_BUFFER,
          timeout: GIT_COMMAND_TIMEOUT_MS,
        },
        (error: ExecFileException | null, stdout: string) => {
          const output = stdout;
          if (!error) {
            resolveDiff(output);
            return;
          }

          const execError = error as ExecFileError;
          const errorOutput =
            typeof execError.stdout === 'string'
              ? execError.stdout
              : execError.stdout?.toString('utf8');
          if (execError.code === 1 && (errorOutput || output)) {
            resolveDiff(errorOutput ?? output);
            return;
          }

          reject(error);
        },
      );
    });
  }

  private async createUntrackedDiffText(
    ignoreWhitespace: boolean,
    contextLines?: number,
  ): Promise<string> {
    // One git process per file: bound both the count and the total size so a directory of
    // generated, non-ignored files cannot spawn thousands of processes on every refresh.
    const untrackedFiles = (await this.listUntrackedFiles()).slice(0, MAX_UNTRACKED_DIFF_FILES);
    const diffParts: string[] = [];
    let totalLength = 0;

    for (const file of untrackedFiles) {
      if (totalLength >= MAX_UNTRACKED_DIFF_CHARS) break;
      const args = ['diff', '--no-index', '--no-ext-diff', '--color=never'];
      if (ignoreWhitespace) {
        args.push('-w');
      }
      if (contextLines !== undefined) {
        args.push(`-U${contextLines}`);
      }
      args.push('--', '/dev/null', file);

      const diff = await this.execGitDiff(args);
      if (diff.trim()) {
        diffParts.push(diff.trimEnd());
        totalLength += diff.length;
      }
    }

    return diffParts.join('\n');
  }

  private parseUnifiedDiff(diffText: string): DiffFile[] {
    const files: DiffFile[] = [];
    const fileBlocks = diffText.split(/^diff --git /m).slice(1);

    if (fileBlocks.length > 0) {
      for (const fileBlock of fileBlocks) {
        const block = `diff --git ${fileBlock}`;
        const file = this.parseFileBlock(block);
        if (file) {
          files.push(file);
        }
      }

      return files;
    }

    for (const fileBlock of this.splitPlainUnifiedDiff(diffText)) {
      const file = this.parseFileBlock(fileBlock, 'plain');
      if (file) {
        files.push(file);
      }
    }

    return files;
  }

  private splitPlainUnifiedDiff(diffText: string): string[] {
    const lines = diffText.split(/\r?\n/);
    const blocks: string[] = [];
    let blockStart: number | null = null;
    let remainingOldLines = 0;
    let remainingNewLines = 0;

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];

      if (blockStart !== null && line.startsWith('@@')) {
        const match = line.match(/@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
        if (match) {
          remainingOldLines = parseInt(match[2] ?? '1');
          remainingNewLines = parseInt(match[4] ?? '1');
        }
        continue;
      }

      if (blockStart !== null && (remainingOldLines > 0 || remainingNewLines > 0)) {
        if (line.startsWith('\\')) {
          continue;
        }
        if (line.startsWith('+')) {
          remainingNewLines--;
        } else if (line.startsWith('-')) {
          remainingOldLines--;
        } else if (line.startsWith(' ')) {
          remainingOldLines--;
          remainingNewLines--;
        }
        continue;
      }

      if (line.startsWith('--- ') && lines[index + 1]?.startsWith('+++ ')) {
        if (blockStart !== null) {
          blocks.push(lines.slice(blockStart, index).join('\n'));
        }
        blockStart = index;
      }
    }

    if (blockStart !== null) {
      blocks.push(lines.slice(blockStart).join('\n'));
    }

    return blocks;
  }

  private getGitattributesSourceArgs(ref: string): string[] {
    if (ref === 'working' || ref === '.') {
      return [];
    }

    if (ref === 'staged') {
      return ['--cached'];
    }

    return ['--source', ref];
  }

  private parseGitattributesGeneratedOutput(output: string): Set<string> {
    const generatedPaths = new Set<string>();
    const fields = output.split('\0');

    for (let i = 0; i + 2 < fields.length; i += 3) {
      const [path, attribute, value] = fields.slice(i, i + 3);
      if (attribute === 'linguist-generated' && value === 'true') {
        generatedPaths.add(path);
      }
    }

    return generatedPaths;
  }

  private async getGitattributesGeneratedPaths(
    filepaths: string[],
    ref: string,
  ): Promise<Set<string>> {
    if (filepaths.length === 0) {
      return new Set();
    }

    const generatedPaths = new Set<string>();

    try {
      for (let i = 0; i < filepaths.length; i += GitDiffParser.GITATTRIBUTES_CHECK_CHUNK_SIZE) {
        const chunk = filepaths.slice(i, i + GitDiffParser.GITATTRIBUTES_CHECK_CHUNK_SIZE);
        const output = await this.git.raw([
          'check-attr',
          '-z',
          ...this.getGitattributesSourceArgs(ref),
          'linguist-generated',
          '--',
          ...chunk,
        ]);

        if (typeof output !== 'string') {
          continue;
        }

        for (const path of this.parseGitattributesGeneratedOutput(output)) {
          generatedPaths.add(path);
        }
      }

      return generatedPaths;
    } catch {
      return new Set();
    }
  }

  private async markGitattributesGeneratedFiles(
    files: DiffFile[],
    ref: string,
  ): Promise<DiffFile[]> {
    const candidates = files.filter((file) => !file.isGenerated).map((file) => file.path);
    const generatedPaths = await this.getGitattributesGeneratedPaths(candidates, ref);

    if (generatedPaths.size === 0) {
      return files;
    }

    return files.map((file) =>
      generatedPaths.has(file.path) ? { ...file, isGenerated: true } : file,
    );
  }

  private decodeGitPath(
    rawPath: string | undefined,
    stripGitPrefix: boolean = true,
  ): string | undefined {
    if (typeof rawPath !== 'string') {
      return undefined;
    }

    const tabIndex = rawPath.indexOf('\t');
    const pathWithoutTimestamp = tabIndex === -1 ? rawPath : rawPath.slice(0, tabIndex);
    const trimmed =
      pathWithoutTimestamp.startsWith('"') && pathWithoutTimestamp.endsWith('"')
        ? pathWithoutTimestamp.slice(1, -1)
        : pathWithoutTimestamp;

    const gitPrefixes = ['a/', 'b/', 'c/', 'i/', 'w/'];
    let withoutPrefix = trimmed;
    if (stripGitPrefix) {
      for (const prefix of gitPrefixes) {
        if (withoutPrefix.startsWith(prefix)) {
          withoutPrefix = withoutPrefix.slice(prefix.length);
          break;
        }
      }
    }

    if (withoutPrefix === '/dev/null') {
      return undefined;
    }

    const bytes: number[] = [];
    for (let i = 0; i < withoutPrefix.length; i++) {
      const char = withoutPrefix[i];

      if (char === '\\' && i + 1 < withoutPrefix.length) {
        const next = withoutPrefix[i + 1];

        if (/[0-7]/.test(next)) {
          let octal = next;
          let read = 1;

          while (read < 3 && i + 1 + read < withoutPrefix.length) {
            const candidate = withoutPrefix[i + 1 + read];
            if (!/[0-7]/.test(candidate)) {
              break;
            }
            octal += candidate;
            read++;
          }

          bytes.push(parseInt(octal, 8));
          i += read; // Skip consumed digits
          continue;
        }

        switch (next) {
          case 't':
            bytes.push(0x09);
            break;
          case 'n':
            bytes.push(0x0a);
            break;
          case 'r':
            bytes.push(0x0d);
            break;
          case 'b':
            bytes.push(0x08);
            break;
          case 'f':
            bytes.push(0x0c);
            break;
          case 'v':
            bytes.push(0x0b);
            break;
          case 'a':
            bytes.push(0x07);
            break;
          case '\\':
            bytes.push(0x5c);
            break;
          case '"':
            bytes.push(0x22);
            break;
          case ' ':
            bytes.push(0x20);
            break;
          default:
            bytes.push(...Buffer.from(next, 'utf8'));
            break;
        }
        i++; // Skip the escaped character
        continue;
      }

      bytes.push(...Buffer.from(char, 'utf8'));
    }

    return Buffer.from(bytes).toString('utf8');
  }

  private extractPathFromLine(
    line: string | undefined,
    prefix: string,
    stripGitPrefix: boolean = true,
  ): string | undefined {
    if (!line?.startsWith(prefix)) {
      return undefined;
    }

    return this.decodeGitPath(line.slice(prefix.length), stripGitPrefix);
  }

  private parseDiffHeaderPaths(
    headerLine: string,
  ): { oldPath: string | undefined; newPath: string | undefined } | null {
    if (!headerLine.startsWith('diff --git ')) {
      return null;
    }

    const raw = headerLine.slice('diff --git '.length);
    const segments: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < raw.length; i++) {
      const char = raw[i];
      const prevChar = i > 0 ? raw[i - 1] : null;

      if (char === '"' && prevChar !== '\\') {
        inQuotes = !inQuotes;
        current += char;
        continue;
      }

      if (char === ' ' && !inQuotes && prevChar !== '\\') {
        if (current) {
          segments.push(current);
          current = '';
        }
        continue;
      }

      current += char;
    }

    if (current) {
      segments.push(current);
    }

    if (segments.length !== 2) {
      return null;
    }

    const [rawOldPath, rawNewPath] = segments;
    return {
      oldPath: this.decodeGitPath(rawOldPath),
      newPath: this.decodeGitPath(rawNewPath),
    };
  }

  private parseFileBlock(block: string, format: 'git' | 'plain' | null = 'git'): DiffFile | null {
    const lines = block.split('\n');
    const headerLine = lines[0];
    const headerPaths = this.parseDiffHeaderPaths(headerLine);

    const minusLine = lines.find((line) => line.startsWith('--- '));
    const plusLine = lines.find((line) => line.startsWith('+++ '));
    const renameFromLine = lines.find((line) => line.startsWith('rename from '));
    const renameToLine = lines.find((line) => line.startsWith('rename to '));

    const stripGitPrefix = format !== 'plain';
    const plusPath = this.extractPathFromLine(plusLine, '+++ ', stripGitPrefix);
    const minusPath = this.extractPathFromLine(minusLine, '--- ', stripGitPrefix);
    const renameFromPath = this.extractPathFromLine(renameFromLine, 'rename from ');
    const renameToPath = this.extractPathFromLine(renameToLine, 'rename to ');
    const parsedNewPath = renameToPath ?? plusPath ?? headerPaths?.newPath;
    const parsedOldPath = renameFromPath ?? minusPath ?? headerPaths?.oldPath;
    const newPath = parsedNewPath ?? parsedOldPath;
    const oldPath = parsedOldPath ?? newPath;

    if (!newPath) {
      return null;
    }

    const path = newPath;

    let status: DiffFile['status'] = 'modified';

    // Check for new file mode (added files)
    const newFileMode = lines.find((line) => line.startsWith('new file mode'));
    const deletedFileMode = lines.find((line) => line.startsWith('deleted file mode'));

    // Check for /dev/null which indicates added or deleted files
    if (newFileMode || minusLine?.includes('/dev/null')) {
      status = 'added';
    } else if (deletedFileMode || plusLine?.includes('/dev/null')) {
      status = 'deleted';
    } else if (format !== 'plain' && oldPath !== newPath) {
      status = 'renamed';
    }

    // Common properties for all files
    const baseFile = {
      path,
      oldPath: status === 'renamed' && oldPath !== newPath ? oldPath : undefined,
      status,
    };

    // Parse chunks
    const chunks = this.parseChunks(lines);

    const { additions, deletions } = this.countLinesFromChunks(chunks);
    return {
      ...baseFile,
      additions,
      deletions,
      chunks,
      isGenerated: isGeneratedFile(path).isGenerated,
    };
  }

  private countLinesFromChunks(chunks: DiffChunk[]): {
    additions: number;
    deletions: number;
  } {
    let additions = 0;
    let deletions = 0;
    for (const chunk of chunks) {
      for (const line of chunk.lines) {
        if (line.type === 'add') additions++;
        else if (line.type === 'delete') deletions++;
      }
    }
    return { additions, deletions };
  }

  private parseChunks(lines: string[]): DiffChunk[] {
    const chunks: DiffChunk[] = [];
    let currentChunk: DiffChunk | null = null;
    let oldLineNum = 0;
    let newLineNum = 0;

    for (const line of lines) {
      if (line.startsWith('@@')) {
        if (currentChunk) {
          chunks.push(currentChunk);
        }

        const match = line.match(/@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)/);
        if (match) {
          const oldStart = parseInt(match[1]);
          const oldLines = parseInt(match[2] || '1');
          const newStart = parseInt(match[3]);
          const newLines = parseInt(match[4] || '1');

          oldLineNum = oldStart;
          newLineNum = newStart;

          currentChunk = {
            header: line,
            oldStart,
            oldLines,
            newStart,
            newLines,
            lines: [],
          };
        }
      } else if (
        currentChunk &&
        (line.startsWith('+') || line.startsWith('-') || line.startsWith(' '))
      ) {
        const type = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'delete' : 'normal';

        const diffLine: DiffLine = {
          type,
          content: line.slice(1),
          oldLineNumber: type !== 'add' ? oldLineNum : undefined,
          newLineNumber: type !== 'delete' ? newLineNum : undefined,
        };

        currentChunk.lines.push(diffLine);

        if (type !== 'add') oldLineNum++;
        if (type !== 'delete') newLineNum++;
      }
    }

    if (currentChunk) {
      chunks.push(currentChunk);
    }

    return chunks;
  }

  async validateCommit(commitish: string): Promise<boolean> {
    try {
      if (commitish === '.' || commitish === 'working' || commitish === 'staged') {
        // For working directory or staging area, just check if we're in a git repo
        await this.git.status();
        return true;
      }
      await this.git.show([commitish, '--name-only']);
      return true;
    } catch {
      return false;
    }
  }

  parseStdinDiff(diffContent: string): DiffResponse {
    const files = this.parseUnifiedDiff(diffContent);

    return {
      commit: 'stdin diff',
      files,
      isEmpty: files.length === 0,
    };
  }

  async getBlobContent(filepath: string, ref: string): Promise<Buffer> {
    try {
      // For working directory, read directly from filesystem
      if (ref === 'working' || ref === '.') {
        const fs = await import('fs');
        if (filepath.length === 0) {
          throw new Error('文件路径无效');
        }

        const repositoryPath = fs.realpathSync(resolve(this.repoPath));
        const repositoryRoot = `${repositoryPath}${sep}`;
        const absolutePath = fs.realpathSync(resolve(repositoryRoot, filepath.replace(/\\/g, '/')));

        if (!absolutePath.startsWith(repositoryRoot)) {
          throw new Error('文件路径超出仓库范围');
        }

        return fs.readFileSync(absolutePath);
      }

      const normalizedFilepath = this.normalizeRepositoryRelativePath(filepath);

      // For git refs, we need to use child_process to execute git cat-file
      // to properly handle binary data
      const { execFile } = await import('child_process');
      // Async with a timeout: a slow or locked git must not freeze every other request.
      const runGit = (args: string[]) =>
        new Promise<Buffer>((resolveGit, rejectGit) => {
          execFile(
            'git',
            args,
            {
              cwd: this.repoPath,
              maxBuffer: 10 * 1024 * 1024, // 10MB limit
              timeout: GIT_COMMAND_TIMEOUT_MS,
              encoding: 'buffer',
            },
            (error, stdout) => (error ? rejectGit(error) : resolveGit(stdout)),
          );
        });

      // Handle staged files
      if (ref === 'staged') {
        // For staged files, use git show :filepath
        // Using execFileSync to prevent command injection
        return await runGit(['show', `:${normalizedFilepath}`]);
      }

      // First, get the blob hash for the file at the given ref
      // Using execFileSync to prevent command injection
      const blobHash = (await runGit(['rev-parse', `${ref}:${normalizedFilepath}`]))
        .toString('utf8')
        .trim();

      // Then use git cat-file to get the raw binary content
      // Increase maxBuffer to handle large files (default is 1024*1024 = 1MB)
      const buffer = await runGit(['cat-file', 'blob', blobHash]);

      return buffer;
    } catch (error) {
      // Check if it's a buffer size error
      if (
        error instanceof Error &&
        (error.message.includes('ENOBUFS') || error.message.includes('maxBuffer'))
      ) {
        throw new Error(`图片文件 ${filepath} 过大，无法显示（超过 10MB 限制）`);
      }

      if (
        error instanceof Error &&
        (error.message === 'Invalid file path' || error.message === 'File path outside repository')
      ) {
        throw error;
      }

      throw new Error(
        `获取 ${ref} 中 ${filepath} 的文件内容失败：${error instanceof Error ? error.message : '未知错误'}`,
      );
    }
  }

  async getLineCount(filepath: string, ref: string): Promise<number> {
    const buffer = await this.getBlobContent(filepath, ref);
    let count = 0;
    for (let i = 0; i < buffer.length; i++) {
      if (buffer[i] === 0x0a) count++; // newline byte
    }
    // If file doesn't end with newline, the last line still counts
    if (buffer.length > 0 && buffer[buffer.length - 1] !== 0x0a) {
      count++;
    }
    return count;
  }

  private extractHeaderLines(buffer: Buffer, maxLines = 20): string[] {
    const headerSlice = buffer.subarray(0, GitDiffParser.GENERATED_HEADER_SCAN_BYTES);
    return headerSlice.toString('utf8').split('\n').slice(0, maxLines);
  }

  async getGeneratedStatus(
    filepath: string,
    ref: string,
  ): Promise<{ isGenerated: boolean; source: 'path' | 'content' }> {
    const pathResult = isGeneratedFile(filepath);
    if (pathResult.isGenerated) {
      return { isGenerated: true, source: 'path' };
    }

    const gitattributesResult = await this.getGitattributesGeneratedPaths([filepath], ref);
    if (gitattributesResult.has(filepath)) {
      return { isGenerated: true, source: 'path' };
    }

    try {
      const buffer = await this.getBlobContent(filepath, ref);
      const lines = this.extractHeaderLines(buffer);
      const result = isGeneratedFile(filepath, () => lines);
      return { isGenerated: result.isGenerated, source: 'content' };
    } catch {
      return { isGenerated: false, source: 'path' };
    }
  }

  async resolveCommitish(commitish: string): Promise<string> {
    const now = Date.now();
    const cached = this.resolvedCommitCache.get(commitish);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    const hash = await this.git.revparse([commitish]);
    const value = hash.substring(0, 7);

    this.resolvedCommitCache.set(commitish, {
      value,
      expiresAt: now + GitDiffParser.RESOLVED_COMMIT_CACHE_TTL_MS,
    });

    return value;
  }

  clearResolvedCommitCache(): void {
    this.resolvedCommitCache.clear();
  }

  async getDefaultBranch(): Promise<string | null> {
    try {
      // Try to get the default branch from origin/HEAD
      const result = await this.git.raw(['symbolic-ref', 'refs/remotes/origin/HEAD']);
      // Result will be like "refs/remotes/origin/main\n"
      const match = result.trim().match(/refs\/remotes\/origin\/(.+)/);
      if (match) {
        return match[1];
      }
    } catch {
      // If origin/HEAD is not set, fall back to common default branches
      const commonDefaults = ['main', 'master'];
      const branchResult = await this.git.branchLocal();
      const branchNames = Object.keys(branchResult.branches);

      for (const defaultName of commonDefaults) {
        if (branchNames.includes(defaultName)) {
          return defaultName;
        }
      }
    }
    return null;
  }

  async getOriginDefaultBranch(): Promise<string | null> {
    try {
      const result = await this.git.raw(['symbolic-ref', 'refs/remotes/origin/HEAD']);
      const match = result.trim().match(/refs\/remotes\/origin\/(.+)/);
      if (match) {
        return `origin/${match[1]}`;
      }
    } catch {
      const commonDefaults = ['main', 'master'];

      for (const defaultName of commonDefaults) {
        try {
          await this.git.raw([
            'show-ref',
            '--verify',
            '--quiet',
            `refs/remotes/origin/${defaultName}`,
          ]);
          return `origin/${defaultName}`;
        } catch {
          // Ignore missing refs and continue checking common defaults.
        }
      }
    }

    return null;
  }

  async getRevisionOptions(
    currentBase?: string,
    currentTarget?: string,
    maxCommits = DEFAULT_REVISION_COMMIT_LIMIT,
  ): Promise<{
    branches: Array<{ name: string; current: boolean }>;
    commits: Array<{
      hash: string;
      shortHash: string;
      message: string;
      authorName?: string;
      authorEmail?: string;
      parentHashes?: string[];
      isMerge?: boolean;
      inSelectedRange?: boolean;
    }>;
    currentUserName?: string;
    currentUserEmail?: string;
    currentUserCommitIds?: string[];
    originDefaultBranch?: string;
    resolvedBase?: string;
    resolvedTarget?: string;
    commitsTruncated?: boolean;
    commitLimit?: number;
  }> {
    const revisionCommitLimit =
      Number.isFinite(maxCommits) && maxCommits > 0
        ? Math.floor(maxCommits)
        : DEFAULT_REVISION_COMMIT_LIMIT;
    const [branchResult, defaultBranch, originDefaultBranch, currentUserName, currentUserEmail] =
      await Promise.all([
        this.git.branchLocal(),
        this.getDefaultBranch(),
        this.getOriginDefaultBranch(),
        this.git.raw(['config', '--get', 'user.name']).catch(() => ''),
        this.git.raw(['config', '--get', 'user.email']).catch(() => ''),
      ]);

    const branches = Object.entries(branchResult.branches).map(([name, data]) => ({
      name,
      current: data.current,
    }));

    // Sort branches: default branch first, then current branch, then alphabetically
    branches.sort((a, b) => {
      if (defaultBranch) {
        if (a.name === defaultBranch) return -1;
        if (b.name === defaultBranch) return 1;
      }
      if (a.current && !b.current) return -1;
      if (!a.current && b.current) return 1;
      return a.name.localeCompare(b.name);
    });

    const selectedRangeCommits = new Set<string>();
    let logRevision = 'HEAD';
    let selectedRangeRevision: string | undefined;
    if (currentBase && currentTarget) {
      try {
        const effectiveBase = await this.resolveBaseCommitish(
          createDiffSelection(currentBase, currentTarget, 'merge-base'),
        );
        const targetRef = getMergeBaseTargetRef(currentTarget);
        selectedRangeRevision = `${effectiveBase}..${targetRef}`;
        logRevision = selectedRangeRevision;
        const rangeOutput = await this.git.raw([
          'rev-list',
          `--max-count=${revisionCommitLimit + 1}`,
          logRevision,
        ]);
        rangeOutput
          .split('\n')
          .filter(Boolean)
          .slice(0, revisionCommitLimit)
          .forEach((commitId) => selectedRangeCommits.add(commitId));
        if (selectedRangeCommits.size === 0) {
          logRevision = 'HEAD';
        }
      } catch {
        // Keep the selector usable even when a custom ref cannot form a range.
      }
    }

    const logOutput = await this.git.raw([
      'log',
      '--date-order',
      `--max-count=${revisionCommitLimit + 1}`,
      '--format=%H%x00%h%x00%an%x00%ae%x00%P%x00%s%x1e',
      logRevision,
    ]);
    const parsedCommits = logOutput
      .split('\x1e')
      .map((record) => record.trim())
      .filter(Boolean);
    const commitsTruncated = parsedCommits.length > revisionCommitLimit;
    const commits = parsedCommits.slice(0, revisionCommitLimit).map((record) => {
      const [
        hash = '',
        shortCommitHash = '',
        authorName = '',
        authorEmail = '',
        parents = '',
        message = '',
      ] = record.split('\x00');
      const parentHashes = parents.split(/\s+/).filter(Boolean);
      return {
        hash,
        shortHash: shortCommitHash || hash.substring(0, 7),
        message,
        authorName,
        authorEmail,
        parentHashes,
        isMerge: parentHashes.length > 1,
        inSelectedRange:
          selectedRangeCommits.size === 0 ? undefined : selectedRangeCommits.has(hash),
      };
    });
    const trimmedCurrentUserName = currentUserName.trim();
    const trimmedCurrentUserEmail = currentUserEmail.trim();
    let currentUserCommitIds: string[] | undefined;
    if (selectedRangeRevision) {
      try {
        currentUserCommitIds = await this.getCurrentUserCommitIds(
          selectedRangeRevision,
          trimmedCurrentUserName,
          trimmedCurrentUserEmail,
        );
      } catch {
        currentUserCommitIds = undefined;
      }
    }

    // Resolve HEAD and HEAD^ to actual commit hashes if they're being used
    let resolvedBase: string | undefined;
    let resolvedTarget: string | undefined;

    if (currentBase && !['working', 'staged', '.'].includes(currentBase)) {
      try {
        resolvedBase = await this.resolveCommitish(currentBase);
      } catch {
        // If resolution fails, leave undefined
      }
    }

    if (currentTarget && !['working', 'staged', '.'].includes(currentTarget)) {
      try {
        resolvedTarget = await this.resolveCommitish(currentTarget);
      } catch {
        // If resolution fails, leave undefined
      }
    }

    return {
      branches,
      commits,
      commitsTruncated,
      commitLimit: revisionCommitLimit,
      currentUserName: trimmedCurrentUserName || undefined,
      currentUserEmail: trimmedCurrentUserEmail || undefined,
      currentUserCommitIds,
      originDefaultBranch: originDefaultBranch ?? undefined,
      resolvedBase,
      resolvedTarget,
    };
  }
}
