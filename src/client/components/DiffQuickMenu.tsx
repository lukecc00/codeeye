import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  useClick,
  useDismiss,
  useRole,
  useInteractions,
  FloatingPortal,
} from '@floating-ui/react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  GitBranch,
  GitCommitHorizontal,
  SlidersHorizontal,
  UserRoundCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import { type CommitInfo, type DiffSelection, type RevisionsResponse } from '../../types/diff';
import {
  createDiffSelection,
  diffSelectionsEqual,
  normalizeBaseMode,
} from '../../utils/diffSelection';

interface DiffQuickMenuProps {
  options: RevisionsResponse;
  selection: DiffSelection;
  resolvedBaseRevision?: string;
  resolvedTargetRevision?: string;
  onSelectDiff: (selection: DiffSelection) => void;
  onOpenAdvanced: () => void;
  onOpenCommitScope: () => void;
  compact?: boolean;
}

interface RevisionDisplay {
  label: string;
  detail: string;
  tone: 'default' | 'working' | 'branch' | 'commit';
}

interface PresetItem {
  key: string;
  title: string;
  subtitle: string;
  from: string;
  to: string;
  selection: DiffSelection;
}

const SPECIAL_LABEL_OVERRIDES: Record<string, string> = {
  '.': '未提交更改',
  staged: '暂存区',
  working: '工作区',
};

const SPECIAL_DETAILS: Record<string, string> = {
  '.': '工作区 + 暂存区里的全部未提交内容',
  staged: '已经 git add、尚未提交的内容',
  working: '尚未暂存的工作区内容',
};

const UNCOMMITTED_TARGETS = new Set(['.', 'staged', 'working']);

export const getPreviousCommitPreset = (targetRevision: string): DiffSelection => {
  const target =
    !targetRevision || UNCOMMITTED_TARGETS.has(targetRevision) ? 'HEAD' : `${targetRevision}^`;
  return createDiffSelection(`${target}^`, target);
};

const isPreviousPair = (selection: DiffSelection) => {
  if (normalizeBaseMode(selection.baseMode) === 'merge-base') {
    return false;
  }

  return (
    Boolean(selection.targetCommitish) &&
    selection.baseCommitish === `${selection.targetCommitish}^`
  );
};

const matchesCommitish = (value: string | undefined, commit: CommitInfo) => {
  if (!value) return false;
  return value === commit.shortHash || value === commit.hash;
};

const getCommitLabel = (commit: CommitInfo, withCaret: boolean) => {
  return withCaret ? `${commit.shortHash}^` : commit.shortHash;
};

const resolveDisplayLabel = (
  options: RevisionsResponse,
  value: string,
  resolvedValue?: string,
): string => {
  if (!value) return '请选择...';

  const caret = value.endsWith('^');
  const baseValue = caret ? value.slice(0, -1) : value;

  const override = SPECIAL_LABEL_OVERRIDES[value];
  if (override) return override;

  const special = options.specialOptions.find((opt) => opt.value === value);
  if (special) return special.label;

  const branch = options.branches.find((b) => b.name === baseValue);
  if (branch || options.originDefaultBranch === baseValue) {
    return caret ? `${baseValue}^` : baseValue;
  }

  const commit = options.commits.find((c) => c.shortHash === baseValue || c.hash === baseValue);
  if (commit) return getCommitLabel(commit, caret);

  if (resolvedValue) {
    const resolvedCommit = options.commits.find(
      (c) => c.shortHash === resolvedValue || c.hash === resolvedValue,
    );
    if (resolvedCommit) return getCommitLabel(resolvedCommit, false);
  }

  if (baseValue.startsWith('HEAD')) {
    return value;
  }

  return value;
};

const resolveRevisionDisplay = (
  options: RevisionsResponse,
  value: string,
  resolvedValue?: string,
): RevisionDisplay => {
  const label = resolveDisplayLabel(options, value, resolvedValue);
  const baseValue = value.endsWith('^') ? value.slice(0, -1) : value;

  if (SPECIAL_LABEL_OVERRIDES[value]) {
    return { label, detail: SPECIAL_DETAILS[value] ?? '未提交状态', tone: 'working' };
  }

  const branch = options.branches.find((item) => item.name === baseValue);
  if (branch || options.originDefaultBranch === baseValue) {
    return {
      label,
      detail: branch?.current ? '当前分支' : '分支',
      tone: 'branch',
    };
  }

  const commit = options.commits.find(
    (item) => matchesCommitish(baseValue, item) || matchesCommitish(resolvedValue, item),
  );
  if (commit) {
    return {
      label,
      detail: commit.message,
      tone: 'commit',
    };
  }

  return { label, detail: value.endsWith('^') ? '上一个提交' : 'Git 引用', tone: 'default' };
};

