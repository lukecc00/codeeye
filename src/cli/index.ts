#!/usr/bin/env node

import { spawn } from 'child_process';
import { Command } from 'commander';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { simpleGit, type SimpleGit } from 'simple-git';

import pkg from '../../package.json' with { type: 'json' };
import { startServer } from '../server/server.js';
import { type CommentImport, type DiffSelection } from '../types/diff.js';
import { createDiffSelection } from '../utils/diffSelection.js';
import { DiffMode } from '../types/watch.js';

import {
  shouldReadStdin,
  findUntrackedFiles,
  markFilesIntentToAdd,
  promptUser,
  parseCommentOptions,
  validateDiffArguments,
  getGitRoot,
  readStdin,
} from './utils.js';
import { createCommentCommand } from './comment.js';
import { getPrPatch, getPrCommentImports } from './github.js';
import {
  DEFAULT_MAX_SERVERS,
  createActivityRecorder,
  createInstanceKey,
  currentEntry,
  findReusableInstance,
  makeRoomForInstance,
  registerInstance,
  touchInstance,
} from './instances.js';

const DEFAULT_IDLE_TIMEOUT_MINUTES = 24 * 60;

function readNonNegativeInteger(value: string | number | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function readNonNegativeNumber(value: string | number | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

type SpecialArg = 'working' | 'staged' | '.';

function isSpecialArg(arg: string): arg is SpecialArg {
  return arg === 'working' || arg === 'staged' || arg === '.';
}

function resolveDiffSelection(
  commitish: string,
  compareWith?: string,
  mergeBase?: boolean,
): DiffSelection {
  let baseCommitish: string;

  if (compareWith) {
    baseCommitish = compareWith;
  } else if (commitish === 'working') {
    baseCommitish = 'staged';
  } else if (isSpecialArg(commitish)) {
    baseCommitish = 'HEAD';
  } else {
    baseCommitish = commitish + '^';
  }

  return createDiffSelection(baseCommitish, commitish, mergeBase ? 'merge-base' : undefined);
}

function determineDiffMode(selection: DiffSelection, compareWith?: string): DiffMode {
  const { targetCommitish } = selection;

  // If comparing specific commits/branches (not involving HEAD), no watching needed
  // Exception: allow watching when targetCommitish is '.' even with compareWith
  if (compareWith && targetCommitish !== 'HEAD' && targetCommitish !== '.') {
    return DiffMode.SPECIFIC;
  }

  if (targetCommitish === 'working') {
    return DiffMode.WORKING;
  }

  if (targetCommitish === 'staged') {
    return DiffMode.STAGED;
  }

  if (targetCommitish === '.') {
    return DiffMode.DOT;
  }
  // Default mode: HEAD^ vs HEAD or HEAD vs other commits (watch for HEAD changes)
  return DiffMode.DEFAULT;
}

async function startBackgroundProcess(): Promise<void> {
  const scriptPath = process.argv[1];
  if (!scriptPath) {
    throw new Error('Unable to determine CodeEye entrypoint for background process');
  }

  const childArgs = process.argv.slice(2).filter((arg) => arg !== '--background');
  if (!childArgs.includes('--keep-alive')) {
    childArgs.push('--keep-alive');
  }
  if (!childArgs.includes('--no-open')) {
    childArgs.push('--no-open');
  }

  // The server outlives this process. Its stdout/stderr must not be pipes owned by this process:
  // once we exit, any later console write would hit EPIPE and kill the server. Server info comes
  // back over a one-shot IPC channel that the child closes right after reporting.
  const child = spawn(process.execPath, [scriptPath, ...childArgs], {
    detached: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: {
      ...process.env,
      [BACKGROUND_CHILD_ENV]: '1',
    },
  });

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      child.removeAllListeners();
      if (child.connected) child.disconnect();
      child.unref();
      callback();
    };
    const timeout = setTimeout(() => {
      finish(() => {
        // Do not leave a half-started server behind.
        try {
          child.kill('SIGTERM');
        } catch {
          // already gone
        }
        reject(new Error('Timed out while starting background CodeEye server'));
      });
    }, BACKGROUND_START_TIMEOUT_MS);

    child.on('message', (message: unknown) => {
      const info = message as { port?: unknown; pid?: unknown; error?: unknown };
      if (typeof info?.error === 'string') {
        const errorMessage = info.error;
        finish(() => reject(new Error(errorMessage)));
        return;
      }
      if (typeof info?.port === 'number' && typeof info?.pid === 'number') {
        finish(() => {
          console.log(JSON.stringify(message));
          resolve();
        });
      }
    });
    child.once('error', (error) => finish(() => reject(error)));
    child.once('exit', (code) =>
      finish(() =>
        reject(new Error(`Background CodeEye server exited early (code ${code ?? 'unknown'})`)),
      ),
    );
  });
}

