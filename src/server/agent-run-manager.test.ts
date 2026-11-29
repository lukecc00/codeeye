import { chmod, mkdtemp, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunRepository, AgentRunSelection } from '../types/agent.js';
import { AgentRunConflictError, AgentRunManager } from './agent-run-manager.js';

const repository: AgentRunRepository = {
  id: 'repo-1',
  name: 'android-task',
  repositoryName: 'demo_app_android',
  platform: 'android',
  kind: 'worktree',
  path: process.cwd(),
  relativePath: 'worktrees/android-task',
  branch: 'feat/agent',
};
const selection: AgentRunSelection = {
  baseCommitish: 'origin/alpha',
  targetCommitish: '.',
  baseMode: 'merge-base',
};

async function waitForTerminalStatus(manager: AgentRunManager, runId: string, timeoutMs = 3_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const run = manager.get(runId);
    if (run && ['completed', 'failed', 'cancelled'].includes(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for run ${runId}`);
}

describe('AgentRunManager', () => {
  let runsDirectory: string;
  let scriptPath: string;

  beforeEach(async () => {
    runsDirectory = await mkdtemp(join(tmpdir(), 'difit-agent-manager-'));
    scriptPath = join(runsDirectory, 'fake-agent.cjs');
  });

  afterEach(async () => {
    await rm(runsDirectory, { recursive: true, force: true });
  });

  async function writeAgentScript(source: string) {
    await writeFile(scriptPath, source, 'utf8');
    await chmod(scriptPath, 0o755);
  }

  function createManager(onFinalResult = vi.fn().mockResolvedValue(true)) {
    return {
      onFinalResult,
      manager: new AgentRunManager({
        enabled: true,
        command: process.execPath,
        runsDirectory,
        buildArgs: ({ finalOutputPath }) => [scriptPath, finalOutputPath],
        onFinalResult,
      }),
    };
  }

  it('streams output and writes exactly one final result', async () => {
    await writeAgentScript(`
      const fs = require('node:fs');
      const finalPath = process.argv[2];
      let prompt = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', chunk => { prompt += chunk; });
      process.stdin.on('end', () => {
        process.stdout.write('\\u001b[32m正在修改\\u001b[0m\\n');
        fs.writeFileSync(finalPath, '已完成修改并通过测试');
        process.exit(prompt.includes('CR 评论') ? 0 : 3);
      });
    `);
    const { manager, onFinalResult } = createManager();
    const output: string[] = [];
    const started = await manager.start({
      threadId: 'thread-1',
      repository,
      selection,
      prompt: 'CR 评论：请修复空指针',
    });
    const unsubscribe = manager.subscribe(started.id, (event) => {
      if (event.type === 'output') output.push(event.data);
    });

    const completed = await waitForTerminalStatus(manager, started.id);
    unsubscribe();

    expect(completed).toMatchObject({
      status: 'completed',
      finalMessage: '已完成修改并通过测试',
      commentReplyWritten: true,
      exitCode: 0,
    });
    expect(completed.terminalOutput).toContain('正在修改');
    expect(output.join('')).toContain('正在修改');
    expect(onFinalResult).toHaveBeenCalledTimes(1);
  });

  it('rejects a second active run for the same repository and thread', async () => {
    await writeAgentScript(`
      process.stdin.resume();
      process.stdin.on('end', () => setTimeout(() => process.exit(0), 500));
    `);
    const { manager } = createManager();
    const first = await manager.start({
      threadId: 'thread-duplicate',
      repository,
      selection,
      prompt: 'first',
    });

    await expect(
      manager.start({
        threadId: 'thread-duplicate',
        repository,
        selection,
        prompt: 'second',
      }),
    ).rejects.toBeInstanceOf(AgentRunConflictError);

    manager.stop(first.id);
    await waitForTerminalStatus(manager, first.id);
  });

  it('captures the Codex session id and passes it to a resumed run', async () => {
    const sessionId = '019fcdee-275d-7a91-a140-6bd58f32ca7a';
    await writeAgentScript(`
      const fs = require('node:fs');
      const finalPath = process.argv[2];
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stderr.write('\\u001b[1msession id:\\u001b[0m ${sessionId}\\n');
        fs.writeFileSync(finalPath, 'done');
      });
    `);
    const buildArgs = vi.fn(
      ({ finalOutputPath }: { finalOutputPath: string; resumeSessionId?: string }) => [
        scriptPath,
        finalOutputPath,
      ],
    );
    const manager = new AgentRunManager({
      enabled: true,
      command: process.execPath,
      runsDirectory,
      buildArgs,
    });

    const first = await manager.start({
      threadId: 'thread-resume',
      triggerMessageId: 'message-1',
      repository,
      selection,
      prompt: 'first',
    });
    const firstCompleted = await waitForTerminalStatus(manager, first.id);
    expect(firstCompleted.sessionId).toBe(sessionId);

    const second = await manager.start({
      threadId: 'thread-resume',
      parentRunId: first.id,
      triggerMessageId: 'message-2',
      resumeSessionId: sessionId,
      repository,
      selection,
      prompt: 'second',
    });
    const secondCompleted = await waitForTerminalStatus(manager, second.id);

    expect(secondCompleted).toMatchObject({
      parentRunId: first.id,
      triggerMessageId: 'message-2',
      sessionId,
    });
    expect(buildArgs).toHaveBeenLastCalledWith(
      expect.objectContaining({ resumeSessionId: sessionId }),
    );
  });

  it('marks a stopped process as cancelled and reports only the terminal result', async () => {
    await writeAgentScript(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stdout.write('running\\n');
        setInterval(() => process.stdout.write('tick\\n'), 50);
      });
    `);
    const { manager, onFinalResult } = createManager();
    const started = await manager.start({
      threadId: 'thread-stop',
      repository,
      selection,
      prompt: 'stop me',
    });
    manager.stop(started.id);

    const cancelled = await waitForTerminalStatus(manager, started.id);
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      finalMessage: 'Agent 已停止，本次未完成代码修改。',
      commentReplyWritten: true,
    });
    expect(onFinalResult).toHaveBeenCalledTimes(1);
  });

  it('closes a comment conversation without writing a late cancellation reply', async () => {
    await writeAgentScript(`
      process.stdin.resume();
      process.stdin.on('end', () => setInterval(() => process.stdout.write('tick\\n'), 50));
    `);
    const { manager, onFinalResult } = createManager();
    const started = await manager.start({
      threadId: 'thread-resolved',
      repository,
      selection,
      prompt: 'close me',
    });

    const closedRuns = manager.closeConversation({
      threadId: 'thread-resolved',
      repositoryId: repository.id,
      selection,
    });
    const cancelled = await waitForTerminalStatus(manager, started.id);

    expect(closedRuns).toHaveLength(1);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.conversationClosedAt).toBeTruthy();
    expect(cancelled.commentReplyWritten).toBe(false);
    expect(onFinalResult).not.toHaveBeenCalled();
  });

  it('turns a non-zero exit into a concise failed final result', async () => {
    await writeAgentScript(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stderr.write('internal details\\n');
        process.exit(7);
      });
    `);
    const { manager, onFinalResult } = createManager();
    const started = await manager.start({
      threadId: 'thread-fail',
      repository,
      selection,
      prompt: 'fail',
    });

    const failed = await waitForTerminalStatus(manager, started.id);
    expect(failed.status).toBe('failed');
    expect(failed.finalMessage).toBe('Agent 执行失败（退出码 7）。请查看运行终端。');
    expect(failed.terminalOutput).toContain('internal details');
    expect(onFinalResult).toHaveBeenCalledTimes(1);
  });

  it('treats an empty final output as a failed run', async () => {
    await writeAgentScript(`
      const fs = require('node:fs');
      const finalPath = process.argv[2];
      process.stdin.resume();
      process.stdin.on('end', () => {
        fs.writeFileSync(finalPath, '   ');
        process.exit(0);
      });
    `);
    const { manager, onFinalResult } = createManager();
    const started = await manager.start({
      threadId: 'thread-empty-final',
      repository,
      selection,
      prompt: 'empty final',
    });

    const failed = await waitForTerminalStatus(manager, started.id);
    expect(failed).toMatchObject({
      status: 'failed',
      finalMessage: 'Agent 已退出，但没有生成最终结果。请查看运行终端。',
    });
    expect(onFinalResult).toHaveBeenCalledTimes(1);
  });

  it('contains a missing executable failure within the run', async () => {
    const onFinalResult = vi.fn().mockResolvedValue(true);
    const manager = new AgentRunManager({
      enabled: true,
      command: join(runsDirectory, 'missing-agent'),
      runsDirectory,
      buildArgs: () => [],
      onFinalResult,
    });
    const started = await manager.start({
      threadId: 'thread-missing-command',
      repository,
      selection,
      prompt: 'fail before reading stdin',
    });

    const failed = await waitForTerminalStatus(manager, started.id);
    expect(failed.status).toBe('failed');
    expect(failed.finalMessage).toContain('启动 Agent 失败');
    expect(onFinalResult).toHaveBeenCalledTimes(1);
  });

  it('freezes repository and selection metadata for each run', async () => {
    await writeAgentScript(`
      const fs = require('node:fs');
      const finalPath = process.argv[2];
      process.stdin.resume();
      process.stdin.on('end', () => {
        fs.writeFileSync(finalPath, 'done');
        setTimeout(() => process.exit(0), 30);
      });
    `);
    const { manager } = createManager();
    const mutableRepository = { ...repository };
    const mutableSelection = { ...selection };
    const started = await manager.start({
      threadId: 'thread-freeze',
      repository: mutableRepository,
      selection: mutableSelection,
      prompt: 'freeze',
    });
    mutableRepository.path = '/changed-after-start';
    mutableRepository.branch = 'changed';
    mutableSelection.baseCommitish = 'changed';

    const completed = await waitForTerminalStatus(manager, started.id);
    expect(completed.repository.path).toBe(process.cwd());
    expect(completed.repository.branch).toBe('feat/agent');
    expect(completed.selection.baseCommitish).toBe('origin/alpha');
  });

  it('keeps persisted run artifacts private', async () => {
    await writeAgentScript(`
      const fs = require('node:fs');
      const finalPath = process.argv[2];
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stdout.write('private log');
        fs.writeFileSync(finalPath, 'private result');
      });
    `);
    const { manager } = createManager();
    const started = await manager.start({
      threadId: 'thread-private-artifacts',
      repository,
      selection,
      prompt: 'private prompt',
    });
    await waitForTerminalStatus(manager, started.id);

    expect((await stat(runsDirectory)).mode & 0o777).toBe(0o700);
    for (const suffix of ['.ansi.log', '.final.md', '.json']) {
      expect((await stat(join(runsDirectory, `${started.id}${suffix}`))).mode & 0o777).toBe(0o600);
    }
  });
});