const buildPreset = (
  key: string,
  title: string,
  subtitle: string,
  selection: DiffSelection,
  options: RevisionsResponse,
): PresetItem => ({
  key,
  title,
  subtitle,
  from: resolveDisplayLabel(options, selection.baseCommitish),
  to: resolveDisplayLabel(options, selection.targetCommitish),
  selection,
});

export function DiffQuickMenu({
  options,
  selection,
  resolvedBaseRevision,
  resolvedTargetRevision,
  onSelectDiff,
  onOpenAdvanced,
  onOpenCommitScope,
  compact = false,
}: DiffQuickMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const isCompact = compact;

  const { refs, floatingStyles, context } = useFloating({
    open: isOpen,
    onOpenChange: setIsOpen,
    placement: 'bottom-end',
    middleware: [offset(8), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });

  const click = useClick(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: 'menu' });

  const { getReferenceProps, getFloatingProps } = useInteractions([click, dismiss, role]);

  const baseDisplay = useMemo(
    () => resolveRevisionDisplay(options, selection.baseCommitish, resolvedBaseRevision),
    [options, resolvedBaseRevision, selection.baseCommitish],
  );
  const targetDisplay = useMemo(
    () => resolveRevisionDisplay(options, selection.targetCommitish, resolvedTargetRevision),
    [options, resolvedTargetRevision, selection.targetCommitish],
  );
  const isMergeBase = normalizeBaseMode(selection.baseMode) === 'merge-base';
  const isCommitScope = Boolean(selection.commitIds?.length);
  const currentLabel = isCommitScope
    ? `只审查 ${selection.commitIds?.length ?? 0} 个选定提交`
    : `从 ${baseDisplay.label} 到 ${targetDisplay.label}${isMergeBase ? '，使用共同祖先' : ''}`;

  const mainBranch = useMemo(
    () =>
      options.branches.find((branch) => branch.name === 'main') ||
      options.branches.find((branch) => branch.name === 'master'),
    [options.branches],
  );

  const quickPresets = useMemo(() => {
    const headPreset = createDiffSelection('HEAD^', 'HEAD');
    const presets: PresetItem[] = [
      buildPreset(
        'head',
        '查看最近一次提交',
        '只看当前 HEAD 这一个提交带来的变化。',
        headPreset,
        options,
      ),
      buildPreset(
        'head-uncommitted',
        '未提交改动 vs 最新提交',
        '查看已暂存、未暂存以及未 add 新文件，相对当前 HEAD 的变化。',
        createDiffSelection('HEAD', '.', 'merge-base'),
        options,
      ),
    ];

    if (mainBranch) {
      presets.push(
        buildPreset(
          'main-uncommitted',
          `与 ${mainBranch.name} 相比`,
          '适合查看当前分支相对主分支的全部未提交变化。',
          createDiffSelection(mainBranch.name, '.', 'merge-base'),
          options,
        ),
      );
    }

    if (options.originDefaultBranch) {
      presets.push(
        buildPreset(
          'origin-uncommitted',
          `与 ${options.originDefaultBranch} 相比`,
          '适合提 MR 前确认相对远端主干的完整改动。',
          createDiffSelection(options.originDefaultBranch, '.', 'merge-base'),
          options,
        ),
      );
    }

    const previousCommitPreset = getPreviousCommitPreset(selection.targetCommitish);
    presets.push(
      buildPreset(
        'previous-commit',
        '回到上一个提交',
        '沿当前目标向前移动一个提交，快速检查相邻提交差异。',
        previousCommitPreset,
        options,
      ),
    );

    return presets;
  }, [mainBranch, options, selection.targetCommitish]);

  const handleSelect = (nextSelection: DiffSelection) => {
    onSelectDiff(nextSelection);
    setIsOpen(false);
  };

  const handleOpenAdvanced = () => {
    setIsOpen(false);
    onOpenAdvanced();
  };

  const getToneClasses = (tone: RevisionDisplay['tone']) => {
    switch (tone) {
      case 'working':
        return 'border-github-warning/40 bg-github-warning/10 text-github-warning';
      case 'branch':
        return 'border-github-accent/40 bg-github-accent/10 text-github-text-primary';
      case 'commit':
        return 'border-diff-selected-border bg-diff-selected-bg text-github-text-primary';
      default:
        return 'border-github-border bg-github-bg-primary text-github-text-primary';
    }
  };

  const renderRevisionPill = (display: RevisionDisplay, label: string, compactPill = false) => (
    <span
      className={`min-w-0 rounded-md border px-2 py-1 ${getToneClasses(display.tone)} ${
        compactPill ? 'max-w-[120px]' : 'max-w-[170px]'
      }`}
    >
      <span className="block text-[9px] font-semibold uppercase tracking-wide text-github-text-muted">
        {label}
      </span>
      <span className="block truncate text-xs font-semibold">{display.label}</span>
    </span>
  );

  const renderPresetButton = (preset: PresetItem) => {
    const active = diffSelectionsEqual(selection, preset.selection);
    return (
      <button
        key={preset.key}
        type="button"
        onClick={() => handleSelect(preset.selection)}
        className={`group w-full rounded-xl border px-3 py-2.5 text-left transition-all ${
          active
            ? 'border-diff-selected-border bg-diff-selected-bg shadow-sm'
            : 'border-github-border bg-github-bg-primary hover:border-github-text-muted hover:bg-github-bg-tertiary'
        }`}
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-github-text-primary">
              {preset.title}
            </span>
            <span className="mt-0.5 block text-xs leading-5 text-github-text-secondary">
              {preset.subtitle}
            </span>
            <span className="mt-2 flex min-w-0 items-center gap-1.5 text-[11px] text-github-text-muted">
              <code className="truncate rounded bg-github-bg-tertiary px-1.5 py-0.5">
                {preset.from}
              </code>
              <ArrowRight size={12} className="shrink-0" />
              <code className="truncate rounded bg-github-bg-tertiary px-1.5 py-0.5">
                {preset.to}
              </code>
            </span>
          </span>
          {active && <Check size={15} className="mt-0.5 shrink-0 text-github-warning" />}
        </span>
      </button>
    );
  };

  const renderCommitButton = (commit: CommitInfo) => {
    const preset = createDiffSelection(`${commit.shortHash}^`, commit.shortHash);
    const active = isPreviousPair(selection)
      ? matchesCommitish(selection.targetCommitish, commit) ||
        matchesCommitish(resolvedTargetRevision, commit)
      : diffSelectionsEqual(selection, preset);

    return (
      <button
        key={commit.hash}
        type="button"
        onClick={() => handleSelect(preset)}
        className={`flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
          active ? 'bg-diff-selected-bg' : 'hover:bg-github-bg-tertiary'
        }`}
      >
        <GitCommitHorizontal size={15} className="mt-0.5 shrink-0 text-github-text-muted" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-github-text-primary">
            {commit.message}
          </span>
          <code className="mt-0.5 block text-[11px] text-github-text-muted">
            {commit.shortHash} · 对比它的上一个提交
          </code>
        </span>
        {active && <Check size={14} className="mt-0.5 shrink-0 text-github-warning" />}
      </button>
    );
  };

  return (
    <div className="relative">
      <button
        ref={refs.setReference}
        type="button"
        className="group cursor-pointer"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={`版本选择菜单：${currentLabel}`}
        title={currentLabel}
        {...getReferenceProps()}
      >
        {isCompact ? (
          <div className="flex items-center gap-1.5 rounded-lg border border-github-border bg-github-bg-tertiary px-2 py-2 transition-colors hover:border-github-text-secondary">
            <GitBranch size={14} className="text-github-text-secondary" />
            <ChevronDown
              size={12}
              className="text-github-text-secondary transition-colors group-hover:text-github-text-primary"
            />
          </div>
        ) : (
          <div className="flex max-w-[440px] items-center gap-2 rounded-xl border border-github-border bg-github-bg-tertiary px-2.5 py-1.5 text-left shadow-sm transition-colors hover:border-github-text-secondary">
            <GitBranch size={14} className="shrink-0 text-github-text-secondary" />
            <div className="flex min-w-0 items-center gap-1.5">
              {renderRevisionPill(baseDisplay, '基准', true)}
              <ArrowRight size={13} className="shrink-0 text-github-text-muted" />
              {renderRevisionPill(targetDisplay, '目标', true)}
            </div>
            <span className="shrink-0 rounded-full border border-github-border px-1.5 py-0.5 text-[10px] text-github-text-muted">
              {isCommitScope
                ? `${selection.commitIds?.length ?? 0} 个提交`
                : isMergeBase
                  ? '共同祖先'
                  : '直接'}
            </span>
            <ChevronDown
              size={12}
              className="shrink-0 text-github-text-secondary transition-colors group-hover:text-github-text-primary"
            />
          </div>
        )}
      </button>

      {isOpen && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            className="z-50 w-[440px] max-w-[calc(100vw-16px)] overflow-hidden rounded-2xl border border-github-border bg-github-bg-secondary shadow-2xl"
            {...getFloatingProps()}
          >
            <div className="border-b border-github-border bg-github-bg-tertiary/70 p-4">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-github-text-primary">当前对比</div>
                  <div className="text-xs text-github-text-muted">
                    左侧是基准，右侧是你正在审查的目标。
                  </div>
                </div>
                <span className="rounded-full border border-github-border px-2 py-1 text-[11px] text-github-text-secondary">
                  {isCommitScope ? '选定提交视图' : isMergeBase ? '共同祖先对比' : '直接对比'}
                </span>
              </div>
              <div className="flex items-stretch gap-2">
                <div className="min-w-0 flex-1 rounded-xl border border-github-border bg-github-bg-primary p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-github-text-muted">
                    Base · 从这里开始
                  </div>
                  <div className="mt-1 truncate text-sm font-semibold text-github-text-primary">
                    {baseDisplay.label}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-github-text-secondary">
                    {baseDisplay.detail}
                  </div>
                </div>
                <div className="flex items-center text-github-text-muted">
                  <ArrowRight size={16} />
                </div>
                <div className="min-w-0 flex-1 rounded-xl border border-github-border bg-github-bg-primary p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-github-text-muted">
                    Target · 看到这些变化
                  </div>
                  <div className="mt-1 truncate text-sm font-semibold text-github-text-primary">
                    {targetDisplay.label}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-github-text-secondary">
                    {targetDisplay.detail}
                  </div>
                </div>
              </div>
            </div>

            <div className="max-h-[560px] overflow-y-auto p-3">
              <div className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-github-text-muted">
                推荐场景
              </div>
              <div className="grid gap-2">{quickPresets.map(renderPresetButton)}</div>

              {options.commits.length > 0 && (
                <>
                  {isCommitScope && (
                    <button
                      onClick={() =>
                        handleSelect(
                          createDiffSelection(
                            selection.baseCommitish,
                            selection.targetCommitish,
                            selection.baseMode,
                          ),
                        )
                      }
                      className="mt-3 flex w-full items-center justify-between rounded-xl border border-github-accent/50 bg-github-accent/10 px-3 py-3 text-left transition-colors hover:bg-github-accent/20"
                      type="button"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <GitBranch size={16} className="shrink-0 text-github-accent" />
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-github-text-primary">
                            恢复完整分支 Diff
                          </span>
                          <span className="block text-xs text-github-text-secondary">
                            保留当前基准和目标，只清除个人提交筛选。
                          </span>
                        </span>
                      </span>
                      <ArrowRight size={15} className="shrink-0 text-github-accent" />
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setIsOpen(false);
                      onOpenCommitScope();
                    }}
                    className={`mt-3 flex w-full items-center justify-between rounded-xl border px-3 py-3 text-left transition-colors ${
                      isCommitScope
                        ? 'border-diff-selected-border bg-diff-selected-bg'
                        : 'border-github-border bg-github-bg-primary hover:border-github-text-muted hover:bg-github-bg-tertiary'
                    }`}
                    type="button"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <UserRoundCheck size={16} className="shrink-0 text-github-accent" />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-github-text-primary">
                          只审查我的提交
                        </span>
                        <span className="block text-xs text-github-text-secondary">
                          自动按 Git 邮箱筛选，可手动勾选提交；不会修改工作区。
                        </span>
                      </span>
                    </span>
                    {isCommitScope && <Check size={15} className="shrink-0 text-github-warning" />}
                  </button>
                  <div className="mt-4">
                    <div className="mb-1 flex items-center justify-between px-1">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-github-text-muted">
                        最近提交
                      </div>
                      <div className="text-[11px] text-github-text-muted">
                        点击后自动与上一提交对比
                      </div>
                    </div>
                    <div className="rounded-xl border border-github-border bg-github-bg-primary p-1">
                      {options.commits.map(renderCommitButton)}
                    </div>
                  </div>
                </>
              )}

              <button
                onClick={handleOpenAdvanced}
                className="mt-3 flex w-full items-center justify-between rounded-xl border border-github-border bg-github-bg-primary px-3 py-2.5 text-left transition-colors hover:border-github-text-muted hover:bg-github-bg-tertiary"
                type="button"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <SlidersHorizontal size={15} className="shrink-0 text-github-text-secondary" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-github-text-primary">
                      精确选择对比范围
                    </span>
                    <span className="block text-xs text-github-text-secondary">
                      分别选择基准和目标，适合跨分支或指定 commit 对比。
                    </span>
                  </span>
                </span>
                <ChevronDown size={12} className="-rotate-90 text-github-text-muted" />
              </button>
            </div>
          </div>
        </FloatingPortal>
      )}
    </div>
  );
}
