import { fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { DiffQuickMenu, getPreviousCommitPreset } from './DiffQuickMenu';

const options = {
  specialOptions: [
    { value: '.', label: '全部未提交更改' },
    { value: 'staged', label: '暂存区' },
    { value: 'working', label: '工作区' },
  ],
  branches: [{ name: 'main', current: true }],
  commits: [
    {
      hash: '1f23cd1aaaaabbbbbcccccdddddeeeeefffff000',
      shortHash: '1f23cd1',
      message: 'chore: release v3.1.5',
    },
  ],
  originDefaultBranch: 'origin/main',
};

describe('getPreviousCommitPreset', () => {
  it.each(['', '.', 'staged', 'working'])('uses HEAD as target for %s', (targetRevision) => {
    expect(getPreviousCommitPreset(targetRevision)).toEqual({
      baseCommitish: 'HEAD^',
      targetCommitish: 'HEAD',
    });
  });

  it('uses selected target when it is already a commit-ish', () => {
    expect(getPreviousCommitPreset('HEAD')).toEqual({
      baseCommitish: 'HEAD^^',
      targetCommitish: 'HEAD^',
    });

    expect(getPreviousCommitPreset('main')).toEqual({
      baseCommitish: 'main^^',
      targetCommitish: 'main^',
    });

    expect(getPreviousCommitPreset('abc1234')).toEqual({
      baseCommitish: 'abc1234^^',
      targetCommitish: 'abc1234^',
    });
  });
});

describe('DiffQuickMenu', () => {
  it('shows the resolved target commit and message for a previous-pair selection', () => {
    render(
      createElement(DiffQuickMenu, {
        options,
        selection: { baseCommitish: 'HEAD^^', targetCommitish: 'HEAD^' },
        resolvedBaseRevision: '88aabb0',
        resolvedTargetRevision: '1f23cd1',
        onSelectDiff: vi.fn(),
        onOpenAdvanced: vi.fn(),
        onOpenCommitScope: vi.fn(),
      }),
    );

    expect(
      screen.getByRole('button', { name: /版本选择菜单：从 HEAD\^\^ 到 1f23cd1/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /版本选择菜单：/ }));
    expect(screen.getAllByText('chore: release v3.1.5')).toHaveLength(2);
  });

  it('highlights resolved commit in the inline recent commits list for previous-pair selection', async () => {
    render(
      createElement(DiffQuickMenu, {
        options,
        selection: { baseCommitish: 'HEAD^^', targetCommitish: 'HEAD^' },
        resolvedBaseRevision: '88aabb0',
        resolvedTargetRevision: '1f23cd1',
        onSelectDiff: vi.fn(),
        onOpenAdvanced: vi.fn(),
        onOpenCommitScope: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /版本选择菜单：/ }));

    const commitButton = await screen.findByRole('button', { name: /chore: release v3\.1\.5/ });
    expect(commitButton).toHaveClass('bg-diff-selected-bg');
  });

  it('shows only requested quick diff presets', () => {
    render(
      createElement(DiffQuickMenu, {
        options,
        selection: { baseCommitish: 'HEAD', targetCommitish: '.' },
        onSelectDiff: vi.fn(),
        onOpenAdvanced: vi.fn(),
        onOpenCommitScope: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /版本选择菜单：/ }));

    expect(screen.getByRole('button', { name: /未提交改动 vs 最新提交/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /与 main 相比/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /与 origin\/main 相比/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /查看最近一次提交/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /HEAD\.\.\.Staging/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Staging\.\.\.Working/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^main\.\.\.HEAD$/ })).not.toBeInTheDocument();
  });

  it('places the latest commit preset at the top of scenario cards', () => {
    render(
      createElement(DiffQuickMenu, {
        options,
        selection: { baseCommitish: 'HEAD', targetCommitish: '.' },
        onSelectDiff: vi.fn(),
        onOpenAdvanced: vi.fn(),
        onOpenCommitScope: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /版本选择菜单：/ }));

    const scenarioSection = screen.getByText('推荐场景').parentElement;
    expect(scenarioSection).not.toBeNull();

    const scenarioButtons = within(scenarioSection!).getAllByRole('button');
    expect(scenarioButtons[0]).toHaveTextContent('查看最近一次提交');
  });

  it('selects HEAD commit when latest commit preset is clicked', () => {
    const onSelectDiff = vi.fn();
    render(
      createElement(DiffQuickMenu, {
        options,
        selection: { baseCommitish: 'HEAD', targetCommitish: '.' },
        onSelectDiff,
        onOpenAdvanced: vi.fn(),
        onOpenCommitScope: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /版本选择菜单：/ }));
    fireEvent.click(screen.getByRole('button', { name: /查看最近一次提交/ }));

    expect(onSelectDiff).toHaveBeenCalledWith({
      baseCommitish: 'HEAD^',
      targetCommitish: 'HEAD',
    });
  });

  it('selects origin/main merge-base quick preset when available', () => {
    const onSelectDiff = vi.fn();
    render(
      createElement(DiffQuickMenu, {
        options,
        selection: { baseCommitish: 'HEAD', targetCommitish: '.' },
        onSelectDiff,
        onOpenAdvanced: vi.fn(),
        onOpenCommitScope: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /版本选择菜单：/ }));
    fireEvent.click(screen.getByRole('button', { name: /与 origin\/main 相比/ }));

    expect(onSelectDiff).toHaveBeenCalledWith({
      baseCommitish: 'origin/main',
      targetCommitish: '.',
      baseMode: 'merge-base',
    });
  });

  it('opens the selected commit scope picker', () => {
    const onOpenCommitScope = vi.fn();
    render(
      createElement(DiffQuickMenu, {
        options,
        selection: { baseCommitish: 'HEAD', targetCommitish: '.' },
        onSelectDiff: vi.fn(),
        onOpenAdvanced: vi.fn(),
        onOpenCommitScope,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /版本选择菜单：/ }));
    fireEvent.click(screen.getByRole('button', { name: /只审查我的提交/ }));
    expect(onOpenCommitScope).toHaveBeenCalledOnce();
  });

  it('restores the full branch diff from selected commit mode', () => {
    const onSelectDiff = vi.fn();
    render(
      createElement(DiffQuickMenu, {
        options,
        selection: {
          baseCommitish: 'origin/main',
          targetCommitish: 'HEAD',
          baseMode: 'merge-base',
          commitIds: ['1f23cd1aaaaabbbbbcccccdddddeeeeefffff000'],
        },
        onSelectDiff,
        onOpenAdvanced: vi.fn(),
        onOpenCommitScope: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /版本选择菜单：/ }));
    fireEvent.click(screen.getByRole('button', { name: /恢复完整分支 Diff/ }));

    expect(onSelectDiff).toHaveBeenCalledWith({
      baseCommitish: 'origin/main',
      targetCommitish: 'HEAD',
      baseMode: 'merge-base',
    });
  });

  it('shows merge-base in the current label', () => {
    render(
      createElement(DiffQuickMenu, {
        options,
        selection: { baseCommitish: 'origin/main', targetCommitish: '.', baseMode: 'merge-base' },
        onSelectDiff: vi.fn(),
        onOpenAdvanced: vi.fn(),
        onOpenCommitScope: vi.fn(),
      }),
    );

    expect(
      screen.getByRole('button', {
        name: '版本选择菜单：从 origin/main 到 未提交更改，使用共同祖先',
      }),
    ).toBeInTheDocument();
  });
});
