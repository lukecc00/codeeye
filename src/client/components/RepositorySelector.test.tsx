import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RepositorySelector } from './RepositorySelector';

const repositories = {
  currentRepositoryId: 'android-task',
  repositories: [
    {
      id: 'android-task',
      name: 'shortplay_episode_header_point1',
      repositoryName: 'demo_app_android',
      platform: 'android' as const,
      kind: 'worktree' as const,
      path: '/workspace/demoapp/worktrees/shortplay_episode_header_point1',
      relativePath: 'worktrees/shortplay_episode_header_point1',
      currentBranch: 'feat/shortplay',
      defaultBranch: 'origin/alpha',
    },
    {
      id: 'ios-task',
      name: 'ios_2590288_audio_thumb',
      repositoryName: 'demo_app_ios',
      platform: 'ios' as const,
      kind: 'worktree' as const,
      path: '/workspace/demoapp/worktrees/ios_2590288_audio_thumb',
      relativePath: 'worktrees/ios_2590288_audio_thumb',
      currentBranch: 'feature/audio-thumb',
      defaultBranch: 'origin/alpha',
    },
  ],
};

describe('RepositorySelector', () => {
  it('shows platform, worktree and branch identity', () => {
    render(<RepositorySelector repositories={repositories} onChange={vi.fn()} />);

    expect(screen.getByText('Android · shortplay_episode_header_point1')).toBeInTheDocument();
    expect(screen.getByText('feat/shortplay')).toBeInTheDocument();
  });

  it('filters repositories and switches to the selected worktree', async () => {
    const onChange = vi.fn().mockResolvedValue(undefined);
    render(<RepositorySelector repositories={repositories} onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: /选择仓库和工作区/ }));
    fireEvent.change(screen.getByPlaceholderText('搜索平台、仓库、工作区或分支...'), {
      target: { value: 'iOS' },
    });

    expect(screen.queryByText('shortplay_episode_header_point1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /ios_2590288_audio_thumb/ }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('ios-task'));
  });

  it('refreshes repository list from the dropdown', async () => {
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    render(
      <RepositorySelector repositories={repositories} onChange={vi.fn()} onRefresh={onRefresh} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /选择仓库和工作区/ }));
    fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));

    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });
});
