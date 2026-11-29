import { CheckCheck, Layers3 } from 'lucide-react';

import type { IncrementalDiffAnalysis } from '../utils/reviewSnapshot';

interface ReviewSnapshotToolbarProps {
  analysis: IncrementalDiffAnalysis | null;
  onlyIncremental: boolean;
  onOnlyIncrementalChange: (onlyIncremental: boolean) => void;
  onMarkCurrentAsReviewed: () => void;
  compact?: boolean;
}

const formatBaselineTime = (createdAt: string) =>
  new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(createdAt));

export function ReviewSnapshotToolbar({
  analysis,
  onlyIncremental,
  onOnlyIncrementalChange,
  onMarkCurrentAsReviewed,
  compact = false,
}: ReviewSnapshotToolbarProps) {
  if (!analysis) return null;

  const hasChanges = analysis.changedFileCount > 0;
  const summary = hasChanges
    ? `${analysis.changedFileCount} 个文件，+${analysis.additions} -${analysis.deletions}`
    : '暂无新增改动';
  const revertedSummary =
    analysis.revertedLines > 0 || analysis.removedFilePaths.length > 0
      ? `，${analysis.revertedLines + analysis.removedFilePaths.length} 处已回退或消失`
      : '';

  return (
    <div className="flex items-center gap-2 rounded-md border border-github-border bg-github-bg-tertiary p-1">
      {!compact && (
        <span
          className="px-2 text-xs text-github-text-secondary whitespace-nowrap"
          title={`审阅基线创建于 ${new Date(analysis.baselineCreatedAt).toLocaleString('zh-CN')}`}
        >
          较 {formatBaselineTime(analysis.baselineCreatedAt)}：{summary}
          {revertedSummary}
        </span>
      )}
      <button
        type="button"
        aria-pressed={onlyIncremental}
        onClick={() => onOnlyIncrementalChange(!onlyIncremental)}
        className={`flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
          onlyIncremental
            ? 'bg-indigo-500 text-white'
            : 'text-github-text-secondary hover:bg-github-bg-primary hover:text-github-text-primary'
        }`}
        title="只展示相对上次审阅基线的新变化"
      >
        <Layers3 size={14} />
        {compact ? '增量' : '只看新增改动'}
      </button>
      <button
        type="button"
        onClick={onMarkCurrentAsReviewed}
        className="flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium text-github-text-secondary transition-colors hover:bg-github-bg-primary hover:text-github-text-primary"
        title="将当前代码状态保存为新的审阅基线"
      >
        <CheckCheck size={14} />
        {compact ? '已看' : '标记当前为已看'}
      </button>
    </div>
  );
}
