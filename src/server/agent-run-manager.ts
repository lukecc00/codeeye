import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { createWriteStream, type WriteStream } from 'fs';
import { chmod, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { randomUUID } from 'crypto';

import type {
  AgentRunEvent,
  AgentRunRepository,
  AgentRunSelection,
  AgentRunSnapshot,
  AgentRunStatus,
} from '../types/agent.js';

const DEFAULT_TERMINAL_BUFFER_LIMIT = 512 * 1024;
const STOP_KILL_TIMEOUT_MS = 3_000;
/** After the direct child exits, wait this long for its stdio to close before reaping the group. */
const EXIT_CLOSE_GRACE_MS = 2_000;
const MAX_FINISHED_RUNS_IN_MEMORY = 50;
const MAX_TERMINAL_LOG_BYTES = 8 * 1024 * 1024;
const RUN_FILE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const USE_PROCESS_GROUPS = process.platform !== 'win32';
const CODEX_NON_INTERACTIVE_ARGS = [
  '--dangerously-bypass-approvals-and-sandbox',
  '--dangerously-bypass-hook-trust',
];
const ANSI_ESCAPE_PATTERN = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const SESSION_ID_PATTERN =
  /session id:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

type AgentRunListener = (event: AgentRunEvent) => void;

interface AgentInvocationContext {
  repositoryPath: string;
  finalOutputPath: string;
  resumeSessionId?: string;
  accessMode?: 'full-access' | 'read-only';
}

export interface AgentCommandTemplate {
  launchArgs?: readonly string[];
  resumeArgs?: readonly string[];
}

interface StartAgentRunInput {
  threadId: string;
  parentRunId?: string;
  triggerMessageId?: string;
  resumeSessionId?: string;
  accessMode?: 'full-access' | 'read-only';
  repository: AgentRunRepository;
  selection: AgentRunSelection;
  prompt: string;
}

interface CloseAgentConversationInput {
  threadId: string;
  repositoryId: string;
  selection: AgentRunSelection;
}

interface AgentRunManagerOptions {
  enabled?: boolean;
  providerName?: string;
  command?: string;
  commandTemplate?: AgentCommandTemplate;
  runsDirectory?: string;
  terminalBufferLimit?: number;
  buildArgs?: (context: AgentInvocationContext) => string[];
  onFinalResult?: (run: AgentRunSnapshot, message: string) => Promise<boolean> | boolean;
}

interface InternalAgentRun extends AgentRunSnapshot {
  process?: ChildProcessWithoutNullStreams;
  logStream?: WriteStream;
  finalOutputPath: string;
  logPath: string;
  metadataPath: string;
  finalized: boolean;
  stopRequested: boolean;
  suppressFinalResult: boolean;
  persistQueue: Promise<void>;
  stopTimer?: NodeJS.Timeout;
  exitTimer?: NodeJS.Timeout;
  logBytes?: number;
}

export class AgentRunConflictError extends Error {}
export class AgentRunNotFoundError extends Error {}

function isActiveStatus(status: AgentRunStatus): boolean {
  return status === 'queued' || status === 'running';
}

function selectionsEqual(left: AgentRunSelection, right: AgentRunSelection): boolean {
  return (
    left.baseCommitish === right.baseCommitish &&
    left.targetCommitish === right.targetCommitish &&
    left.baseMode === right.baseMode &&
    (left.commitIds ?? []).join(',') === (right.commitIds ?? []).join(',')
  );
}

function defaultBuildArgs(context: AgentInvocationContext): string[] {
  const permissionArgs =
    context.accessMode === 'read-only'
      ? ['--sandbox', 'read-only', '--dangerously-bypass-hook-trust']
      : CODEX_NON_INTERACTIVE_ARGS;
  if (context.resumeSessionId) {
    return [
      'exec',
      'resume',
      ...permissionArgs,
      '--output-last-message',
      context.finalOutputPath,
      context.resumeSessionId,
      '-',
    ];
  }

  return [
    'exec',
    '--cd',
    context.repositoryPath,
    ...permissionArgs,
    '--color',
    'always',
    '--output-last-message',
    context.finalOutputPath,
    '-',
  ];
}

function renderTemplateArg(arg: string, context: AgentInvocationContext): string {
  const values: Record<string, string> = {
    repositoryPath: context.repositoryPath,
    finalOutputPath: context.finalOutputPath,
    resumeSessionId: context.resumeSessionId ?? '',
    accessMode: context.accessMode ?? 'full-access',
  };

  return arg.replace(/\{([a-zA-Z][a-zA-Z0-9_]*)\}/g, (match, key: string) => values[key] ?? match);
}

function buildArgsFromTemplate(
  template: AgentCommandTemplate,
): (context: AgentInvocationContext) => string[] {
  return (context) => {
    const args =
      context.resumeSessionId && template.resumeArgs ? template.resumeArgs : template.launchArgs;
    if (!args || args.length === 0) {
      return defaultBuildArgs(context);
    }

    return args.map((arg) => renderTemplateArg(arg, context));
  };
}

function cloneRun(run: InternalAgentRun): AgentRunSnapshot {
  return {
    id: run.id,
    threadId: run.threadId,
    ...(run.parentRunId ? { parentRunId: run.parentRunId } : {}),
    ...(run.triggerMessageId ? { triggerMessageId: run.triggerMessageId } : {}),
    ...(run.sessionId ? { sessionId: run.sessionId } : {}),
    repository: { ...run.repository },
    selection: { ...run.selection },
    status: run.status,
    ...(run.pid === undefined ? {} : { pid: run.pid }),
    createdAt: run.createdAt,
    ...(run.startedAt ? { startedAt: run.startedAt } : {}),
    ...(run.completedAt ? { completedAt: run.completedAt } : {}),
    ...(run.exitCode === undefined ? {} : { exitCode: run.exitCode }),
    ...(run.error ? { error: run.error } : {}),
    ...(run.finalMessage ? { finalMessage: run.finalMessage } : {}),
    ...(run.conversationClosedAt ? { conversationClosedAt: run.conversationClosedAt } : {}),
    commentReplyWritten: run.commentReplyWritten,
    terminalOutput: run.terminalOutput,
  };
}

export class AgentRunManager {
  private readonly enabled: boolean;
  private readonly providerName: string;
  private readonly command: string;
  private readonly runsDirectory: string;
  private readonly terminalBufferLimit: number;
  private readonly buildArgs: (context: AgentInvocationContext) => string[];
  private readonly onFinalResult?: AgentRunManagerOptions['onFinalResult'];
  private readonly runs = new Map<string, InternalAgentRun>();
  private readonly listeners = new Map<string, Set<AgentRunListener>>();

  constructor(options: AgentRunManagerOptions = {}) {
    this.enabled = options.enabled ?? false;
    this.providerName = options.providerName?.trim() || 'Agent';
    this.command = options.command?.trim() || 'codex';
    this.runsDirectory = resolve(
      options.runsDirectory?.trim() || join(tmpdir(), 'codeeye-agent-runs'),
    );
    this.terminalBufferLimit = Math.max(
      16 * 1024,
      options.terminalBufferLimit ?? DEFAULT_TERMINAL_BUFFER_LIMIT,
    );
    this.buildArgs = options.buildArgs ?? buildArgsFromTemplate(options.commandTemplate ?? {});
    this.onFinalResult = options.onFinalResult;
    if (this.enabled) void this.removeExpiredRunFiles();
  }

  /** Run artifacts (prompt result, terminal log, metadata) are only useful for a while. */
  private async removeExpiredRunFiles(): Promise<void> {
    let names: string[];
    try {
      names = await readdir(this.runsDirectory);
    } catch {
      return;
    }
    const cutoff = Date.now() - RUN_FILE_RETENTION_MS;
    await Promise.all(
      names
        .filter((name) => /\.(final\.md|ansi\.log|json)$/u.test(name))
        .map(async (name) => {
          const path = join(this.runsDirectory, name);
          try {
            if ((await stat(path)).mtimeMs < cutoff) await rm(path, { force: true });
          } catch {
            // already removed or unreadable
          }
        }),
    );
  }

  /** Signals the whole process group so wrapper scripts cannot leave the real Agent running. */
  private signalRun(run: InternalAgentRun, signal: NodeJS.Signals): void {
    const pid = run.process?.pid;
    if (!pid) return;
    if (USE_PROCESS_GROUPS) {
      try {
        process.kill(-pid, signal);
        return;
      } catch {
        // group already gone; fall back to the direct child
      }
    }
    try {
      run.process?.kill(signal);
    } catch {
      // already exited
    }
  }

  /** Last-resort synchronous cleanup for process exit: no Agent may outlive CodeEye. */
  killAll(): void {
    for (const run of this.runs.values()) {
      if (isActiveStatus(run.status)) this.signalRun(run, 'SIGKILL');
    }
  }

  hasActiveRuns(): boolean {
    return [...this.runs.values()].some((run) => isActiveStatus(run.status));
  }

  /** Drops the oldest finished runs from memory; their files stay on disk until they expire. */
  private pruneFinishedRuns(): void {
    const finished = [...this.runs.values()]
      .filter((run) => run.finalized && !isActiveStatus(run.status))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    for (const run of finished.slice(
      0,
      Math.max(0, finished.length - MAX_FINISHED_RUNS_IN_MEMORY),
    )) {
      this.runs.delete(run.id);
      this.listeners.delete(run.id);
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getProviderName(): string {
    return this.providerName;
  }

  getCommand(): string {
    return this.command;
  }

  async start(input: StartAgentRunInput): Promise<AgentRunSnapshot> {
    if (!this.enabled) {
      throw new Error('Agent 功能未启用');
    }

    const activeRun = [...this.runs.values()].find(
      (run) =>
        run.threadId === input.threadId &&
        run.repository.id === input.repository.id &&
        isActiveStatus(run.status),
    );
    if (activeRun) {
      throw new AgentRunConflictError('该评论已有正在运行的 Agent');
    }

    await mkdir(this.runsDirectory, { recursive: true, mode: 0o700 });
    await chmod(this.runsDirectory, 0o700);
    const id = randomUUID();
    const now = new Date().toISOString();
    const run: InternalAgentRun = {
      id,
      threadId: input.threadId,
      ...(input.parentRunId ? { parentRunId: input.parentRunId } : {}),
      ...(input.triggerMessageId ? { triggerMessageId: input.triggerMessageId } : {}),
      ...(input.resumeSessionId ? { sessionId: input.resumeSessionId } : {}),
      repository: { ...input.repository },
      selection: { ...input.selection },
      status: 'queued',
      createdAt: now,
      commentReplyWritten: false,
      terminalOutput: '',
      finalOutputPath: join(this.runsDirectory, `${id}.final.md`),
      logPath: join(this.runsDirectory, `${id}.ansi.log`),
      metadataPath: join(this.runsDirectory, `${id}.json`),
      finalized: false,
      stopRequested: false,
      suppressFinalResult: false,
      persistQueue: Promise.resolve(),
    };
    this.runs.set(id, run);
    await writeFile(run.finalOutputPath, '', { encoding: 'utf8', mode: 0o600 });
    await this.persist(run);

    const args = this.buildArgs({
      repositoryPath: input.repository.path,
      finalOutputPath: run.finalOutputPath,
      ...(input.resumeSessionId ? { resumeSessionId: input.resumeSessionId } : {}),
      ...(input.accessMode ? { accessMode: input.accessMode } : {}),
    });
    const child = spawn(this.command, args, {
      cwd: input.repository.path,
      env: process.env,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Own process group, so stop/exit can reach every process the Agent starts.
      detached: USE_PROCESS_GROUPS,
    });
    run.process = child;
    run.pid = child.pid;
    run.status = 'running';
    run.startedAt = new Date().toISOString();
    run.logStream = createWriteStream(run.logPath, { flags: 'a', mode: 0o600 });
    run.logStream.on('error', (error) => {
      console.error(`Failed to write Agent terminal log for ${run.id}:`, error);
    });
    this.emitStatus(run);
    void this.persist(run).catch(() => undefined);

    // A process that fails before reading stdin can close the pipe immediately. Without an
    // error listener, the resulting EPIPE would be emitted as an uncaught stream error and
    // could terminate the whole CodeEye server instead of only failing this run.
    child.stdin.on('error', () => undefined);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.appendOutput(run, chunk));
    child.stderr.on('data', (chunk: string) => this.appendOutput(run, chunk));
    child.once('error', (error) => {
      void this.finalize(run, 'failed', null, `启动 Agent 失败：${error.message}`);
    });
    child.once('exit', (code) => {
      // A grandchild that inherited the pipes can keep 'close' from ever firing; reap the group.
      run.exitTimer = setTimeout(() => {
        if (run.finalized) return;
        this.signalRun(run, 'SIGKILL');
        const status = run.stopRequested ? 'cancelled' : code === 0 ? 'completed' : 'failed';
        void this.finalize(run, status, code, undefined);
      }, EXIT_CLOSE_GRACE_MS);
      run.exitTimer.unref();
    });
    child.once('close', (code) => {
      if (run.finalized) return;
      if (run.stopRequested) {
        void this.finalize(run, 'cancelled', code, undefined);
        return;
      }
      void this.finalize(run, code === 0 ? 'completed' : 'failed', code, undefined);
    });

    child.stdin.end(input.prompt);
    return cloneRun(run);
  }

  get(runId: string): AgentRunSnapshot | undefined {
    const run = this.runs.get(runId);
    return run ? cloneRun(run) : undefined;
  }

  list(filter?: { repositoryId?: string; selection?: AgentRunSelection }): AgentRunSnapshot[] {
    return [...this.runs.values()]
      .filter((run) => !filter?.repositoryId || run.repository.id === filter.repositoryId)
      .filter((run) => !filter?.selection || selectionsEqual(run.selection, filter.selection))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map(cloneRun);
  }

  subscribe(runId: string, listener: AgentRunListener): () => void {
    if (!this.runs.has(runId)) {
      throw new AgentRunNotFoundError('未找到 Agent 运行记录');
    }
    const subscribers = this.listeners.get(runId) ?? new Set<AgentRunListener>();
    subscribers.add(listener);
    this.listeners.set(runId, subscribers);
    return () => {
      subscribers.delete(listener);
      if (subscribers.size === 0) {
        this.listeners.delete(runId);
      }
    };
  }

  stop(runId: string): AgentRunSnapshot {
    const run = this.runs.get(runId);
    if (!run) {
      throw new AgentRunNotFoundError('未找到 Agent 运行记录');
    }
    if (!isActiveStatus(run.status)) {
      return cloneRun(run);
    }

    run.stopRequested = true;
    this.appendOutput(run, '\r\n[CodeEye] 正在停止 Agent...\r\n');
    void this.persist(run).catch(() => undefined);
    if (run.process && !run.finalized) {
      this.signalRun(run, 'SIGTERM');
      // Escalate even if the direct child already exited: its group may still be running.
      run.stopTimer = setTimeout(() => {
        if (!run.finalized) this.signalRun(run, 'SIGKILL');
      }, STOP_KILL_TIMEOUT_MS);
    } else {
      void this.finalize(run, 'cancelled', null, undefined);
    }
    return cloneRun(run);
  }

  closeConversation(input: CloseAgentConversationInput): AgentRunSnapshot[] {
    const closedAt = new Date().toISOString();
    const matchingRuns = [...this.runs.values()].filter(
      (run) =>
        run.threadId === input.threadId &&
        run.repository.id === input.repositoryId &&
        selectionsEqual(run.selection, input.selection),
    );

    for (const run of matchingRuns) {
      run.conversationClosedAt = run.conversationClosedAt ?? closedAt;
      if (isActiveStatus(run.status)) {
        run.suppressFinalResult = true;
        this.stop(run.id);
      } else {
        void this.persist(run).catch(() => undefined);
        this.emitStatus(run);
      }
    }

    return matchingRuns.map(cloneRun);
  }

  /** Stops every active run and waits (bounded) for them to finish before the server exits. */
  async shutdown(timeoutMs = STOP_KILL_TIMEOUT_MS + 1_000): Promise<void> {
    const active = [...this.runs.values()].filter((run) => isActiveStatus(run.status));
    for (const run of active) this.stop(run.id);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && active.some((run) => !run.finalized)) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    for (const run of active) {
      if (!run.finalized) this.signalRun(run, 'SIGKILL');
    }
  }

  private appendOutput(run: InternalAgentRun, chunk: string): void {
    if (!chunk) return;
    const logBytes = run.logBytes ?? 0;
    if (logBytes < MAX_TERMINAL_LOG_BYTES) {
      const bytes = Buffer.byteLength(chunk);
      run.logStream?.write(
        logBytes + bytes > MAX_TERMINAL_LOG_BYTES
          ? `${chunk}\n[CodeEye] 日志已达上限，后续输出不再写入文件\n`
          : chunk,
      );
      run.logBytes = logBytes + bytes;
    }
    run.terminalOutput = `${run.terminalOutput}${chunk}`.slice(-this.terminalBufferLimit);
    if (!run.sessionId) {
      const sessionId = run.terminalOutput
        .replace(ANSI_ESCAPE_PATTERN, '')
        .match(SESSION_ID_PATTERN)?.[1];
      if (sessionId) {
        run.sessionId = sessionId;
        void this.persist(run).catch(() => undefined);
      }
    }
    const event: AgentRunEvent = { type: 'output', runId: run.id, data: chunk };
    for (const listener of this.listeners.get(run.id) ?? []) {
      listener(event);
    }
  }

  private emitStatus(run: InternalAgentRun): void {
    const event: AgentRunEvent = { type: 'status', run: cloneRun(run) };
    for (const listener of this.listeners.get(run.id) ?? []) {
      listener(event);
    }
  }

  private async finalize(
    run: InternalAgentRun,
    status: Extract<AgentRunStatus, 'completed' | 'failed' | 'cancelled'>,
    exitCode: number | null,
    explicitError: string | undefined,
  ): Promise<void> {
    if (run.finalized) return;
    run.finalized = true;
    if (run.stopTimer) clearTimeout(run.stopTimer);
    if (run.exitTimer) clearTimeout(run.exitTimer);
    // Leftover processes of a finished run are never wanted.
    if (USE_PROCESS_GROUPS) this.signalRun(run, 'SIGKILL');
    run.logStream?.end();
    let resolvedStatus = status;
    run.exitCode = exitCode;
    run.completedAt = new Date().toISOString();

    let finalMessage = '';
    if (resolvedStatus === 'completed') {
      try {
        finalMessage = (await readFile(run.finalOutputPath, 'utf8')).trim();
        if (!finalMessage) {
          resolvedStatus = 'failed';
          run.error = 'Agent 已退出，但没有生成最终结果';
        }
      } catch {
        resolvedStatus = 'failed';
        run.error = 'Agent 已退出，但没有生成最终结果';
      }
    }

    if (explicitError) {
      run.error = explicitError;
    } else if (resolvedStatus === 'failed' && !run.error) {
      run.error = `Agent 执行失败（退出码 ${exitCode ?? '未知'}）`;
    }

    if (resolvedStatus === 'completed' && finalMessage) {
      run.finalMessage = finalMessage;
    } else if (resolvedStatus === 'cancelled') {
      run.finalMessage = 'Agent 已停止，本次未完成代码修改。';
    } else {
      run.finalMessage = `${run.error ?? 'Agent 执行失败'}。请查看运行终端。`;
    }

    if (!run.suppressFinalResult && this.onFinalResult && run.finalMessage) {
      try {
        run.commentReplyWritten = await this.onFinalResult(
          { ...cloneRun(run), status: resolvedStatus },
          run.finalMessage,
        );
      } catch (error) {
        run.error = `${run.error ? `${run.error}；` : ''}最终结果回写失败：${
          error instanceof Error ? error.message : String(error)
        }`;
      }
    }

    run.status = resolvedStatus;
    await this.persist(run).catch(() => undefined);
    this.emitStatus(run);
    this.pruneFinishedRuns();
  }

  private persist(run: InternalAgentRun): Promise<void> {
    const snapshot = `${JSON.stringify(cloneRun(run), null, 2)}\n`;
    const operation = run.persistQueue
      .catch(() => undefined)
      .then(async () => {
        const temporaryPath = `${run.metadataPath}.${randomUUID()}.tmp`;
        await writeFile(temporaryPath, snapshot, { encoding: 'utf8', mode: 0o600 });
        await rename(temporaryPath, run.metadataPath);
      });
    run.persistQueue = operation;
    return operation;
  }
}
