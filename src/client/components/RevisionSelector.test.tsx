import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RevisionSelector } from './RevisionSelector';

vi.mock('lucide-react', () => ({
  Check: ({ size, className }: { size: number; className?: string }) => (
    <div data-testid="check-icon" data-size={size} className={className}>
      Check
    </div>
  ),
  ChevronDown: ({ size, className }: { size: number; className?: string }) => (
    <div data-testid="chevron-icon" data-size={size} className={className}>
      ChevronDown
    </div>
  ),
  GitBranch: ({ size, className }: { size: number; className?: string }) => (
    <div data-testid="git-branch-icon" data-size={size} className={className}>
      GitBranch
    </div>
  ),
  GitCommitHorizontal: ({ size, className }: { size: number; className?: string }) => (
    <div data-testid="git-commit-icon" data-size={size} className={className}>
      GitCommitHorizontal
    </div>
  ),
  Search: ({ size, className }: { size: number; className?: string }) => (
    <div data-testid="search-icon" data-size={size} className={className}>
      Search
    </div>
  ),
  Sparkles: ({ size, className }: { size: number; className?: string }) => (
    <div data-testid="sparkles-icon" data-size={size} className={className}>
      Sparkles
    </div>
  ),
}));

describe('RevisionSelector', () => {
  const options = {
    specialOptions: [
      { value: '.', label: '全部未提交更改' },
      { value: 'staged', label: '暂存区' },
      { value: 'working', label: '工作区' },
    ],
    branches: [{ name: 'main', current: false }],
    commits: [{ hash: 'abc1234', shortHash: 'abc1234', message: 'Commit A' }],
  };

  it('can restrict special states to values valid for the selector side', () => {
    render(
      <RevisionSelector
        label="基准"
        value="main"
        onChange={vi.fn()}
        options={options}
        allowedSpecialValues={[]}
      />,
    );

    fireEvent.click(screen.getByRole('combobox', { name: /基准:/ }));

    expect(screen.queryByRole('button', { name: /工作区/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /全部未提交更改/ })).not.toBeInTheDocument();
  });

  it('highlights selected branch and resolved commit', () => {
    render(
      <RevisionSelector
        label="目标"
        value="main"
        resolvedValue="abc1234"
        onChange={vi.fn()}
        options={options}
      />,
    );

    fireEvent.click(screen.getByRole('combobox', { name: /目标:/ }));

    const branchButton = screen.getByRole('button', { name: /main/ });
    const commitButton = screen.getByRole('button', { name: /abc1234/ });

    expect(branchButton).toHaveClass('bg-diff-selected-bg');
    expect(commitButton).toHaveClass('bg-diff-selected-bg');
  });

  it('hides reserved quick preset values from the special options list', () => {
    render(
      <RevisionSelector
        label="基准"
        value="main"
        onChange={vi.fn()}
        options={{
          ...options,
          specialOptions: [...options.specialOptions, { value: 'merge-base', label: 'Merge Base' }],
        }}
      />,
    );

    fireEvent.click(screen.getByRole('combobox', { name: /基准:/ }));

    expect(screen.queryByRole('button', { name: /Merge Base/ })).not.toBeInTheDocument();
  });

  it('renders a bounded commit list with a warning for large histories', () => {
    const largeOptions = {
      ...options,
      commits: Array.from({ length: 250 }, (_, index) => ({
        hash: `${index.toString().padStart(40, '0')}`,
        shortHash: `c${index.toString().padStart(6, '0')}`,
        message: `Commit ${index}`,
      })),
      commitsTruncated: true,
      commitLimit: 1000,
    };

    render(
      <RevisionSelector label="目标" value="main" onChange={vi.fn()} options={largeOptions} />,
    );

    fireEvent.click(screen.getByRole('combobox', { name: /目标:/ }));

    expect(screen.getByText(/已从服务端限制为最近 1000 条/)).toBeInTheDocument();
    expect(screen.getByText(/当前仅渲染前 200 条匹配结果/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Commit 199/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Commit 200/ })).not.toBeInTheDocument();
  });
});
