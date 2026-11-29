import { ArrowRight, Info, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useHotkeysContext } from 'react-hotkeys-hook';

import { type DiffSelection, type RevisionsResponse } from '../../types/diff';
import { createDiffSelection } from '../../utils/diffSelection';

import { RevisionSelector } from './RevisionSelector';

interface RevisionDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  options: RevisionsResponse;
  selection: DiffSelection;
  resolvedBaseRevision?: string;
  resolvedTargetRevision?: string;
  onApply: (selection: DiffSelection) => void;
}

const SPECIAL_LABELS: Record<string, string> = {
  '.': '未提交更改',
  staged: '暂存区',
  working: '工作区',
};

function getRevisionLabel(options: RevisionsResponse, value: string, resolvedValue?: string) {
  if (!value) return '请选择';
  if (SPECIAL_LABELS[value]) return SPECIAL_LABELS[value];

  const branch = options.branches.find((item) => item.name === value);
  if (branch) return branch.name;

  const commit = options.commits.find(
    (item) =>
      item.shortHash === value ||
      item.hash === value ||
      item.shortHash === resolvedValue ||
      item.hash === resolvedValue,
  );
  if (commit) return `${commit.shortHash} · ${commit.message}`;

  return value;
}

export function RevisionDetailModal({
  isOpen,
  onClose,
  options,
  selection,
  resolvedBaseRevision,
  resolvedTargetRevision,
  onApply,
}: RevisionDetailModalProps) {
  const [localSelection, setLocalSelection] = useState(selection);
  const { enableScope, disableScope } = useHotkeysContext();
  const localBase = localSelection.baseCommitish;
  const localTarget = localSelection.targetCommitish;
  const specialValues = useMemo(() => new Set(['.', 'staged', 'working']), []);
  const fallbackBase =
    options.originDefaultBranch ||
    options.branches.find((branch) => branch.current)?.name ||
    options.branches[0]?.name ||
    'HEAD';

  useEffect(() => {
    setLocalSelection(selection);
  }, [selection]);

  useEffect(() => {
    if (isOpen) {
      disableScope('navigation');
    } else {
      enableScope('navigation');
    }

    return () => {
      enableScope('navigation');
    };
  }, [isOpen, enableScope, disableScope]);

  const baseDisabledValues = useMemo(() => {
    const targetCommitish = resolvedTargetRevision || localTarget;
    const targetIndex = options.commits.findIndex(
      (commit) => commit.shortHash === targetCommitish || commit.hash === targetCommitish,
    );
    if (targetIndex === -1) return localTarget ? [localTarget] : [];
    const disabledValues = options.commits
      .slice(0, targetIndex + 1)
      .map((commit) => commit.shortHash);
    if (localTarget && !disabledValues.includes(localTarget)) {
      disabledValues.push(localTarget);
    }
    if (!disabledValues.includes('working')) {
      disabledValues.push('working');
    }
    return disabledValues;
  }, [localTarget, resolvedTargetRevision, options.commits]);

  const targetDisabledValues = useMemo(() => {
    const baseCommitish = resolvedBaseRevision || localBase;
    const baseIndex = options.commits.findIndex(
      (commit) => commit.shortHash === baseCommitish || commit.hash === baseCommitish,
    );
    if (baseIndex === -1) return localBase ? [localBase] : [];
    const disabledValues = options.commits.slice(baseIndex).map((commit) => commit.shortHash);
    if (localBase && !disabledValues.includes(localBase)) {
      disabledValues.push(localBase);
    }
    return disabledValues;
  }, [localBase, resolvedBaseRevision, options.commits]);

  if (!isOpen) return null;

  const hasInvalidSelection =
    localBase === localTarget ||
    (specialValues.has(localBase) && !(localBase === 'staged' && localTarget === 'working'));

  const handleApply = () => {
    onApply(createDiffSelection(localSelection.baseCommitish, localSelection.targetCommitish));
    onClose();
  };

  const baseLabel = getRevisionLabel(options, localBase, resolvedBaseRevision);
  const targetLabel = getRevisionLabel(options, localTarget, resolvedTargetRevision);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative mx-4 w-full max-w-3xl overflow-hidden rounded-2xl border border-github-border bg-github-bg-secondary shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-github-border bg-github-bg-tertiary/70 p-5">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-github-text-muted">
              Compare Range
            </div>
            <h2 className="mt-1 text-xl font-semibold text-github-text-primary">
              精确选择对比范围
            </h2>
            <p className="mt-1 text-sm text-github-text-secondary">
              先选“从哪里开始”，再选“看到哪里为止”。CodeEye 会只展示目标相对基准产生的变化。
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-github-text-secondary transition-colors hover:bg-github-bg-primary hover:text-github-text-primary"
            aria-label="关闭详细对比"
            type="button"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5">
          <div className="mb-5 rounded-2xl border border-github-border bg-github-bg-primary p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-github-text-primary">
              <Info size={15} className="text-github-text-secondary" />
              将要对比
            </div>
            <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr] md:items-stretch">
              <div className="min-w-0 rounded-xl border border-github-border bg-github-bg-secondary p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-github-text-muted">
                  Base · 起点
                </div>
                <div className="mt-1 truncate text-sm font-semibold text-github-text-primary">
                  {baseLabel}
                </div>
              </div>
              <div className="flex items-center justify-center text-github-text-muted">
                <ArrowRight size={18} />
              </div>
              <div className="min-w-0 rounded-xl border border-github-border bg-github-bg-secondary p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-github-text-muted">
                  Target · 终点
                </div>
                <div className="mt-1 truncate text-sm font-semibold text-github-text-primary">
                  {targetLabel}
                </div>
              </div>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr] md:items-start">
            <RevisionSelector
              label="基准（从这里开始）"
              value={localBase}
              resolvedValue={resolvedBaseRevision}
              onChange={(value) =>
                setLocalSelection(createDiffSelection(value, localSelection.targetCommitish))
              }
              options={options}
              disabledValues={baseDisabledValues}
              allowedSpecialValues={localTarget === 'working' ? ['staged'] : []}
            />
            <div className="hidden pt-8 text-github-text-muted md:block">
              <ArrowRight size={18} />
            </div>
            <RevisionSelector
              label="目标（看到这里）"
              value={localTarget}
              resolvedValue={resolvedTargetRevision}
              onChange={(value) => {
                const nextBase =
                  value === 'working'
                    ? 'staged'
                    : specialValues.has(localSelection.baseCommitish)
                      ? fallbackBase
                      : localSelection.baseCommitish;
                setLocalSelection(createDiffSelection(nextBase, value));
              }}
              options={options}
              disabledValues={targetDisabledValues}
            />
          </div>

          {hasInvalidSelection && (
            <div className="mt-4 rounded-xl border border-github-danger/40 bg-github-danger/10 px-3 py-2 text-sm text-github-danger">
              当前组合无法计算差异。未提交状态只能放在目标侧；“工作区”目标会自动使用“暂存区”作为基准。
            </div>
          )}

          <div className="mt-5 flex justify-end gap-2">
            <button
              onClick={onClose}
              className="rounded-lg border border-github-border px-4 py-2 text-sm font-medium text-github-text-secondary transition-colors hover:bg-github-bg-tertiary hover:text-github-text-primary"
              type="button"
            >
              取消
            </button>
            <button
              onClick={handleApply}
              disabled={hasInvalidSelection}
              className="rounded-lg bg-github-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-github-accent/90 disabled:cursor-not-allowed disabled:opacity-50"
              type="button"
            >
              应用对比
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