/** Background child: hand server info (or a startup error) to the launcher, then drop the channel. */
function reportToLauncher(message: Record<string, unknown>, onSent?: () => void): boolean {
  if (typeof process.send !== 'function' || !process.connected) return false;
  try {
    process.send(message, () => {
      if (process.connected) process.disconnect();
      onSent?.();
    });
    return true;
  } catch {
    return false;
  }
}

interface CliOptions {
  port?: number;
  host?: string;
  open: boolean;
  comment: string[];
  pr?: string;
  clean?: boolean;
  includeUntracked?: boolean;
  watch?: boolean;
  keepAlive?: boolean;
  background?: boolean;
  maxServers?: string;
  idleTimeout?: string;
  context?: number;
  mergeBase?: boolean;
  workspaceRoot?: string;
  enableAgent?: boolean;
  enableFixAgent?: boolean;
  enableReviewAgent?: boolean;
  agentConfig?: string;
  agentCommand?: string;
  fixAgentCommand?: string;
  fixAgentName?: string;
  fixAgentArgs?: string[];
  fixAgentResumeArgs?: string[];
  summaryAgentCommand?: string;
  summaryAgentName?: string;
  summaryAgentArgs?: string[];
  summaryAgentResumeArgs?: string[];
  agentRunsDir?: string;
  ocrCommand?: string;
  reviewAgentCommand?: string;
  reviewAgentName?: string;
  reviewAgentAuthor?: string;
}

interface AgentAdapterConfig {
  enabled?: boolean;
  name?: string;
  command?: string;
  args?: string[];
  resumeArgs?: string[];
  author?: string;
}

interface CodeEyeAgentConfig {
  fixAgent?: AgentAdapterConfig;
  summaryAgent?: AgentAdapterConfig;
  reviewAgent?: AgentAdapterConfig;
}

const BACKGROUND_CHILD_ENV = 'CODEEYE_BACKGROUND_CHILD';
const LEGACY_BACKGROUND_CHILD_ENV = 'DIFIT_BACKGROUND_CHILD';
const BACKGROUND_START_TIMEOUT_MS = 60_000;
const SHUTDOWN_TIMEOUT_MS = 6_000;
let serverShutdown: (() => Promise<void>) | undefined;

function parseJsonStringArray(value: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(
      `Expected a JSON array of strings: ${error instanceof Error ? error.message : 'invalid JSON'}`,
    );
  }
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new Error('Expected a JSON array of strings');
  }
  return parsed.map((item) => item as string);
}

function loadAgentConfig(filepath: string | undefined): CodeEyeAgentConfig {
  if (!filepath) return {};
  const absolutePath = resolve(filepath);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(absolutePath, 'utf8'));
  } catch (error) {
    throw new Error(
      `Unable to read Agent config ${absolutePath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Agent config must be a JSON object: ${absolutePath}`);
  }
  for (const key of ['fixAgent', 'summaryAgent', 'reviewAgent'] as const) {
    const adapter = (parsed as CodeEyeAgentConfig)[key];
    if (!adapter) continue;
    if (typeof adapter !== 'object' || Array.isArray(adapter)) {
      throw new Error(`Agent config field ${key} must be an object`);
    }
    for (const argsKey of ['args', 'resumeArgs'] as const) {
      const args = adapter[argsKey];
      if (
        args !== undefined &&
        (!Array.isArray(args) || args.some((item) => typeof item !== 'string'))
      ) {
        throw new Error(`Agent config field ${key}.${argsKey} must be a string array`);
      }
    }
  }
  return parsed as CodeEyeAgentConfig;
}

