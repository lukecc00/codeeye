import { fireEvent, render, screen } from '@testing-library/react';
import { HotkeysProvider } from 'react-hotkeys-hook';
import { describe, expect, it, vi } from 'vitest';

import { RevisionDetailModal } from './RevisionDetailModal';

describe('RevisionDetailModal', () => {
  it('clears hidden merge-base state when applying', () => {
    const onApply = vi.fn();

    render(
      <HotkeysProvider>
        <RevisionDetailModal
          isOpen
          onClose={vi.fn()}
          options={{
            specialOptions: [
              { value: '.', label: '全部未提交更改' },
              { value: 'staged', label: '暂存区' },
              { value: 'working', label: '工作区' },
            ],
            branches: [{ name: 'main', current: true }],
            commits: [{ hash: 'abc1234', shortHash: 'abc1234', message: 'Commit A' }],
          }}
          selection={{
            baseCommitish: 'origin/main',
            targetCommitish: '.',
            baseMode: 'merge-base',
          }}
          onApply={onApply}
        />
      </HotkeysProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '应用对比' }));

    expect(onApply).toHaveBeenCalledWith({
      baseCommitish: 'origin/main',
      targetCommitish: '.',
    });
  });

  it('does not offer uncommitted states on the base side', () => {
    render(
      <HotkeysProvider>
        <RevisionDetailModal
          isOpen
          onClose={vi.fn()}
          options={{
            specialOptions: [
              { value: '.', label: '全部未提交更改' },
              { value: 'staged', label: '暂存区' },
              { value: 'working', label: '工作区' },
            ],
            branches: [{ name: 'main', current: true }],
            commits: [{ hash: 'abc1234', shortHash: 'abc1234', message: 'Commit A' }],
          }}
          selection={{ baseCommitish: 'main', targetCommitish: '.' }}
          onApply={vi.fn()}
        />
      </HotkeysProvider>,
    );

    fireEvent.click(screen.getByRole('combobox', { name: /基准/ }));

    expect(screen.queryByRole('button', { name: /全部未提交更改/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /工作区/ })).not.toBeInTheDocument();
  });

  it('automatically pairs working tree with staging area', () => {
    const onApply = vi.fn();
    render(
      <HotkeysProvider>
        <RevisionDetailModal
          isOpen
          onClose={vi.fn()}
          options={{
            specialOptions: [
              { value: '.', label: '全部未提交更改' },
              { value: 'staged', label: '暂存区' },
              { value: 'working', label: '工作区' },
            ],
            branches: [{ name: 'main', current: true }],
            commits: [{ hash: 'abc1234', shortHash: 'abc1234', message: 'Commit A' }],
          }}
          selection={{ baseCommitish: 'main', targetCommitish: '.' }}
          onApply={onApply}
        />
      </HotkeysProvider>,
    );

    fireEvent.click(screen.getByRole('combobox', { name: /目标/ }));
    fireEvent.click(screen.getByRole('button', { name: /^工作区/ }));
    fireEvent.click(screen.getByRole('button', { name: '应用对比' }));

    expect(onApply).toHaveBeenCalledWith({ baseCommitish: 'staged', targetCommitish: 'working' });
  });
});
