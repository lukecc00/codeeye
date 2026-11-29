import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  useClick,
  useFocus,
  useDismiss,
  useRole,
  useInteractions,
  FloatingFocusManager,
  FloatingPortal,
} from '@floating-ui/react';
import { Check, ChevronDown, GitBranch, GitCommitHorizontal, Search, Sparkles } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';

import { type RevisionsResponse } from '../../types/diff';

const RESERVED_SPECIAL_OPTION_VALUES = new Set(['merge-base']);
const EMPTY_DISABLED_VALUES: string[] = [];
const MAX_RENDERED_COMMITS = 200;

interface RevisionSelectorProps {
  label: string;
  value: string;
  resolvedValue?: string;
  onChange: (value: string) => void;
  options: RevisionsResponse;
  disabledValues?: string[];
  allowedSpecialValues?: string[];
}

interface DisplayValue {
  primary: string;
  secondary: string;
  kind: 'state' | 'branch' | 'commit' | 'reference';
}

const SPECIAL_DESCRIPTIONS: Record<string, string> = {
  '.': '工作区和暂存区里的全部未提交内容',
  staged: '已经暂存、尚未提交的内容',
  working: '尚未暂存的工作区内容',
};

export function RevisionSelector({
  label,
  value,
  resolvedValue,
  onChange,
  options,
  disabledValues = EMPTY_DISABLED_VALUES,
  allowedSpecialValues,
}: RevisionSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');

  const { refs, floatingStyles, context } = useFloating({
    open: isOpen,
    onOpenChange: (open) => {
      setIsOpen(open);
      if (!open) setQuery('');
    },
    placement: 'bottom-start',
    middleware: [offset(6), flip(), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });

  const click = useClick(context);
  const focus = useFocus(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: 'listbox' });

  const { getReferenceProps, getFloatingProps } = useInteractions([click, focus, dismiss, role]);

  const isWorkingStagedMode =
    (value === 'working' && disabledValues.includes('staged')) ||
    (value === 'staged' && disabledValues.includes('working'));
  const visibleSpecialOptions = options.specialOptions.filter(
    (opt) =>
      !RESERVED_SPECIAL_OPTION_VALUES.has(opt.value) &&
      (allowedSpecialValues === undefined || allowedSpecialValues.includes(opt.value)),
  );

  const getDisplayValue = (): DisplayValue => {
    const special = options.specialOptions.find((opt) => opt.value === value);
    if (special) {
      return {
        primary: special.label,
        secondary: SPECIAL_DESCRIPTIONS[value] ?? '特殊工作区状态',
        kind: 'state',
      };
    }

    const branch = options.branches.find((item) => item.name === value);
    if (branch) {
      return {
        primary: branch.name,
        secondary: branch.current ? '当前所在分支' : '分支',
        kind: 'branch',
      };
    }

    const commit = options.commits.find(
      (item) =>
        item.shortHash === value ||
        item.hash === value ||
        item.shortHash === resolvedValue ||
        item.hash === resolvedValue,
    );
    if (commit) {
      return {
        primary: commit.message,
        secondary: commit.shortHash,
        kind: 'commit',
      };
    }

    return {
      primary: value || '请选择',
      secondary: resolvedValue && resolvedValue !== value ? `解析为 ${resolvedValue}` : 'Git 引用',
      kind: 'reference',
    };
  };

  const display = getDisplayValue();

  const handleSelect = (newValue: string) => {
    onChange(newValue);
    setIsOpen(false);
  };

  const isDisabled = (candidate: string) => disabledValues.includes(candidate);
  const normalizedQuery = query.trim().toLowerCase();
  const visibleCommits = useMemo(
    () =>
      options.commits.filter(
        (commit) =>
          !normalizedQuery ||
          `${commit.shortHash} ${commit.hash} ${commit.message}`
            .toLowerCase()
            .includes(normalizedQuery),
      ),
    [normalizedQuery, options.commits],
  );
  const renderedCommits = visibleCommits.slice(0, MAX_RENDERED_COMMITS);
  const hiddenCommitCount = Math.max(0, visibleCommits.length - renderedCommits.length);
  const visibleBranches = useMemo(
    () =>
      options.branches.filter(
        (branch) => !normalizedQuery || branch.name.toLowerCase().includes(normalizedQuery),
      ),
    [normalizedQuery, options.branches],
  );
  const filteredSpecialOptions = useMemo(
    () =>
      visibleSpecialOptions.filter(
        (option) =>
          !normalizedQuery ||
          `${option.label} ${SPECIAL_DESCRIPTIONS[option.value] ?? ''}`
            .toLowerCase()
            .includes(normalizedQuery),
      ),
    [normalizedQuery, visibleSpecialOptions],
  );

  const isCommitHighlighted = (shortHash: string, hash: string) => {
    if (shortHash === value || hash === value) return true;
    if (!resolvedValue) return false;
    return shortHash === resolvedValue || hash === resolvedValue;
  };

  const renderOption = (
    optionValue: string,
    primary: string,
    secondary: string,
    icon: ReactNode,
    highlighted: boolean,
  ) => {
    const disabled = isDisabled(optionValue);
    return (
      <button
        key={optionValue}
        type="button"
        onClick={() => handleSelect(optionValue)}
        disabled={disabled}
        className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
          highlighted ? 'bg-diff-selected-bg' : 'hover:bg-github-bg-tertiary'
        } ${disabled ? 'cursor-not-allowed opacity-40' : ''}`}
      >
        <span className="mt-0.5 shrink-0 text-github-text-muted">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-github-text-primary">
            {primary}
          </span>
          <span className="mt-0.5 block truncate text-xs text-github-text-muted">{secondary}</span>
        </span>
        {highlighted && <Check size={14} className="mt-0.5 shrink-0 text-github-warning" />}
      </button>
    );
  };

  const hasMatches =
    filteredSpecialOptions.length > 0 || visibleCommits.length > 0 || visibleBranches.length > 0;

  return (
    <>
      <button
        ref={refs.setReference}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={`${label}: ${display.primary}`}
        className="group flex min-w-0 flex-1 items-center gap-3 rounded-xl border border-github-border bg-github-bg-primary p-3 text-left transition-all hover:border-github-text-muted hover:bg-github-bg-tertiary"
        {...getReferenceProps()}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-github-border bg-github-bg-tertiary text-github-text-secondary">
          {display.kind === 'commit' ? (
            <GitCommitHorizontal size={16} />
          ) : display.kind === 'branch' ? (
            <GitBranch size={16} />
          ) : (
            <Sparkles size={16} />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-semibold uppercase tracking-wide text-github-text-muted">
            {label}
          </span>
          <span className="mt-0.5 block truncate text-sm font-semibold text-github-text-primary">
            {display.primary}
          </span>
          <span className="mt-0.5 block truncate text-xs text-github-text-secondary">
            {display.secondary}
          </span>
        </span>
        <ChevronDown
          size={14}
          className="shrink-0 text-github-text-muted transition-colors group-hover:text-github-text-primary"
        />
      </button>

      {isOpen && (
        <FloatingPortal>
          <FloatingFocusManager context={context} modal={false} initialFocus={-1}>
            <div
              ref={refs.setFloating}
              style={floatingStyles}
              className="z-[60] w-[420px] max-w-[calc(100vw-24px)] overflow-hidden rounded-2xl border border-github-border bg-github-bg-secondary shadow-2xl"
              {...getFloatingProps()}
            >
              <div className="border-b border-github-border bg-github-bg-tertiary/70 p-3">
                <div className="mb-2 text-sm font-semibold text-github-text-primary">
                  选择{label}
                </div>
                <label className="flex items-center gap-2 rounded-lg border border-github-border bg-github-bg-primary px-3 py-2">
                  <Search size={14} className="text-github-text-muted" />
                  <input
                    autoFocus
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索分支、提交标题或 hash"
                    className="min-w-0 flex-1 bg-transparent text-sm text-github-text-primary outline-none placeholder:text-github-text-muted"
                  />
                </label>
              </div>

              <div className="max-h-[440px] overflow-y-auto p-2">
                {!hasMatches && (
                  <div className="px-4 py-10 text-center text-sm text-github-text-muted">
                    没有匹配的分支或提交
                  </div>
                )}

                {filteredSpecialOptions.length > 0 && (
                  <div className="mb-2">
                    <div className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-github-text-muted">
                      工作区状态
                    </div>
                    {filteredSpecialOptions.map((option) =>
                      renderOption(
                        option.value,
                        option.label,
                        SPECIAL_DESCRIPTIONS[option.value] ?? '特殊状态',
                        <Sparkles size={15} />,
                        option.value === value,
                      ),
                    )}
                  </div>
                )}

                {!isWorkingStagedMode && visibleBranches.length > 0 && (
                  <div className="mb-2">
                    <div className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-github-text-muted">
                      分支
                    </div>
                    {visibleBranches.map((branch) =>
                      renderOption(
                        branch.name,
                        branch.name,
                        branch.current ? '当前所在分支' : '分支',
                        <GitBranch size={15} />,
                        branch.name === value,
                      ),
                    )}
                  </div>
                )}

                {!isWorkingStagedMode && visibleCommits.length > 0 && (
                  <div>
                    <div className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-github-text-muted">
                      最近提交
                    </div>
                    {(options.commitsTruncated || hiddenCommitCount > 0) && (
                      <div className="mb-2 rounded-lg border border-github-warning/40 bg-github-warning/10 px-3 py-2 text-xs leading-5 text-github-text-secondary">
                        {options.commitsTruncated
                          ? `仓库提交历史较大，已从服务端限制为最近 ${options.commitLimit ?? options.commits.length} 条。`
                          : ''}
                        {hiddenCommitCount > 0
                          ? ` 当前仅渲染前 ${renderedCommits.length} 条匹配结果，请继续输入关键词缩小范围。`
                          : ''}
                      </div>
                    )}
                    {renderedCommits.map((commit) =>
                      renderOption(
                        commit.shortHash,
                        commit.message,
                        commit.shortHash,
                        <GitCommitHorizontal size={15} />,
                        isCommitHighlighted(commit.shortHash, commit.hash),
                      ),
                    )}
                  </div>
                )}
              </div>
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      )}
    </>
  );
}
