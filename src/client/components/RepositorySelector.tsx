import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  shift,
  useClick,
  useDismiss,
  useFloating,
  useInteractions,
  useRole,
} from '@floating-ui/react';
import { Check, ChevronDown, FolderGit2, Loader2, RefreshCw, Search } from 'lucide-react';
import { useMemo, useState } from 'react';

import type { RepositoriesResponse, RepositoryInfo, RepositoryPlatform } from '../../types/diff';

interface RepositorySelectorProps {
  repositories: RepositoriesResponse;
  onChange: (repositoryId: string) => Promise<void> | void;
  isSwitching?: boolean;
  onRefresh?: () => Promise<void> | void;
  isRefreshing?: boolean;
}

const PLATFORM_LABELS: Record<RepositoryPlatform, string> = {
  android: 'Android',
  harmony: 'HarmonyOS',
  ios: 'iOS',
  other: '其他',
};

const KIND_LABELS: Record<RepositoryInfo['kind'], string> = {
  base: '基础仓',
  worktree: '工作区',
  repository: '仓库',
};

const PLATFORM_ORDER: RepositoryPlatform[] = ['android', 'harmony', 'ios', 'other'];

const matchesQuery = (repository: RepositoryInfo, query: string) => {
  if (!query) return true;
  const searchable = [
    repository.name,
    repository.repositoryName,
    repository.currentBranch,
    repository.relativePath,
    PLATFORM_LABELS[repository.platform],
    KIND_LABELS[repository.kind],
  ]
    .join(' ')
    .toLowerCase();
  return searchable.includes(query.toLowerCase());
};

export function RepositorySelector({
  repositories,
  onChange,
  isSwitching = false,
  onRefresh,
  isRefreshing = false,
}: RepositorySelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const currentRepository = repositories.repositories.find(
    (repository) => repository.id === repositories.currentRepositoryId,
  );

  const { refs, floatingStyles, context } = useFloating({
    open: isOpen,
    onOpenChange: (open) => {
      setIsOpen(open);
      if (!open) setQuery('');
    },
    placement: 'bottom-end',
    middleware: [offset(6), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });

  const click = useClick(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: 'dialog' });
  const { getReferenceProps, getFloatingProps } = useInteractions([click, dismiss, role]);

  const groupedRepositories = useMemo(
    () =>
      PLATFORM_ORDER.map((platform) => ({
        platform,
        repositories: repositories.repositories.filter(
          (repository) =>
            repository.platform === platform && matchesQuery(repository, query.trim()),
        ),
      })).filter((group) => group.repositories.length > 0),
    [query, repositories.repositories],
  );

  if (!currentRepository) return null;

  const currentLabel = `${PLATFORM_LABELS[currentRepository.platform]} · ${currentRepository.name}`;
  const currentDetails = `${currentRepository.repositoryName} · ${currentRepository.currentBranch} · ${currentRepository.relativePath}`;

  const handleSelect = async (repositoryId: string) => {
    if (repositoryId === repositories.currentRepositoryId || isSwitching) {
      setIsOpen(false);
      return;
    }
    await onChange(repositoryId);
    setIsOpen(false);
  };

  const handleRefresh = async () => {
    if (!onRefresh || isRefreshing) return;
    await onRefresh();
  };

  return (
    <div className="relative">
      <button
        ref={refs.setReference}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={`选择仓库和工作区：${currentLabel}，${currentRepository.currentBranch}`}
        title={`${currentLabel}\n${currentDetails}`}
        disabled={isSwitching}
        className="flex items-center gap-2 rounded border border-github-border bg-github-bg-tertiary px-2 py-1 text-left transition-colors hover:border-github-text-secondary disabled:cursor-wait disabled:opacity-70"
        {...getReferenceProps()}
      >
        {isSwitching ? (
          <Loader2 size={14} className="animate-spin text-github-text-secondary" />
        ) : (
          <FolderGit2 size={14} className="text-github-text-secondary" />
        )}
        <span className="min-w-0 max-w-[220px]">
          <span className="block truncate text-xs font-medium text-github-text-primary">
            {currentLabel}
          </span>
          <code className="block truncate text-[10px] text-github-text-muted">
            {currentRepository.currentBranch}
          </code>
        </span>
        <ChevronDown size={12} className="shrink-0 text-github-text-secondary" />
      </button>

      {isOpen && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            className="z-50 w-[460px] max-w-[calc(100vw-16px)] overflow-hidden rounded-lg border border-github-border bg-github-bg-secondary shadow-xl"
            {...getFloatingProps()}
          >
            <div className="border-b border-github-border p-3">
              <div className="mb-2 flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-github-text-primary">
                    选择仓库和工作区
                  </div>
                  <div className="text-xs text-github-text-muted">
                    先确定平台与工作区，再选择该仓库内的分支或提交进行对比。
                  </div>
                </div>
                {onRefresh && (
                  <button
                    type="button"
                    onClick={() => void handleRefresh()}
                    disabled={isRefreshing}
                    className="flex shrink-0 items-center gap-1 rounded border border-github-border bg-github-bg-primary px-2 py-1 text-xs text-github-text-secondary transition-colors hover:text-github-text-primary disabled:cursor-wait disabled:opacity-70"
                    title="重新扫描 workspaceRoot 下的仓库和 worktree"
                  >
                    <RefreshCw size={12} className={isRefreshing ? 'animate-spin' : ''} />
                    刷新列表
                  </button>
                )}
              </div>
              <label className="flex items-center gap-2 rounded border border-github-border bg-github-bg-primary px-2 py-1.5">
                <Search size={14} className="text-github-text-muted" />
                <input
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索平台、仓库、工作区或分支..."
                  className="min-w-0 flex-1 bg-transparent text-xs text-github-text-primary outline-none placeholder:text-github-text-muted"
                />
              </label>
            </div>

            <div className="max-h-[460px] overflow-y-auto py-1">
              {groupedRepositories.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-github-text-muted">
                  没有匹配的仓库或工作区
                </div>
              ) : (
                groupedRepositories.map((group) => (
                  <div
                    key={group.platform}
                    className="border-b border-github-border last:border-b-0"
                  >
                    <div className="bg-github-bg-tertiary px-3 py-1.5 text-xs font-semibold text-github-text-secondary">
                      {PLATFORM_LABELS[group.platform]}
                    </div>
                    {group.repositories.map((repository) => {
                      const isCurrent = repository.id === repositories.currentRepositoryId;
                      return (
                        <button
                          key={repository.id}
                          type="button"
                          onClick={() => void handleSelect(repository.id)}
                          className={`flex w-full items-start gap-3 px-3 py-2.5 text-left transition-colors hover:bg-github-bg-tertiary ${
                            isCurrent ? 'bg-diff-selected-bg' : ''
                          }`}
                        >
                          <span className="mt-0.5 w-4 shrink-0 text-github-accent">
                            {isCurrent && <Check size={15} />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="truncate text-sm font-medium text-github-text-primary">
                                {repository.name}
                              </span>
                              <span className="shrink-0 rounded bg-github-bg-primary px-1.5 py-0.5 text-[10px] text-github-text-muted">
                                {KIND_LABELS[repository.kind]}
                              </span>
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-github-text-secondary">
                              仓库：{repository.repositoryName}
                            </span>
                            <code className="mt-0.5 block truncate text-[11px] text-github-text-muted">
                              分支：{repository.currentBranch}
                            </code>
                            <span className="mt-0.5 block truncate text-[10px] text-github-text-muted">
                              {repository.relativePath}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        </FloatingPortal>
      )}
    </div>
  );
}
