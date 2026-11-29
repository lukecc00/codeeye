import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { CommentThread } from '../../types/diff';
import { AgentRunContext, type AgentRunContextValue } from '../agent/AgentRunContext';

import { CommentThreadCard } from './CommentThreadCard';

const mockThread: CommentThread = {
  id: 'thread-1',
  file: 'src/client/components/CommentThreadCard.tsx',
  line: 80,
  side: 'new',
  createdAt: '2024-01-01T00:00:00Z',
  updatedAt: '2024-01-01T00:00:00Z',
  codeContent: 'const value = 1;',
  messages: [
    {
      id: 'message-1',
      body: 'Root comment',
      author: 'User',
      createdAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    },
    {
      id: 'message-2',
      body: 'Reply comment',
      author: 'Reviewer',
      createdAt: '2024-01-01T00:01:00Z',
      updatedAt: '2024-01-01T00:01:00Z',
    },
  ],
};

describe('CommentThreadCard', () => {
  it('starts an Agent from the comment and keeps the terminal entry visible', async () => {
    const user = userEvent.setup();
    const startAgent = vi.fn().mockResolvedValue(undefined);
    const openTerminal = vi.fn();
    const context: AgentRunContextValue = {
      enabled: true,
      getLatestRun: () => ({
        id: 'run-1',
        threadId: mockThread.id,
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
        selection: { baseCommitish: 'origin/alpha', targetCommitish: '.' },
        status: 'completed',
        createdAt: '2026-08-05T00:00:00.000Z',
        completedAt: '2026-08-05T00:01:00.000Z',
        commentReplyWritten: true,
        terminalOutput: 'done',
      }),
      isStarting: () => false,
      getError: () => undefined,
      startAgent,
      resolveThread: vi.fn().mockResolvedValue(undefined),
      openTerminal,
    };

    render(
      // oxlint-disable-next-line react/jsx-no-constructed-context-values -- fixed test fixture
      <AgentRunContext.Provider value={context}>
        <CommentThreadCard
          thread={mockThread}
          onGeneratePrompt={() => 'thread prompt'}
          onRemoveThread={vi.fn()}
          onReplyToThread={vi.fn().mockResolvedValue(undefined)}
          onRemoveMessage={vi.fn()}
          onUpdateMessage={vi.fn()}
        />
      </AgentRunContext.Provider>,
    );

    await user.click(screen.getByRole('button', { name: '再次交给 Agent' }));
    expect(startAgent).toHaveBeenCalledWith(mockThread);

    await user.click(screen.getByRole('button', { name: '查看终端' }));
    expect(openTerminal).toHaveBeenCalledWith('run-1');
  });

  it('replies to a completed Agent run and immediately continues the same thread', async () => {
    const user = userEvent.setup();
    const onReplyToThread = vi.fn().mockResolvedValue(undefined);
    const startAgent = vi.fn().mockResolvedValue(undefined);
    const context: AgentRunContextValue = {
      enabled: true,
      getLatestRun: () => ({
        id: 'run-1',
        threadId: mockThread.id,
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
        selection: { baseCommitish: 'origin/alpha', targetCommitish: '.' },
        status: 'completed',
        createdAt: '2026-08-05T00:00:00.000Z',
        completedAt: '2026-08-05T00:01:00.000Z',
        commentReplyWritten: true,
        terminalOutput: 'done',
      }),
      isStarting: () => false,
      getError: () => undefined,
      startAgent,
      resolveThread: vi.fn().mockResolvedValue(undefined),
      openTerminal: vi.fn(),
    };

    render(
      // oxlint-disable-next-line react/jsx-no-constructed-context-values -- fixed test fixture
      <AgentRunContext.Provider value={context}>
        <CommentThreadCard
          thread={mockThread}
          onGeneratePrompt={() => 'thread prompt'}
          onRemoveThread={vi.fn()}
          onReplyToThread={onReplyToThread}
          onRemoveMessage={vi.fn()}
          onUpdateMessage={vi.fn()}
        />
      </AgentRunContext.Provider>,
    );

    await user.click(screen.getByRole('button', { name: '回复' }));
    await user.type(screen.getByPlaceholderText('填写回复...'), '请继续补充测试');
    await user.click(screen.getByRole('button', { name: '回复并继续 Agent' }));

    expect(onReplyToThread).toHaveBeenCalledWith(mockThread.id, '请继续补充测试');
    expect(startAgent).toHaveBeenCalledWith(mockThread);
    expect(onReplyToThread.mock.invocationCallOrder[0]).toBeLessThan(
      startAgent.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });

  it('closes the Agent conversation before removing a resolved thread', async () => {
    const user = userEvent.setup();
    const resolveThread = vi.fn().mockResolvedValue(undefined);
    const onRemoveThread = vi.fn();
    const context: AgentRunContextValue = {
      enabled: true,
      getLatestRun: () => undefined,
      isStarting: () => false,
      getError: () => undefined,
      startAgent: vi.fn().mockResolvedValue(undefined),
      resolveThread,
      openTerminal: vi.fn(),
    };

    render(
      // oxlint-disable-next-line react/jsx-no-constructed-context-values -- fixed test fixture
      <AgentRunContext.Provider value={context}>
        <CommentThreadCard
          thread={mockThread}
          onGeneratePrompt={() => 'thread prompt'}
          onRemoveThread={onRemoveThread}
          onReplyToThread={vi.fn().mockResolvedValue(undefined)}
          onRemoveMessage={vi.fn()}
          onUpdateMessage={vi.fn()}
        />
      </AgentRunContext.Provider>,
    );

    await user.click(screen.getByTitle('解决评论线程'));
    await user.click(screen.getByRole('button', { name: '解决' }));

    expect(resolveThread).toHaveBeenCalledWith(mockThread.id);
    expect(onRemoveThread).toHaveBeenCalledWith(mockThread.id);
    expect(resolveThread.mock.invocationCallOrder[0]).toBeLessThan(
      onRemoveThread.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
  });

  it('does not show delete action for replies authored by someone else', () => {
    render(
      <CommentThreadCard
        thread={mockThread}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={vi.fn()}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    expect(screen.getByText('Reply comment')).toBeInTheDocument();
    expect(screen.queryByTitle('删除回复')).not.toBeInTheDocument();
  });

  it('uses a blue author badge for Review Agent comments', () => {
    render(
      <CommentThreadCard
        thread={{
          ...mockThread,
          messages: [
            {
              ...mockThread.messages[0]!,
              author: 'CRAgent',
              body: '**中风险 · 可维护性**\n\n这里会导致空指针崩溃。',
            },
          ],
        }}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={vi.fn()}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    expect(screen.getByText('ReviewAgent').closest('span')).toHaveClass('border-blue-500/50');
    expect(screen.queryByText('MEDIUM · maintainability')).not.toBeInTheDocument();
  });

  it('is expanded by default and keeps the line range visible when collapsed', async () => {
    const user = userEvent.setup();
    render(
      <CommentThreadCard
        thread={{ ...mockThread, line: [71, 76] }}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={vi.fn()}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    expect(screen.getByText('Root comment')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '收起评论' }));

    expect(screen.queryByText('Root comment')).not.toBeInTheDocument();
    expect(screen.getByText(`${mockThread.file}:71-76`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开评论' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('navigates to adjacent comments from the card header', async () => {
    const user = userEvent.setup();
    const onNavigateComment = vi.fn();
    render(
      <CommentThreadCard
        thread={mockThread}
        navigation={{ previousId: 'thread-0', nextId: 'thread-2', index: 1, total: 3 }}
        onNavigateComment={onNavigateComment}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={vi.fn()}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('第 2 个评论，共 3 个')).toHaveTextContent('2/3');
    await user.click(screen.getByRole('button', { name: '上一个评论' }));
    await user.click(screen.getByRole('button', { name: '下一个评论' }));

    expect(onNavigateComment).toHaveBeenNthCalledWith(1, mockThread.id, 'previous');
    expect(onNavigateComment).toHaveBeenNthCalledWith(2, mockThread.id, 'next');
  });

  it('keeps resolve available for root comments even when not authored by the user', () => {
    render(
      <CommentThreadCard
        thread={{
          ...mockThread,
          messages: [
            {
              ...mockThread.messages[0]!,
              author: 'Reviewer',
            },
          ],
        }}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={vi.fn()}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    expect(screen.getByTitle('解决评论线程')).toBeInTheDocument();
    expect(screen.queryByTitle('编辑消息')).not.toBeInTheDocument();
  });

  it('shows an inline confirmation before resolving a root comment by default', async () => {
    const user = userEvent.setup();
    const onRemoveThread = vi.fn();

    render(
      <CommentThreadCard
        thread={mockThread}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={onRemoveThread}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    await user.click(screen.getByTitle('解决评论线程'));

    expect(onRemoveThread).not.toHaveBeenCalled();
    expect(screen.getByText('确认解决？')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '解决' }));

    expect(onRemoveThread).toHaveBeenCalledWith('thread-1');
  });

  it('cancels the inline resolve confirmation with the cancel button', async () => {
    const user = userEvent.setup();
    const onRemoveThread = vi.fn();

    render(
      <CommentThreadCard
        thread={mockThread}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={onRemoveThread}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    await user.click(screen.getByTitle('解决评论线程'));
    await user.click(screen.getByRole('button', { name: '取消' }));

    expect(onRemoveThread).not.toHaveBeenCalled();
    expect(screen.queryByText('确认解决？')).not.toBeInTheDocument();
    expect(screen.getByTitle('解决评论线程')).toBeInTheDocument();
  });

  it('cancels the inline resolve confirmation with Escape', async () => {
    const user = userEvent.setup();
    const onRemoveThread = vi.fn();

    render(
      <CommentThreadCard
        thread={mockThread}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={onRemoveThread}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    await user.click(screen.getByTitle('解决评论线程'));
    await user.keyboard('{Escape}');

    expect(onRemoveThread).not.toHaveBeenCalled();
    expect(screen.queryByText('确认解决？')).not.toBeInTheDocument();
  });

  it('consumes Escape so surrounding Escape handlers do not fire', async () => {
    const user = userEvent.setup();
    const outerKeyDown = vi.fn();
    document.addEventListener('keydown', outerKeyDown);

    try {
      render(
        <CommentThreadCard
          thread={mockThread}
          onGeneratePrompt={() => 'thread prompt'}
          onRemoveThread={vi.fn()}
          onReplyToThread={vi.fn().mockResolvedValue(undefined)}
          onRemoveMessage={vi.fn()}
          onUpdateMessage={vi.fn()}
        />,
      );

      await user.click(screen.getByTitle('解决评论线程'));
      await user.keyboard('{Escape}');

      expect(screen.queryByText('确认解决？')).not.toBeInTheDocument();
      expect(outerKeyDown).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', outerKeyDown);
    }
  });

  it('cancels the inline resolve confirmation when clicking outside', async () => {
    const user = userEvent.setup();
    const onRemoveThread = vi.fn();

    render(
      <div>
        <button type="button">outside</button>
        <CommentThreadCard
          thread={mockThread}
          onGeneratePrompt={() => 'thread prompt'}
          onRemoveThread={onRemoveThread}
          onReplyToThread={vi.fn().mockResolvedValue(undefined)}
          onRemoveMessage={vi.fn()}
          onUpdateMessage={vi.fn()}
        />
      </div>,
    );

    await user.click(screen.getByTitle('解决评论线程'));
    await user.click(screen.getByRole('button', { name: 'outside' }));

    expect(onRemoveThread).not.toHaveBeenCalled();
    expect(screen.queryByText('确认解决？')).not.toBeInTheDocument();
  });

  it('resolves immediately without confirmation when confirmRootAction is false', async () => {
    const user = userEvent.setup();
    const onRemoveThread = vi.fn();

    render(
      <CommentThreadCard
        thread={mockThread}
        confirmRootAction={false}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={onRemoveThread}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    await user.click(screen.getByTitle('解决评论线程'));

    expect(screen.queryByText('确认解决？')).not.toBeInTheDocument();
    expect(onRemoveThread).toHaveBeenCalledWith('thread-1');
  });

  it('shows the "Outdated" badge when the thread is marked outdated', () => {
    render(
      <CommentThreadCard
        thread={{ ...mockThread, isOutdated: true }}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={vi.fn()}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    const badge = screen.getByLabelText('评论已过期');
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent('已过期');
    expect(badge).toHaveAttribute('title', '添加评论后相关代码已发生变化');
  });

  it('does not render the "Outdated" badge when the thread is up to date', () => {
    render(
      <CommentThreadCard
        thread={mockThread}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={vi.fn()}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={vi.fn()}
        onUpdateMessage={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText('评论已过期')).not.toBeInTheDocument();
  });

  it('shows an inline confirmation before deleting a user-authored reply', async () => {
    const user = userEvent.setup();
    const onRemoveMessage = vi.fn();

    render(
      <CommentThreadCard
        thread={{
          ...mockThread,
          messages: [
            mockThread.messages[0]!,
            {
              ...mockThread.messages[1]!,
              author: 'User',
            },
          ],
        }}
        onGeneratePrompt={() => 'thread prompt'}
        onRemoveThread={vi.fn()}
        onReplyToThread={vi.fn().mockResolvedValue(undefined)}
        onRemoveMessage={onRemoveMessage}
        onUpdateMessage={vi.fn()}
      />,
    );

    await user.click(screen.getByTitle('删除回复'));

    expect(onRemoveMessage).not.toHaveBeenCalled();
    expect(screen.getByText('确认删除？')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '删除' }));

    expect(onRemoveMessage).toHaveBeenCalledWith('thread-1', 'message-2');
  });
});
