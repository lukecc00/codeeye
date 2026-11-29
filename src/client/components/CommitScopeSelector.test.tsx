import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { RevisionsResponse } from '../../types/diff';

import { CommitScopeSelector } from './CommitScopeSelector';

const options: RevisionsResponse = {
  specialOptions: [],
  branches: [{ name: 'main', current: false }],
  currentUserName: 'Alice',
  currentUserEmail: 'alice@example.com',
  originDefaultBranch: 'origin/main',
  commits: [
    {
      hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      shortHash: 'aaaaaaa',
      message: 'feat: mine',
      authorName: 'Alice',
      authorEmail: 'alice@example.com',
      parentHashes: ['1111111111111111111111111111111111111111'],
      isMerge: false,
      inSelectedRange: true,
    },
    {
      hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      shortHash: 'bbbbbbb',
      message: 'feat: teammate',
      authorName: 'Bob',
      authorEmail: 'bob@example.com',
      parentHashes: ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'],
      isMerge: false,
      inSelectedRange: true,
    },
    {
      hash: 'cccccccccccccccccccccccccccccccccccccccc',
      shortHash: 'ccccccc',
      message: 'merge teammate',
      authorName: 'Alice',
      authorEmail: 'alice@example.com',
      parentHashes: ['a', 'b'],
      isMerge: true,
      inSelectedRange: true,
    },
  ],
};

describe('CommitScopeSelector', () => {
  it('selects current user non-merge commits by default', () => {
    const onApply = vi.fn();
    render(
      <CommitScopeSelector
        isOpen
        onClose={vi.fn()}
        options={options}
        selection={{ baseCommitish: 'origin/main', targetCommitish: 'HEAD' }}
        onApply={onApply}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '应用选定提交' }));
    expect(onApply).toHaveBeenCalledWith({
      baseCommitish: 'origin/main',
      targetCommitish: 'HEAD',
      baseMode: 'merge-base',
      commitIds: ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'],
    });
  });

  it('allows selecting a merge commit explicitly', () => {
    const onApply = vi.fn();
    render(
      <CommitScopeSelector
        isOpen
        onClose={vi.fn()}
        options={options}
        selection={{ baseCommitish: 'origin/main', targetCommitish: 'HEAD' }}
        onApply={onApply}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /merge teammate/ }));
    fireEvent.click(screen.getByRole('button', { name: '应用选定提交' }));
    expect(onApply.mock.calls[0]?.[0].commitIds).toEqual([
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'cccccccccccccccccccccccccccccccccccccccc',
    ]);
  });

  it('shows a truncation hint when the revision range is large', () => {
    const onApply = vi.fn();
    const currentUserCommitIds = Array.from({ length: 520 }, (_, index) =>
      index.toString().padStart(40, '0'),
    );
    const largeOptions: RevisionsResponse = {
      ...options,
      commits: currentUserCommitIds.map((hash, index) => ({
        hash,
        shortHash: `c${index.toString().padStart(6, '0')}`,
        message: `Commit ${index}`,
        authorName: 'Alice',
        authorEmail: 'alice@example.com',
        parentHashes: ['1111111111111111111111111111111111111111'],
        isMerge: false,
        inSelectedRange: true,
      })),
      currentUserCommitIds,
      commitsTruncated: true,
      commitLimit: 1000,
    };

    render(
      <CommitScopeSelector
        isOpen
        onClose={vi.fn()}
        options={largeOptions}
        selection={{ baseCommitish: 'origin/main', targetCommitish: 'HEAD' }}
        onApply={onApply}
      />,
    );

    expect(screen.getByText(/已从服务端限制为最近 1000 条/)).toBeInTheDocument();
    expect(screen.getByText(/当前列表仅渲染前 500 条提交/)).toBeInTheDocument();
    expect(screen.getByText(/含 20 个未在当前列表展示的提交/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Commit 499/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Commit 500/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '应用选定提交' }));
    expect(onApply.mock.calls[0]?.[0].commitIds).toHaveLength(520);
  });
});
