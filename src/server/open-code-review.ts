import { spawn, type ChildProcess } from 'child_process';
import { mkdir, mkdtemp, rm, stat } from 'fs/promises';
import { tmpdir } from 'os';
import { delimiter, dirname, isAbsolute, join, resolve, sep } from 'path';
import { fileURLToPath } from 'url';

import type { AgentRunSelection } from '../types/agent.js';
import type { CrAgentFinding } from '../types/cr-agent.js';
import type { DiffFile } from '../types/diff.js';

const DEFAULT_MAX_BUFFER = 8 * 1024 * 1024;
const DEFAULT_CONTEXT_TIMEOUT_MS = 60_000;
const DEFAULT_REVIEW_TIMEOUT_MS = 15 * 60_000;
const SPECIAL_TARGETS = new Set(['.', 'working', 'staged']);
const CR_AGENT_REVIEW_BACKGROUND =
  '所有代码审查结论、项目摘要和评论解释必须使用简体中文。除代码标识、文件路径、类名、方法名、API 名称和原始代码片段外，不允许输出英文句子。';
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export interface OpenCodeReviewContext {
  preview: string;
  rules: string;
}

export interface OpenCodeReviewReviewResult {
  status: string;
  message: string;
  projectSummary: string;
  sessionId?: string;
  model?: string;
  comments: CrAgentFinding[];
  filesReviewed?: number;
  totalTokens?: number;
  elapsed?: string;
}

export interface OpenCodeReviewRunContext {
  selection: AgentRunSelection;
  env?: Record<string, string>;
  cleanup?: () => Promise<void>;
}

interface OpenCodeReviewServiceOptions {
  command?: string;
  timeoutMs?: number;
  reviewTimeoutMs?: number;
  maxBuffer?: number;
  snapshotDirectory?: string;
}

const USE_PROCESS_GROUPS = process.platform !== 'win32';
const activeProcesses = new Set<ChildProcess>();

function signalProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!child.pid) return;
  if (USE_PROCESS_GROUPS) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // group already gone
    }
  }
  try {
    child.kill(signal);
  } catch {
    // already exited
  }
}

/** Synchronous last-resort cleanup on process exit: no review/git helper may outlive CodeEye. */
export function killActiveReviewProcesses(): void {
  for (const child of activeProcesses) signalProcessGroup(child, 'SIGKILL');
  activeProcesses.clear();
}

export function hasActiveReviewProcesses(): boolean {
  return activeProcesses.size > 0;
}

function execute(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  maxBuffer: number,
  extraEnv?: Record<string, string>,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...extraEnv, OCR_NO_UPDATE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      // Own process group: a timeout must also stop whatever a wrapper script started.
      detached: USE_PROCESS_GROUPS,
    });
    activeProcesses.add(child);
    let stdout = '';
    let stderr = '';
    let failure: string | undefined;
    let settled = false;

    const abort = (reason: string) => {
      if (failure) return;
      failure = reason;
      signalProcessGroup(child, 'SIGTERM');
      setTimeout(() => signalProcessGroup(child, 'SIGKILL'), 3_000).unref();
    };
    const finish = (error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeProcesses.delete(child);
      if (error) {
        reject(new Error(`OpenCodeReview 执行失败：${error}`));
        return;
      }
      resolve(stdout.trim());
    };
    const timer = setTimeout(
      () => abort(`超过 ${Math.round(timeoutMs / 1000)} 秒未完成`),
      timeoutMs,
    );
    timer.unref();

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      if (stdout.length > maxBuffer) abort('输出超过上限');
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      if (stderr.length > maxBuffer) abort('错误输出超过上限');
    });
    child.once('error', (error) => finish(error.message || '未知错误'));
    child.once('close', (code, signal) => {
      if (failure) {
        finish(`${stderr.trim() ? `${stderr.trim()}；` : ''}${failure}`);
      } else if (code !== 0) {
        finish(stderr.trim() || `退出码 ${code ?? signal ?? '未知'}`);
      } else {
        finish();
      }
    });
  });
}

function executeGit(
  repositoryPath: string,
  args: string[],
  extraEnv: Record<string, string> | undefined,
  timeoutMs: number,
  maxBuffer: number,
): Promise<string> {
  return execute('git', args, repositoryPath, timeoutMs, maxBuffer, extraEnv);
}

