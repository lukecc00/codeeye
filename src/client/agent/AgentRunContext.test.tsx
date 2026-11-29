import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunSnapshot } from '../../types/agent';
import type { CommentThread } from '../../types/diff';
import { AgentRunProvider, useAgentRuns } from './AgentRunContext';

vi.mock('../components/AgentTerminalModal', () => ({
  AgentTerminalModal: ({ run }: { run: AgentRunSnapshot }) => (
    <div data-testid="mock-agent-terminal">{run.terminalOutput}</div>
  ),
}));

class MockEventSource {
  static instances: MockEventSource[] = [];
  readonly url: string;
  private readonly listeners = new Map<string, Array<(event: MessageEvent<string>) => void>>();
  close = vi.fn();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    const callback = listener as (event: MessageEvent<string>) => void;
    const callbacks = this.listeners.get(type) ?? [];
    callbacks.push(callback);
    this.listeners.set(type, callbacks);
  }

  emit(type: string, payload: unknown) {
    const event = { data: JSON.stringify(payload) } as MessageEvent<string>;
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const thread: CommentThread = {
  id: 'thread-1',
  file: 'src/example.ts',
  line: 12,
  createdAt: '2026-08-05T00:00:00.000Z',
  updatedAt: '2026-08-05T00:00:00.000Z',
  messages: [
    {
      id: 'thread-1',
      body: '请修复空指针',
      author: 'User',
      createdAt: '2026-08-05T00:00:00.000Z',
      updatedAt: '2026-08-05T00:00:00.000Z',
    },
  ],
};

const runningRun: AgentRunSnapshot = {
  id: 'run-1',
  threadId: thread.id,
  repository: {
    id: 'repo-1',
    name: 'task',
    repositoryName: 'demo_app_android',
    platform: 'android',
    kind: 'worktree',
    path: '/workspace/task',
    relativePath: 'worktrees/task',
    branch: 'feat/task',
  },
  selection: { baseCommitish: 'origin/alpha', targetCommitish: '.', baseMode: 'merge-base' },
  status: 'running',
  createdAt: '2026-08-05T00:00:00.000Z',
  startedAt: '2026-08-05T00:00:00.000Z',
  commentReplyWritten: false,
  terminalOutput: '',
};

function Consumer() {
  const agentRuns = useAgentRuns();
  const run = agentRuns.getLatestRun(thread.id);
  const error = agentRuns.getError(thread.id);
  return (
    <div>
      <span>{agentRuns.enabled ? '已启用' : '未启用'}</span>
      <span>{run?.status ?? '无运行'}</span>
      {error && <span>{error}</span>}
      <button type="button" onClick={() => void agentRuns.startAgent(thread)}>
        启动
      </button>
      <button type="button" onClick={() => void agentRuns.resolveThread(thread.id)}>
        解决
      </button>
      {run && (
        <button type="button" onClick={() => agentRuns.openTerminal(run.id)}>
          打开终端
        </button>
      )}
    </div>
  );
}

describe('AgentRunProvider', () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal('EventSource', MockEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('starts an Agent, streams terminal output, and reaches completed state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('/api/agent-runs?') && init?.method !== 'POST') {
          return new Response(JSON.stringify({ runs: [] }), { status: 200 });
        }
        if (url.startsWith('/api/agent-runs?') && init?.method === 'POST') {
          return new Response(JSON.stringify(runningRun), { status: 201 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    render(
      <AgentRunProvider
        enabled={true}
        repositoryId="repo-1"
        selection={{ baseCommitish: 'origin/alpha', targetCommitish: '.', baseMode: 'merge-base' }}
      >
        <Consumer />
      </AgentRunProvider>,
    );

    expect(screen.getByText('已启用')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '启动' }));
    await screen.findByText('running');
    expect(MockEventSource.instances).toHaveLength(1);

    MockEventSource.instances[0]?.emit('output', {
      type: 'output',
      runId: 'run-1',
      data: '正在修改代码\n',
    });
    MockEventSource.instances[0]?.emit('status', {
      type: 'status',
      run: {
        ...runningRun,
        status: 'completed',
        completedAt: '2026-08-05T00:01:00.000Z',
        finalMessage: '修改完成',
        commentReplyWritten: true,
        terminalOutput: '正在修改代码\n测试通过\n',
      },
    });

    await screen.findByText('completed');
    fireEvent.click(screen.getByRole('button', { name: '打开终端' }));
    expect(screen.getByTestId('mock-agent-terminal')).toHaveTextContent('测试通过');
    expect(MockEventSource.instances[0]?.close).toHaveBeenCalled();
  });

  it('shows a localized launch error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('/api/agent-runs?') && init?.method !== 'POST') {
          return new Response(JSON.stringify({ runs: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: 'Agent 命令不可用' }), { status: 500 });
      }),
    );

    render(
      <AgentRunProvider
        enabled={true}
        repositoryId="repo-1"
        selection={{ baseCommitish: 'origin/alpha', targetCommitish: '.' }}
      >
        <Consumer />
      </AgentRunProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '启动' }));
    await waitFor(() => expect(screen.getByText('Agent 命令不可用')).toBeInTheDocument());
  });

  it('resolves a thread through the repository-scoped comments endpoint', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/agent-runs?') && init?.method !== 'POST') {
        return new Response(JSON.stringify({ runs: [] }), { status: 200 });
      }
      if (url.startsWith('/api/comments/thread-1?') && init?.method === 'DELETE') {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AgentRunProvider
        enabled={true}
        repositoryId="repo-1"
        selection={{ baseCommitish: 'origin/alpha', targetCommitish: '.', baseMode: 'merge-base' }}
      >
        <Consumer />
      </AgentRunProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '解决' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/comments/thread-1?'), {
        method: 'DELETE',
      }),
    );
    expect(fetchMock.mock.calls.map(([input]) => String(input)).join('\n')).toContain(
      'repositoryId=repo-1',
    );
  });
});
