import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentRunSnapshot } from '../../types/agent';

const terminalMocks = vi.hoisted(() => ({
  write: vi.fn(),
  reset: vi.fn(),
  dispose: vi.fn(),
  open: vi.fn(),
  loadAddon: vi.fn(),
  fit: vi.fn(),
}));

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    write = terminalMocks.write;
    reset = terminalMocks.reset;
    dispose = terminalMocks.dispose;
    open = terminalMocks.open;
    loadAddon = terminalMocks.loadAddon;
  },
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit = terminalMocks.fit;
  },
}));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

import { AgentTerminalModal } from './AgentTerminalModal';

const run: AgentRunSnapshot = {
  id: 'run-1',
  threadId: 'thread-1',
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
  terminalOutput: '第一段输出\n',
};

describe('AgentTerminalModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
  });

  it('renders a read-only terminal and supports stopping the Agent', async () => {
    const onStop = vi.fn().mockResolvedValue(undefined);
    render(<AgentTerminalModal run={run} onClose={vi.fn()} onStop={onStop} />);

    expect(screen.getByRole('dialog', { name: 'Agent 运行终端' })).toBeInTheDocument();
    expect(screen.getByText('只读')).toBeInTheDocument();
    expect(screen.getByText(/demo_app_android/)).toBeInTheDocument();
    expect(terminalMocks.write).toHaveBeenCalledWith('第一段输出\n');

    fireEvent.click(screen.getByRole('button', { name: '停止 Agent' }));
    expect(onStop).toHaveBeenCalledWith('run-1');
  });

  it('appends new terminal output without replaying the existing prefix', () => {
    const view = render(<AgentTerminalModal run={run} onClose={vi.fn()} onStop={vi.fn()} />);
    terminalMocks.write.mockClear();

    view.rerender(
      <AgentTerminalModal
        run={{ ...run, terminalOutput: '第一段输出\n第二段输出\n' }}
        onClose={vi.fn()}
        onStop={vi.fn()}
      />,
    );

    expect(terminalMocks.write).toHaveBeenCalledWith('第二段输出\n');
  });
});