function normalizeRepositoryRelativePath(repositoryPath: string, filepath: string): string {
  const normalized = filepath.replace(/\\/g, '/');
  const hasParentTraversal = normalized.split('/').some((segment) => segment === '..');
  if (
    normalized.length === 0 ||
    isAbsolute(filepath) ||
    normalized.startsWith('/') ||
    hasParentTraversal
  ) {
    throw new Error(`OpenCodeReview 快照路径超出仓库范围：${filepath}`);
  }

  const root = resolve(repositoryPath);
  const absolutePath = resolve(root, normalized);
  if (absolutePath !== root && !absolutePath.startsWith(`${root}${sep}`)) {
    throw new Error(`OpenCodeReview 快照路径超出仓库范围：${filepath}`);
  }
  return normalized;
}

export function buildOcrPreviewArgs(
  repositoryPath: string,
  selection: AgentRunSelection,
): string[] {
  const args = ['delegate', 'preview', '--repo', repositoryPath];
  if (!SPECIAL_TARGETS.has(selection.targetCommitish)) {
    args.push('--from', selection.baseCommitish, '--to', selection.targetCommitish);
  }
  return args;
}

export function buildOcrReviewArgs(repositoryPath: string, selection: AgentRunSelection): string[] {
  const args = [
    'review',
    '--repo',
    repositoryPath,
    '--format',
    'json',
    '--audience',
    'agent',
    '--background',
    CR_AGENT_REVIEW_BACKGROUND,
  ];
  if (!SPECIAL_TARGETS.has(selection.targetCommitish)) {
    args.push('--from', selection.baseCommitish, '--to', selection.targetCommitish);
  }
  return args;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function optionalInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

export function parseOpenCodeReviewOutput(value: string): OpenCodeReviewReviewResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('OpenCodeReview 未返回有效 JSON');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('OpenCodeReview 返回结果格式无效');
  }

  const payload = parsed as Record<string, unknown>;
  if (!Array.isArray(payload.comments)) {
    throw new Error('OpenCodeReview 返回结果缺少 comments 数组');
  }
  const summary =
    payload.summary && typeof payload.summary === 'object'
      ? (payload.summary as Record<string, unknown>)
      : undefined;
  const llm =
    payload.llm && typeof payload.llm === 'object'
      ? (payload.llm as Record<string, unknown>)
      : undefined;

  return {
    status: optionalString(payload.status) ?? 'unknown',
    message: optionalString(payload.message) ?? '',
    projectSummary: optionalString(payload.project_summary) ?? '',
    ...(optionalString(payload.session_id)
      ? { sessionId: optionalString(payload.session_id) }
      : {}),
    ...(optionalString(llm?.model) ? { model: optionalString(llm?.model) } : {}),
    comments: payload.comments as CrAgentFinding[],
    ...(optionalInteger(summary?.files_reviewed) !== undefined
      ? { filesReviewed: optionalInteger(summary?.files_reviewed) }
      : {}),
    ...(optionalInteger(summary?.total_tokens) !== undefined
      ? { totalTokens: optionalInteger(summary?.total_tokens) }
      : {}),
    ...(optionalString(summary?.elapsed) ? { elapsed: optionalString(summary?.elapsed) } : {}),
  };
}

export class OpenCodeReviewService {
  private readonly command: string;
  private readonly timeoutMs: number;
  private readonly reviewTimeoutMs: number;
  private readonly maxBuffer: number;
  private readonly snapshotDirectory: string;

  constructor(options: OpenCodeReviewServiceOptions = {}) {
    this.command = options.command?.trim() || defaultOpenCodeReviewCommand();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_CONTEXT_TIMEOUT_MS;
    this.reviewTimeoutMs = options.reviewTimeoutMs ?? DEFAULT_REVIEW_TIMEOUT_MS;
    this.maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;
    this.snapshotDirectory = options.snapshotDirectory?.trim() || tmpdir();
  }

  getCommand(): string {
    return this.command;
  }

  async buildContext(
    repositoryPath: string,
    selection: AgentRunSelection,
    reviewableFiles: string[],
    env?: Record<string, string>,
  ): Promise<OpenCodeReviewContext> {
    const preview = await execute(
      this.command,
      buildOcrPreviewArgs(repositoryPath, selection),
      repositoryPath,
      this.timeoutMs,
      this.maxBuffer,
      env,
    );
    const uniqueFiles = [...new Set(reviewableFiles.filter(Boolean))];
    const rules =
      uniqueFiles.length === 0
        ? ''
        : await execute(
            this.command,
            ['delegate', 'rule', '--repo', repositoryPath, ...uniqueFiles],
            repositoryPath,
            this.timeoutMs,
            this.maxBuffer,
            env,
          );
    return { preview, rules };
  }

