import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CrAgentRunResponse } from '../types/cr-agent.js';
import { CrAgentRunStore } from './cr-agent-run-store.js';

function createResponse(
  id: string,
  status: CrAgentRunResponse['run']['status'],
): CrAgentRunResponse {
  return {
    run: {
      id,
      threadId: `cr-summary:repo-1:${id}`,
      repository: {
        id: 'repo-1',
        name: 'task',
        repositoryName: 'demo',
        platform: 'other',
        kind: 'repository',
        path: '/tmp/demo',
        relativePath: 'demo',
        branch: 'feature/demo',
      },
      selection: { baseCommitish: 'main', targetCommitish: 'HEAD' },
      status,
      createdAt: '2026-08-05T04:00:00.000Z',
      ...(status === 'completed' ? { completedAt: '2026-08-05T04:01:00.000Z', exitCode: 0 } : {}),
      commentReplyWritten: false,
      terminalOutput: '',
    },
    ...(status === 'completed'
      ? {
          result: {
            kind: 'summary',
            summary: { markdown: '## 改动范围\n\n已有评估结果。' },
          },
        }
      : {}),
  };
}

describe('CrAgentRunStore', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'difit-cr-agent-store-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('restores completed summaries after a server restart', async () => {
    const first = new CrAgentRunStore(directory);
    await first.load();
    await first.save('summary', createResponse('summary-1', 'completed'));

    const restarted = new CrAgentRunStore(directory);
    await restarted.load();

    expect(
      restarted.list({
        kind: 'summary',
        repositoryId: 'repo-1',
        selection: { baseCommitish: 'main', targetCommitish: 'HEAD' },
      }),
    ).toEqual([createResponse('summary-1', 'completed')]);
  });

  it('marks an interrupted active run as failed instead of leaving it running forever', async () => {
    const first = new CrAgentRunStore(directory);
    await first.load();
    await first.save('review', createResponse('review-1', 'running'));

    const restarted = new CrAgentRunStore(directory);
    await restarted.load();
    const restored = restarted.get('review-1');

    expect(restored?.kind).toBe('review');
    expect(restored?.response.run.status).toBe('failed');
    expect(restored?.response.run.error).toContain('服务已重启');
    expect(restored?.response.result).toMatchObject({
      kind: 'review',
      error: expect.stringContaining('请重新发起'),
    });
  });

  it('does not let a late running snapshot overwrite a completed result', async () => {
    const store = new CrAgentRunStore(directory);
    await store.load();
    await store.save('summary', createResponse('summary-2', 'completed'));
    await store.save('summary', createResponse('summary-2', 'running'));

    expect(store.get('summary-2')?.response.run.status).toBe('completed');
    expect(store.get('summary-2')?.response.result?.summary?.markdown).toContain('已有评估结果');
  });
});
