import {
  AlertTriangle,
  Check,
  GitCommitHorizontal,
  GitMerge,
  UserRoundCheck,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useHotkeysContext } from 'react-hotkeys-hook';

import type { DiffSelection, RevisionsResponse } from '../../types/diff';
import { createDiffSelection } from '../../utils/diffSelection';

interface CommitScopeSelectorProps {
  isOpen: boolean;
  onClose: () => void;
  options: RevisionsResponse;
  selection: DiffSelection;
  onApply: (selection: DiffSelection) => void;
}

const normalizeIdentity = (value?: string) => value?.trim().toLowerCase() ?? '';
const MAX_RENDERED_SCOPE_COMMITS = 500;

export function CommitScopeSelector({
  isOpen,
  onClose,
  options,
  selection,
  onApply,
}: CommitScopeSelectorProps) {
  const { enableScope, disableScope } = useHotkeysContext();
  const defaultBase = options.originDefaultBranch || options.branches[0]?.name || 'HEAD';
  const [baseCommitish, setBaseCommitish] = useState(defaultBase);
  const [selectedCommitIds, setSelectedCommitIds] = useState<string[]>([]);

  const rangeCommits = useMemo(
    () => options.commits.filter((commit) => commit.inSelectedRange !== false),
    [options.commits],
  );
  const renderedRangeCommits = useMemo(
    () => rangeCommits.slice(0, MAX_RENDERED_SCOPE_COMMITS),
    [rangeCommits],
  );
  const hiddenRangeCommitCount = Math.max(0, rangeCommits.length - renderedRangeCommits.length);
  const eligibleCommits = useMemo(() => {
    const email = normalizeIdentity(options.currentUserEmail);
    const name = normalizeIdentity(options.currentUserName);
    return renderedRangeCommits.filter(
      (commit) =>
        !commit.isMerge &&
        ((email && normalizeIdentity(commit.authorEmail) === email) ||
          (!email && name && normalizeIdentity(commit.authorName) === name)),
    );
  }, [options.currentUserEmail, options.currentUserName, renderedRangeCommits]);
  const defaultCurrentUserCommitIds = useMemo(
    () =>
      options.currentUserCommitIds?.length
        ? options.currentUserCommitIds
        : eligibleCommits.map((commit) => commit.hash),
    [eligibleCommits, options.currentUserCommitIds],
  );
  const renderedCommitHashes = useMemo(
    () => new Set(renderedRangeCommits.map((commit) => commit.hash)),
    [renderedRangeCommits],
  );

  useEffect(() => {
    if (!isOpen) return;
    setBaseCommitish(selection.baseCommitish || defaultBase);
    setSelectedCommitIds(
      selection.commitIds?.length ? selection.commitIds : defaultCurrentUserCommitIds,
    );
  }, [
    defaultBase,
    defaultCurrentUserCommitIds,
    isOpen,
    selection.baseCommitish,
    selection.commitIds,
  ]);

  useEffect(() => {
    if (isOpen) disableScope('navigation');
    else enableScope('navigation');
    return () => enableScope('navigation');
  }, [disableScope, enableScope, isOpen]);

  if (!isOpen) return null;

  const selectedSet = new Set(selectedCommitIds);
  const toggleCommit = (commitId: string) => {
    setSelectedCommitIds((current) =>
      current.includes(commitId)
        ? current.filter((candidate) => candidate !== commitId)
        : [...current, commitId],
    );
  };
  const selectedHiddenCommitCount = selectedCommitIds.filter(
    (commitId) => !renderedCommitHashes.has(commitId),
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative mx-4 flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-github-border bg-github-bg-secondary shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-github-border bg-github-bg-tertiary/70 p-5">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-github-text-muted">
              <UserRoundCheck size={14} /> Commit Scope
            </div>
            <h2 className="mt-1 text-xl font-semibold text-github-text-primary">只审查选定提交</h2>
            <p className="mt-1 text-sm text-github-text-secondary">
              默认选择当前 Git 用户的非 merge 提交，并在临时 Git index 中生成合成 Diff。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 hover:bg-github-bg-primary"
            aria-label="关闭提交筛选"
          >
            <X size={18} />
          </button>
        </div>

        <div className="overflow-y-auto p-5">
          <label className="block text-xs font-semibold text-github-text-secondary">
            公共基准
            <input
              value={baseCommitish}
              onChange={(event) => setBaseCommitish(event.target.value)}
              className="mt-1.5 w-full rounded-lg border border-github-border bg-github-bg-primary px-3 py-2 font-mono text-sm text-github-text-primary outline-none focus:border-github-accent"
            />
          </label>

          <div className="mt-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-github-text-primary">
                {options.currentUserName || '当前 Git 用户'}
              </div>
              <div className="text-xs text-github-text-muted">
                {options.currentUserEmail || '未配置 user.email'} · 已选 {selectedCommitIds.length}{' '}
                个个人提交
                {selectedHiddenCommitCount > 0
                  ? `，含 ${selectedHiddenCommitCount} 个未在当前列表展示的提交`
                  : ''}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setSelectedCommitIds(defaultCurrentUserCommitIds)}
                className="rounded-lg border border-github-border px-2.5 py-1.5 text-xs hover:bg-github-bg-tertiary"
              >
                选择我的提交
              </button>
              <button
                type="button"
                onClick={() => setSelectedCommitIds([])}
                className="rounded-lg border border-github-border px-2.5 py-1.5 text-xs hover:bg-github-bg-tertiary"
              >
                清空
              </button>
            </div>
          </div>

          <div className="mt-3 max-h-[360px] overflow-y-auto rounded-xl border border-github-border bg-github-bg-primary p-1">
            {(options.commitsTruncated || hiddenRangeCommitCount > 0) && (
              <div className="m-2 rounded-lg border border-github-warning/40 bg-github-warning/10 px-3 py-2 text-xs leading-5 text-github-text-secondary">
                {options.commitsTruncated
                  ? `仓库提交历史较大，已从服务端限制为最近 ${options.commitLimit ?? options.commits.length} 条。`
                  : ''}
                {hiddenRangeCommitCount > 0
                  ? ` 当前列表仅渲染前 ${renderedRangeCommits.length} 条提交；“选择我的提交”仍会纳入该范围内属于当前 Git 用户的全部非 merge 提交。`
                  : ''}
              </div>
            )}
            {renderedRangeCommits.map((commit) => {
              const selected = selectedSet.has(commit.hash);
              return (
                <button
                  key={commit.hash}
                  type="button"
                  onClick={() => toggleCommit(commit.hash)}
                  className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${selected ? 'bg-diff-selected-bg' : 'hover:bg-github-bg-tertiary'}`}
                >
                  <span
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${selected ? 'border-github-accent bg-github-accent text-white' : 'border-github-border'}`}
                  >
                    {selected && <Check size={12} />}
                  </span>
                  {commit.isMerge ? (
                    <GitMerge size={15} className="mt-0.5 shrink-0 text-github-warning" />
                  ) : (
                    <GitCommitHorizontal
                      size={15}
                      className="mt-0.5 shrink-0 text-github-text-muted"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-github-text-primary">
                      {commit.message}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-github-text-muted">
                      {commit.shortHash} · {commit.authorName || '未知作者'} &lt;
                      {commit.authorEmail || '未知邮箱'}&gt;
                      {commit.isMerge ? ' · merge commit' : ''}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-start gap-2 rounded-xl border border-github-warning/40 bg-github-warning/10 px-3 py-2 text-xs leading-5 text-github-text-secondary">
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-github-warning" />
            merge commit
            默认不选；如果其中包含你手工解决冲突的代码，请手动勾选。提交依赖未纳入时，CodeEye
            会停止并提示冲突，不会修改真实工作区。
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-github-border p-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-github-border px-4 py-2 text-sm hover:bg-github-bg-tertiary"
          >
            取消
          </button>
          <button
            type="button"
            disabled={!baseCommitish.trim() || selectedCommitIds.length === 0}
            onClick={() => {
              onApply(
                createDiffSelection(baseCommitish.trim(), 'HEAD', 'merge-base', selectedCommitIds),
              );
              onClose();
            }}
            className="rounded-lg bg-github-accent px-4 py-2 text-sm font-semibold text-white hover:bg-github-accent/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            应用选定提交
          </button>
        </div>
      </div>
    </div>
  );
}