  async prepareRunContext(
    repositoryPath: string,
    selection: AgentRunSelection,
    files: DiffFile[],
  ): Promise<OpenCodeReviewRunContext> {
    if (selection.targetCommitish !== '.') {
      return { selection };
    }

    await mkdir(this.snapshotDirectory, { recursive: true, mode: 0o700 });
    const snapshotRoot = await mkdtemp(join(this.snapshotDirectory, 'codeeye-review-snapshot-'));
    // Any failure below (missing base, file deleted mid-build, git timeout) must not leave the
    // snapshot and the objects already written to it behind.
    try {
      const objectDir = join(snapshotRoot, 'objects');
      const indexFile = join(snapshotRoot, 'index');
      await mkdir(objectDir, { recursive: true, mode: 0o700 });

      const repositoryObjectsPath = (
        await executeGit(
          repositoryPath,
          ['rev-parse', '--git-path', 'objects'],
          undefined,
          this.timeoutMs,
          this.maxBuffer,
        )
      ).trim();
      const repositoryObjects = isAbsolute(repositoryObjectsPath)
        ? repositoryObjectsPath
        : resolve(repositoryPath, repositoryObjectsPath);
      const writeEnv = {
        GIT_INDEX_FILE: indexFile,
        GIT_OBJECT_DIRECTORY: objectDir,
        GIT_ALTERNATE_OBJECT_DIRECTORIES: repositoryObjects,
      };

      await executeGit(
        repositoryPath,
        ['read-tree', selection.baseCommitish],
        writeEnv,
        this.timeoutMs,
        this.maxBuffer,
      );

      for (const file of files) {
        const path = normalizeRepositoryRelativePath(repositoryPath, file.path);
        if (file.oldPath && file.oldPath !== file.path) {
          await executeGit(
            repositoryPath,
            [
              'update-index',
              '--force-remove',
              '--',
              normalizeRepositoryRelativePath(repositoryPath, file.oldPath),
            ],
            writeEnv,
            this.timeoutMs,
            this.maxBuffer,
          );
        }

        if (file.status === 'deleted') {
          await executeGit(
            repositoryPath,
            ['update-index', '--force-remove', '--', path],
            writeEnv,
            this.timeoutMs,
            this.maxBuffer,
          );
          continue;
        }

        const absolutePath = resolve(repositoryPath, path);
        const fileStat = await stat(absolutePath);
        const mode = (fileStat.mode & 0o111) !== 0 ? '100755' : '100644';
        const objectId = (
          await executeGit(
            repositoryPath,
            ['hash-object', '-w', '--path', path, absolutePath],
            writeEnv,
            this.timeoutMs,
            this.maxBuffer,
          )
        ).trim();
        await executeGit(
          repositoryPath,
          ['update-index', '--add', '--cacheinfo', `${mode},${objectId},${path}`],
          writeEnv,
          this.timeoutMs,
          this.maxBuffer,
        );
      }

      const treeId = (
        await executeGit(repositoryPath, ['write-tree'], writeEnv, this.timeoutMs, this.maxBuffer)
      ).trim();
      const commitId = (
        await executeGit(
          repositoryPath,
          [
            'commit-tree',
            treeId,
            '-p',
            selection.baseCommitish,
            '-m',
            'CodeEye Review Agent workspace snapshot',
          ],
          {
            ...writeEnv,
            GIT_AUTHOR_NAME: 'CodeEye ReviewAgent',
            GIT_AUTHOR_EMAIL: 'codeeye-review-agent@example.invalid',
            GIT_COMMITTER_NAME: 'CodeEye ReviewAgent',
            GIT_COMMITTER_EMAIL: 'codeeye-review-agent@example.invalid',
          },
          this.timeoutMs,
          this.maxBuffer,
        )
      ).trim();

      return {
        selection: {
          baseCommitish: selection.baseCommitish,
          targetCommitish: commitId,
        },
        env: {
          GIT_ALTERNATE_OBJECT_DIRECTORIES: [
            objectDir,
            process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES,
          ]
            .filter((value): value is string => Boolean(value))
            .join(delimiter),
        },
        cleanup: () => rm(snapshotRoot, { recursive: true, force: true }),
      };
    } catch (error) {
      await rm(snapshotRoot, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  async review(
    repositoryPath: string,
    selection: AgentRunSelection,
    env?: Record<string, string>,
  ): Promise<OpenCodeReviewReviewResult> {
    const output = await execute(
      this.command,
      buildOcrReviewArgs(repositoryPath, selection),
      repositoryPath,
      this.reviewTimeoutMs,
      this.maxBuffer,
      env,
    );
    return parseOpenCodeReviewOutput(output);
  }
}

function defaultOpenCodeReviewCommand(): string {
  return (
    process.env.CODEEYE_REVIEW_AGENT_COMMAND?.trim() ||
    process.env.DIFIT_OCR_COMMAND?.trim() ||
    join(__dirname, '..', '..', '..', '..', 'open-code-review', 'scripts', 'ocr.sh')
  );
}
