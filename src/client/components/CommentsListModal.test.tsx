import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { HotkeysProvider } from 'react-hotkeys-hook';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import type { CommentThread } from '../../types/diff';
import { AgentRunContext, type AgentRunContextValue } from '../agent/AgentRunContext';

import { CommentsListModal } from './CommentsListModal';

vi.mock('react-hotkeys-hook', () => ({
  useHotkeys: vi.fn(),
  useHotkeysContext: vi.fn(() => ({
    enableScope: vi.fn(),
    disableScope: vi.fn(),
  })),
  HotkeysProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const mockThreads: CommentThread[] = [
  {
    id: 'thread-1',
    file: 'src/file1.ts',
    line: 10,
    side: 'new',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
    codeContent: 'const value = 1;',
    messages: [
      {
        id: 'thread-1',
        body: 'First root comment',
        author: 'User',
        createdAt: '2024-01-01T00:00:00Z',
        updatedAt: '2024-01-01T00:00:00Z',
      },
      {
        id: 'reply-1',
        body: 'First reply',
        author: 'Reviewer',
        createdAt: '2024-01-01T00:01:00Z',
        updatedAt: '2024-01-01T00:01:00Z',
      },
    ],
  },
  {
    id: 'thread-2',
    file: 'src/file2.ts',
    line: [20, 25],
    side: 'new',
    createdAt: '2024-01-01T00:02:00Z',
    updatedAt: '2024-01-01T00:02:00Z',
    messages: [
      {
        id: 'thread-2',
        body: 'Second root comment',
        author: 'User',
        createdAt: '2024-01-01T00:02:00Z',
        updatedAt: '2024-01-01T00:02:00Z',
      },
    ],
  },
];

const mockRemoveThread = vi.fn();
const mockGenerateThreadPrompt = vi.fn().mockReturnValue('thread prompt');
const mockReplyToThread = vi.fn().mockResolvedValue(undefined);
const mockRemoveMessage = vi.fn();
const mockUpdateMessage = vi.fn();

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <HotkeysProvider initiallyActiveScopes={['global']}>{children}</HotkeysProvider>
);

describe('CommentsListModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not render when closed', () => {
    const { container } = render(
      <CommentsListModal
        isOpen={false}
        onClose={vi.fn()}
        onNavigate={vi.fn()}
        comments={mockThreads}
        onRemoveThread={mockRemoveThread}
        onGenerateThreadPrompt={mockGenerateThreadPrompt}
        onReplyToThread={mockReplyToThread}
        onRemoveMessage={mockRemoveMessage}
        onUpdateMessage={mockUpdateMessage}
      />,
      { wrapper },
    );

    expect(container.firstChild).toBeNull();
  });

  it('renders thread content when open', () => {
    render(
      <CommentsListModal
        isOpen={true}
        onClose={vi.fn()}
        onNavigate={vi.fn()}
        comments={mockThreads}
        onRemoveThread={mockRemoveThread}
        onGenerateThreadPrompt={mockGenerateThreadPrompt}
        onReplyToThread={mockReplyToThread}
        onRemoveMessage={mockRemoveMessage}
        onUpdateMessage={mockUpdateMessage}
      />,
      { wrapper },
    );

    expect(screen.getByText('全部评论')).toBeInTheDocument();
    expect(screen.getByText('First root comment')).toBeInTheDocument();
    expect(screen.getByText('First reply')).toBeInTheDocument();
    expect(screen.getByText('Second root comment')).toBeInTheDocument();
    expect(screen.getByText('src/file1.ts:10')).toBeInTheDocument();
    expect(screen.getByText('src/file2.ts:20-25')).toBeInTheDocument();
  });

  it('filters comments by whether Agent repair was triggered', async () => {
    const user = userEvent.setup();
    const agentContext: AgentRunContextValue = {
      enabled: true,
      getLatestRun: (threadId) =>
        threadId === 'thread-1'
          ? {
              id: 'run-1',
              threadId,
              repository: {
                id: 'repo-1',
                name: 'task',
                repositoryName: 'difit',
                platform: 'other',
                kind: 'repository',
                path: '/workspace/difit',
                relativePath: 'difit',
                branch: 'feature/comments-filter',
              },
              selection: { baseCommitish: 'main', targetCommitish: '.' },
              status: 'completed',
              createdAt: '2026-08-05T00:00:00.000Z',
              completedAt: '2026-08-05T00:01:00.000Z',
              commentReplyWritten: true,
              terminalOutput: 'done',
            }
          : undefined,
      isStarting: () => false,
      getError: () => undefined,
      startAgent: vi.fn().mockResolvedValue(undefined),
      resolveThread: vi.fn().mockResolvedValue(undefined),
      openTerminal: vi.fn(),
    };

    render(
      // oxlint-disable-next-line react/jsx-no-constructed-context-values -- fixed test fixture
      <AgentRunContext.Provider value={agentContext}>
        <CommentsListModal
          isOpen={true}
          onClose={vi.fn()}
          onNavigate={vi.fn()}
          comments={mockThreads}
          onRemoveThread={mockRemoveThread}
          onGenerateThreadPrompt={mockGenerateThreadPrompt}
          onReplyToThread={mockReplyToThread}
          onRemoveMessage={mockRemoveMessage}
          onUpdateMessage={mockUpdateMessage}
        />
      </AgentRunContext.Provider>,
      { wrapper },
    );

    expect(screen.getByText(/共 2 个评论线程/)).toHaveTextContent(
      '共 2 个评论线程，1 个已触发 Agent 修复，1 个未触发',
    );

    await user.click(screen.getByRole('button', { name: /已触发 Agent 修复/ }));
    expect(screen.getByText('First root comment')).toBeInTheDocument();
    expect(screen.queryByText('Second root comment')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /未触发 Agent 修复/ }));
    expect(screen.queryByText('First root comment')).not.toBeInTheDocument();
    expect(screen.getByText('Second root comment')).toBeInTheDocument();
  });

  it('shows a filter-specific empty state', async () => {
    const user = userEvent.setup();

    render(
      <CommentsListModal
        isOpen={true}
        onClose={vi.fn()}
        onNavigate={vi.fn()}
        comments={mockThreads}
        onRemoveThread={mockRemoveThread}
        onGenerateThreadPrompt={mockGenerateThreadPrompt}
        onReplyToThread={mockReplyToThread}
        onRemoveMessage={mockRemoveMessage}
        onUpdateMessage={mockUpdateMessage}
      />,
      { wrapper },
    );

    await user.click(screen.getByRole('button', { name: /已触发 Agent 修复/ }));

    expect(screen.getByText('暂无已触发 Agent 修复的评论')).toBeInTheDocument();
    expect(screen.getByText('可以切换上方筛选条件查看其他评论。')).toBeInTheDocument();
  });

  it('shows author badges when enabled', () => {
    render(
      <CommentsListModal
        isOpen={true}
        onClose={vi.fn()}
        onNavigate={vi.fn()}
        comments={mockThreads}
        showAuthorBadges={true}
        onRemoveThread={mockRemoveThread}
        onGenerateThreadPrompt={mockGenerateThreadPrompt}
        onReplyToThread={mockReplyToThread}
        onRemoveMessage={mockRemoveMessage}
        onUpdateMessage={mockUpdateMessage}
      />,
      { wrapper },
    );

    expect(screen.getAllByText('用户').length).toBeGreaterThan(0);
    expect(screen.getByText('Reviewer')).toBeInTheDocument();
  });

  it('navigates when clicking a thread', () => {
    const onClose = vi.fn();
    const onNavigate = vi.fn();

    render(
      <CommentsListModal
        isOpen={true}
        onClose={onClose}
        onNavigate={onNavigate}
        comments={mockThreads}
        onRemoveThread={mockRemoveThread}
        onGenerateThreadPrompt={mockGenerateThreadPrompt}
        onReplyToThread={mockReplyToThread}
        onRemoveMessage={mockRemoveMessage}
        onUpdateMessage={mockUpdateMessage}
      />,
      { wrapper },
    );

    fireEvent.click(screen.getByText('First root comment'));

    expect(onNavigate).toHaveBeenCalledWith(mockThreads[0]);
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the modal open when clicking inside the reply form', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onNavigate = vi.fn();

    render(
      <CommentsListModal
        isOpen={true}
        onClose={onClose}
        onNavigate={onNavigate}
        comments={mockThreads}
        onRemoveThread={mockRemoveThread}
        onGenerateThreadPrompt={mockGenerateThreadPrompt}
        onReplyToThread={mockReplyToThread}
        onRemoveMessage={mockRemoveMessage}
        onUpdateMessage={mockUpdateMessage}
      />,
      { wrapper },
    );

    await user.click(screen.getAllByRole('button', { name: '回复' })[0]!);
    await user.click(screen.getByPlaceholderText('填写回复...'));

    expect(screen.getByText('回复评论线程')).toBeInTheDocument();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps the modal open when cancelling message editing', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onNavigate = vi.fn();

    render(
      <CommentsListModal
        isOpen={true}
        onClose={onClose}
        onNavigate={onNavigate}
        comments={mockThreads}
        onRemoveThread={mockRemoveThread}
        onGenerateThreadPrompt={mockGenerateThreadPrompt}
        onReplyToThread={mockReplyToThread}
        onRemoveMessage={mockRemoveMessage}
        onUpdateMessage={mockUpdateMessage}
      />,
      { wrapper },
    );

    await user.click(screen.getAllByTitle('编辑消息')[0]!);
    await user.click(screen.getByRole('button', { name: '取消' }));

    expect(screen.getByText('First root comment')).toBeInTheDocument();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('uses the modal resolve handler from the resolve button', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.fn(() => false);
    vi.stubGlobal('confirm', confirmSpy);

    render(
      <CommentsListModal
        isOpen={true}
        onClose={vi.fn()}
        onNavigate={vi.fn()}
        comments={mockThreads}
        onRemoveThread={mockRemoveThread}
        onGenerateThreadPrompt={mockGenerateThreadPrompt}
        onReplyToThread={mockReplyToThread}
        onRemoveMessage={mockRemoveMessage}
        onUpdateMessage={mockUpdateMessage}
      />,
      { wrapper },
    );

    await user.click(screen.getAllByTitle('解决评论线程')[0]!);

    expect(confirmSpy).toHaveBeenCalledWith('确定解决该评论线程吗？\n\n“First root comment”');
    expect(mockRemoveThread).not.toHaveBeenCalled();
  });

  it('shows empty state when there are no threads', () => {
    render(
      <CommentsListModal
        isOpen={true}
        onClose={vi.fn()}
        onNavigate={vi.fn()}
        comments={[]}
        onRemoveThread={mockRemoveThread}
        onGenerateThreadPrompt={mockGenerateThreadPrompt}
        onReplyToThread={mockReplyToThread}
        onRemoveMessage={mockRemoveMessage}
        onUpdateMessage={mockUpdateMessage}
      />,
      { wrapper },
    );

    expect(screen.getByText('暂无评论')).toBeInTheDocument();
  });
});