const program = new Command();

program
  .name('codeeye')
  .alias('difit')
  .description('Extensible local code review workbench with pluggable AI agents')
  .version(pkg.version, '-v, --version', 'output the version number')
  .enablePositionalOptions()
  .addCommand(createCommentCommand())
  .argument(
    '[commit-ish]',
    'Git commit, tag, branch, HEAD~n reference, or "working"/"staged"/"."',
    'HEAD',
  )
  .argument(
    '[compare-with]',
    'Optional: Compare with this commit/branch (shows diff between commit-ish and compare-with)',
  )
  .option('--port <port>', 'preferred port (auto-assigned if occupied)', parseInt)
  .option('--host <host>', 'host address to bind', '')
  .option('--no-open', 'do not automatically open browser')
  .option(
    '--comment <json>',
    'inject initial review comments (repeatable, accepts a JSON object or array)',
    (value: string, previous: string[]) => [...previous, value],
    [],
  )
  .option('--pr <url>', 'GitHub PR URL to review (e.g., https://github.com/owner/repo/pull/123)')
  .option('--clean', 'start with a clean slate by clearing all existing comments')
  .option('--include-untracked', 'automatically include untracked files in diff')
  .option('--no-watch', 'disable live file watching and require manual refresh')
  .option('--keep-alive', 'keep server running even after browser disconnects')
  .option('--background', 'keep the server running in the background and output JSON info')
  .option(
    '--max-servers <n>',
    `keep-alive servers allowed at once; the least recently used is stopped when full, 0 = unlimited (default: ${DEFAULT_MAX_SERVERS}, env CODEEYE_MAX_SERVERS)`,
  )
  .option(
    '--idle-timeout <minutes>',
    `stop a keep-alive server after this many idle minutes, 0 = never (default: ${DEFAULT_IDLE_TIMEOUT_MINUTES}, env CODEEYE_IDLE_TIMEOUT_MINUTES)`,
  )
  .option(
    '--workspace-root <path>',
    'discover Git repositories and worktrees under this directory for in-page switching',
  )
  .option('--enable-agent', 'legacy shortcut that enables both Review Agent and Fix Agent')
  .option('--enable-fix-agent', 'allow review comments to start the configured Fix Agent')
  .option('--enable-review-agent', 'allow explicit Review Agent and summary runs')
  .option('--agent-config <path>', 'load Review/Fix/Summary Agent adapters from a JSON file')
  .option('--agent-command <path>', 'legacy alias of --fix-agent-command (default: codex)')
  .option('--fix-agent-command <path>', 'Fix Agent executable to launch (default: codex)')
  .option('--fix-agent-name <name>', 'display name for the Fix Agent (default: FixAgent)')
  .option(
    '--fix-agent-args <json-array>',
    'launch arguments as a JSON string array; placeholders: {repositoryPath}, {finalOutputPath}, {accessMode}',
    parseJsonStringArray,
  )
  .option(
    '--fix-agent-resume-args <json-array>',
    'resume arguments as a JSON string array; also supports {resumeSessionId}',
    parseJsonStringArray,
  )
  .option('--summary-agent-command <path>', 'Summary Agent executable (default: Fix Agent command)')
  .option('--summary-agent-name <name>', 'display name for the Summary Agent')
  .option(
    '--summary-agent-args <json-array>',
    'Summary Agent launch arguments as a JSON string array',
    parseJsonStringArray,
  )
  .option(
    '--summary-agent-resume-args <json-array>',
    'Summary Agent resume arguments as a JSON string array',
    parseJsonStringArray,
  )
  .option('--agent-runs-dir <path>', 'directory for Agent terminal logs and final outputs')
  .option(
    '--ocr-command <path>',
    'legacy alias of --review-agent-command (default: bundled review adapter)',
  )
  .option('--review-agent-command <path>', 'Review Agent executable for line-level findings')
  .option('--review-agent-name <name>', 'display name for the Review Agent')
  .option('--review-agent-author <name>', 'comment author written by the Review Agent')
  .option('--context <lines>', 'number of context lines shown around each change', parseInt)
  .option(
    '--merge-base',
    'resolve the base revision with git merge-base before diffing (Git revision mode only)',
  )
  .action(async (commitish: string, compareWith: string | undefined, options: CliOptions) => {
    try {
      const agentConfig = loadAgentConfig(options.agentConfig);
      const fixAgentEnabled =
        options.enableAgent === true ||
        options.enableFixAgent === true ||
        agentConfig.fixAgent?.enabled === true;
      const reviewAgentEnabled =
        options.enableAgent === true ||
        options.enableReviewAgent === true ||
        agentConfig.reviewAgent?.enabled === true ||
        agentConfig.summaryAgent?.enabled === true;
      const isBackgroundChild =
        process.env[BACKGROUND_CHILD_ENV] === '1' ||
        process.env[LEGACY_BACKGROUND_CHILD_ENV] === '1';
      const backgroundMode = options.background || isBackgroundChild;
      let stdinDiff: string | undefined;
      let stdinReviewLabel = 'diff from stdin';
      let manualCommentImports: CommentImport[] = [];
      let commentImports: CommentImport[] = [];

      if (
        options.context !== undefined &&
        (!Number.isInteger(options.context) || options.context < 0)
      ) {
        console.error('Error: --context must be a non-negative integer');
        process.exit(1);
      }

      const maxServers = readNonNegativeInteger(
        options.maxServers ?? process.env.CODEEYE_MAX_SERVERS,
        DEFAULT_MAX_SERVERS,
      );
      const idleTimeoutMinutes = readNonNegativeNumber(
        options.idleTimeout ?? process.env.CODEEYE_IDLE_TIMEOUT_MINUTES,
        DEFAULT_IDLE_TIMEOUT_MINUTES,
      );
      const instanceKey = createInstanceKey(process.cwd(), process.argv.slice(2));
      // Set once the server is registered; until then activity has nowhere to go.
      let recordActivity: () => void = () => undefined;

      if (options.background && !isBackgroundChild) {
        // The same review is already being served: hand back that instance instead of stacking another.
        const existing = maxServers > 0 ? await findReusableInstance(instanceKey) : undefined;
        if (existing) {
          touchInstance(existing);
          console.log(
            JSON.stringify({
              port: existing.port,
              url: existing.url,
              pid: existing.pid,
              reused: true,
            }),
          );
          return;
        }
        await startBackgroundProcess();
        return;
      }

      try {
        manualCommentImports = parseCommentOptions(options.comment);
        commentImports = manualCommentImports;
      } catch (error) {
        console.error(
          `Error: ${error instanceof Error ? error.message : 'Invalid --comment value'}`,
        );
        process.exit(1);
      }

      if (backgroundMode) {
        options.keepAlive = true;
        options.open = false;
      }

      if (options.keepAlive) {
        // Long-lived servers are pooled: free a slot (least recently used first) before starting.
        const evicted = await makeRoomForInstance(maxServers, process.pid);
        for (const record of evicted) {
          console.error(
            `Stopped least recently used CodeEye server (pid ${record.pid}, port ${record.port}, ${record.repoPath})`,
          );
        }
        // SIGTERM/SIGHUP would otherwise skip the 'exit' handlers that clean up the registry.
        const signals = backgroundMode
          ? (['SIGTERM', 'SIGHUP', 'SIGINT'] as const)
          : (['SIGTERM', 'SIGHUP'] as const);
        for (const signal of signals) {
          process.once(signal, () => {
            // Let the server stop its Agents first; never hang on it.
            const done = () => process.exit(0);
            setTimeout(done, SHUTDOWN_TIMEOUT_MS).unref();
            void (serverShutdown?.() ?? Promise.resolve()).finally(done);
          });
        }
      }

      if (options.pr) {
        if (commitish !== 'HEAD' || compareWith) {
          console.error('Error: --pr option cannot be used with positional arguments');
          process.exit(1);
        }

        if (options.mergeBase) {
          console.error('Error: --merge-base option cannot be used with --pr');
          process.exit(1);
        }

        if (options.context !== undefined) {
          console.error('Error: --context option cannot be used with --pr');
          process.exit(1);
        }

        try {
          stdinDiff = getPrPatch(options.pr);
          stdinReviewLabel = options.pr;
        } catch (error) {
          console.error(
            `Error resolving PR: ${error instanceof Error ? error.message : 'Unknown error'}`,
          );
          process.exit(1);
        }

        try {
          const prCommentImports = await getPrCommentImports(options.pr);
          commentImports = [...prCommentImports, ...manualCommentImports];
        } catch (error) {
          console.warn(
            `Warning: Failed to load PR review comments: ${error instanceof Error ? error.message : 'Unknown error'}`,
          );
        }
      } else {
        // Check if we should read from stdin
        const readFromStdin = shouldReadStdin({
          commitish,
          hasPositionalArgs: program.args.length > 0,
          hasPrOption: false,
        });

        if (readFromStdin) {
          if (options.context !== undefined) {
            console.error('Error: --context option cannot be used with stdin diff');
            process.exit(1);
          }
          if (options.mergeBase) {
            console.error('Error: --merge-base option cannot be used with stdin diff');
            process.exit(1);
          }
          // Read unified diff from stdin
          stdinDiff = await readStdin();
          if (!stdinDiff.trim()) {
            console.error('Error: No diff content received from stdin');
            process.exit(1);
          }
        }
      }

      if (stdinDiff) {
        if (fixAgentEnabled || reviewAgentEnabled) {
          console.error('Error: Agent features require a local Git repository');
          process.exit(1);
          return;
        }
        // Start server with stdin diff (including --pr patch)
        const { url, port } = await startServer({
          stdinDiff,
          preferredPort: options.port,
          host: options.host,
          openBrowser: options.open,
          clearComments: options.clean,
          keepAlive: options.keepAlive,
          idleTimeoutMs: Math.round(idleTimeoutMinutes * 60_000),
          watch: options.watch,
          ...(commentImports.length > 0 ? { commentImports } : {}),
        });

        if (backgroundMode) {
          if (!reportToLauncher({ port, url, pid: process.pid })) {
            console.log(JSON.stringify({ port, url, pid: process.pid }));
          }
          return;
        }

        console.log(`\n🚀 CodeEye server started on ${url}`);
        console.log(`📋 Reviewing: ${stdinReviewLabel}`);
        if (options.keepAlive) {
          console.log('🔒 Keep-alive mode: server will stay running after browser disconnects');
        }
        console.log('\nPress Ctrl+C to stop the server');
        return;
      }

      // Detect git root
      let repoPath: string | undefined;
      try {
        repoPath = getGitRoot();
      } catch {
        // If not in a git repository, fall back to process.cwd()
        repoPath = undefined;
      }

      const selection = resolveDiffSelection(commitish, compareWith, options.mergeBase);

      if (options.mergeBase && isSpecialArg(selection.baseCommitish)) {
        console.error(
          `Error: --merge-base requires a commit-ish base, but resolved base was "${selection.baseCommitish}"`,
        );
        process.exit(1);
      }

      if (
        !options.keepAlive &&
        (selection.targetCommitish === 'working' || selection.targetCommitish === '.')
      ) {
        const git = simpleGit(repoPath);
        await handleUntrackedFiles(git, options.includeUntracked);
      }

      const validation = validateDiffArguments(selection.targetCommitish, compareWith);
      if (!validation.valid) {
        console.error(`Error: ${validation.error}`);
        process.exit(1);
      }

      const { url, port, isEmpty, shutdown } = await startServer({
        selection,
        preferredPort: options.port,
        host: options.host,
        openBrowser: options.open,
        clearComments: options.clean,
        keepAlive: options.keepAlive,
        idleTimeoutMs: Math.round(idleTimeoutMinutes * 60_000),
        onActivity: () => recordActivity(),
        includeUntracked: options.includeUntracked || options.keepAlive || isBackgroundChild,
        watch: options.watch,
        contextLines: options.context,
        diffMode: determineDiffMode(selection, compareWith),
        repoPath,
        ...(options.workspaceRoot ? { workspaceRoot: options.workspaceRoot } : {}),
        enableFixAgent: fixAgentEnabled,
        enableReviewAgent: reviewAgentEnabled,
        agentCommand:
          options.fixAgentCommand ?? options.agentCommand ?? agentConfig.fixAgent?.command,
        fixAgentName: options.fixAgentName ?? agentConfig.fixAgent?.name,
        fixAgentArgs: options.fixAgentArgs ?? agentConfig.fixAgent?.args,
        fixAgentResumeArgs: options.fixAgentResumeArgs ?? agentConfig.fixAgent?.resumeArgs,
        summaryAgentCommand: options.summaryAgentCommand ?? agentConfig.summaryAgent?.command,
        summaryAgentName: options.summaryAgentName ?? agentConfig.summaryAgent?.name,
        summaryAgentArgs: options.summaryAgentArgs ?? agentConfig.summaryAgent?.args,
        summaryAgentResumeArgs:
          options.summaryAgentResumeArgs ?? agentConfig.summaryAgent?.resumeArgs,
        agentRunsDir: options.agentRunsDir,
        ocrCommand:
          options.reviewAgentCommand ?? options.ocrCommand ?? agentConfig.reviewAgent?.command,
        reviewAgentName: options.reviewAgentName ?? agentConfig.reviewAgent?.name,
        reviewAgentAuthor: options.reviewAgentAuthor ?? agentConfig.reviewAgent?.author,
        ...(commentImports.length > 0 ? { commentImports } : {}),
      });

      serverShutdown = shutdown;

      if (options.keepAlive) {
        const now = Date.now();
        const record = {
          pid: process.pid,
          port,
          url,
          key: instanceKey,
          repoPath: repoPath ?? process.cwd(),
          startedAt: now,
          lastUsedAt: now,
          entry: currentEntry(),
        };
        registerInstance(record);
        recordActivity = createActivityRecorder(record);
      }

      if (backgroundMode) {
        if (!reportToLauncher({ port, url, pid: process.pid })) {
          console.log(JSON.stringify({ port, url, pid: process.pid }));
        }
        return;
      }

      console.log(`\n🚀 CodeEye server started on ${url}`);
      console.log(`📋 Reviewing: ${selection.targetCommitish}`);

      if (options.keepAlive) {
        console.log('🔒 Keep-alive mode: server will stay running after browser disconnects');
      }

      if (options.clean) {
        console.log('🧹 Starting with a clean slate - all existing comments will be cleared');
      }

      if (isEmpty) {
        console.log(
          '\n! \x1b[33mNo differences found. Browser will not open automatically.\x1b[0m',
        );
        console.log(`   Server is running at ${url} if you want to check manually.\n`);
      } else if (options.open) {
        console.log('🌐 Opening browser...\n');
      } else {
        console.log('💡 Use --open to automatically open browser\n');
      }

      process.on('SIGINT', async () => {
        console.log('\n👋 Shutting down CodeEye server...');

        // Try to fetch comments before shutting down
        try {
          const response = await fetch(`http://localhost:${port}/api/comments-output`);
          if (response.ok) {
            const data = await response.text();
            if (data.trim()) {
              console.log(data);
            }
          }
        } catch {
          // Silently ignore fetch errors during shutdown
        }

        await Promise.race([
          shutdown?.() ?? Promise.resolve(),
          new Promise((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS).unref()),
        ]);
        process.exit(0);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      console.error('Error:', message);
      await new Promise<void>((resolve) => {
        if (!reportToLauncher({ error: message }, resolve)) resolve();
        setTimeout(resolve, 1_000).unref();
      });
      process.exit(1);
    }
  });

void program.parseAsync();

async function handleUntrackedFiles(git: SimpleGit, addAutomatically?: boolean): Promise<void> {
  const files = await findUntrackedFiles(git);
  if (files.length === 0) {
    return;
  }

  const shouldAdd = addAutomatically || (await promptUserToIncludeUntracked(files));

  if (shouldAdd) {
    await markFilesIntentToAdd(git, files);
    console.log('✅ Files added with --intent-to-add');
    const filesAsArgs = files.join(' ');
    console.log(`   💡 To undo this, run \`git reset -- ${filesAsArgs}\``);
  } else {
    console.log('i Untracked files will not be shown in diff');
  }
}

async function promptUserToIncludeUntracked(files: string[]): Promise<boolean> {
  console.log(`\n📝 Found ${files.length} untracked file(s):`);
  for (const file of files) {
    console.log(`    - ${file}`);
  }

  return await promptUser(
    '\n❓ Would you like to include these untracked files in the diff review? (Y/n): ',
  );
}
