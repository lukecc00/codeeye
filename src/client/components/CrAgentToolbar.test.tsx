import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CrAgentToolbar, extractSummaryHeadings, normalizeSummaryMarkdown } from './CrAgentToolbar';

describe('CrAgentToolbar', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normalizes summary markdown for compact reading', () => {
    const source = [
      '```markdown',
      '1.',
      '',
      '## 配置与实验开关接入',
      '',
      '',
      '',
      '- `Config.kt` 新增字段。   ',
      '',
      '2.',
      '',
      '数据加工',
      '```',
    ].join('\n');

    const normalized = normalizeSummaryMarkdown(source);

    expect(normalized).toBe(
      ['## 1. 配置与实验开关接入', '', '- `Config.kt` 新增字段。', '', '## 2. 数据加工'].join('\n'),
    );
    expect(extractSummaryHeadings(normalized)).toEqual([
      { id: 'cr-summary-heading-0', level: 2, text: '1. 配置与实验开关接入' },
      { id: 'cr-summary-heading-1', level: 2, text: '2. 数据加工' },
    ]);
  });

  it('uses clear labels and explains both actions on hover', async () => {
    render(
      <CrAgentToolbar
        enabled={true}
        repositoryId="repo"
        selection={{ baseCommitish: 'main', targetCommitish: 'HEAD' }}
        ignoreWhitespace={false}
        files={[]}
        onNavigateFile={vi.fn()}
        onReviewCompleted={vi.fn(async () => undefined)}
        onOpenComments={vi.fn()}
      />,
    );

    const summaryButton = screen.getByRole('button', { name: '评估改动' });
    const reviewButton = screen.getByRole('button', { name: 'Review Agent' });

    expect(summaryButton).toHaveClass('bg-blue-600');
    fireEvent.mouseEnter(summaryButton);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('改动范围、影响面和重点 CR 方向');
    fireEvent.mouseLeave(summaryButton);

    fireEvent.mouseEnter(reviewButton);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('评论到对应代码修改位置');
  });

  it('opens Review Agent review history without starting a new run automatically', async () => {
    const user = userEvent.setup();
    const completedRun = {
      run: {
        id: 'review-run-1',
        threadId: 'cr-review:repo:main..HEAD',
        repository: {
          id: 'repo',
          name: 'task',
          repositoryName: 'demo',
          platform: 'other',
          kind: 'repository',
          path: '/tmp/demo',
          relativePath: 'demo',
          branch: 'feature/demo',
        },
        selection: { baseCommitish: 'main', targetCommitish: 'HEAD' },
        status: 'completed',
        createdAt: '2026-08-05T04:00:00.000Z',
        completedAt: '2026-08-05T04:01:00.000Z',
        commentReplyWritten: true,
        terminalOutput: '',
      },
      result: {
        kind: 'review',
        review: {
          summary: '已生成中文评审评论。',
          issueCount: 2,
          threadIds: ['thread-a', 'thread-b'],
        },
      },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/cr-agent/runs?')) {
        return new Response(JSON.stringify({ runs: [completedRun] }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/cr-agent/review?')) {
        return new Response(
          JSON.stringify({
            run: {
              ...completedRun.run,
              id: 'review-run-2',
              status: 'running',
              createdAt: '2026-08-05T04:02:00.000Z',
              completedAt: undefined,
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify(completedRun), {
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <CrAgentToolbar
        enabled={true}
        repositoryId="repo"
        selection={{ baseCommitish: 'main', targetCommitish: 'HEAD' }}
        ignoreWhitespace={false}
        files={[]}
        onNavigateFile={vi.fn()}
        onReviewCompleted={vi.fn(async () => undefined)}
        onOpenComments={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Review Agent/ }));

    expect(await screen.findByText('评审记录')).toBeInTheDocument();
    expect(screen.getByText('2 个问题')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/cr-agent/review?'),
      expect.anything(),
    );

    await user.click(screen.getByRole('button', { name: '重新发起' }));

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/cr-agent/review?'),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('restores the latest increment summary without starting another analysis', async () => {
    const user = userEvent.setup();
    const completedRun = {
      run: {
        id: 'summary-run-1',
        threadId: 'cr-summary:repo:main..HEAD',
        repository: {
          id: 'repo',
          name: 'task',
          repositoryName: 'demo',
          platform: 'other',
          kind: 'repository',
          path: '/tmp/demo',
          relativePath: 'demo',
          branch: 'feature/demo',
        },
        selection: { baseCommitish: 'main', targetCommitish: 'HEAD' },
        status: 'completed',
        createdAt: '2026-08-05T04:00:00.000Z',
        completedAt: '2026-08-05T04:01:00.000Z',
        commentReplyWritten: false,
        terminalOutput: '',
      },
      result: {
        kind: 'summary',
        summary: { markdown: '## 改动范围\n\n已恢复上次评估结果。' },
      },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/cr-agent/runs?')) {
        return new Response(JSON.stringify({ runs: [completedRun] }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <CrAgentToolbar
        enabled={true}
        repositoryId="repo"
        selection={{ baseCommitish: 'main', targetCommitish: 'HEAD' }}
        ignoreWhitespace={false}
        files={[]}
        onNavigateFile={vi.fn()}
        onReviewCompleted={vi.fn(async () => undefined)}
        onOpenComments={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: '评估改动' }));

    expect(await screen.findByText('已恢复上次评估结果。')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '改动范围' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('/api/cr-agent/summary?'),
      expect.anything(),
    );
  });
});
