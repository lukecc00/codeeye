import type { BaseMode, DiffSelection } from '../types/diff.js';

export function normalizeBaseMode(baseMode?: BaseMode): BaseMode {
  return baseMode ?? 'direct';
}

export function createDiffSelection(
  baseCommitish: string,
  targetCommitish: string,
  baseMode?: BaseMode,
  commitIds?: string[],
): DiffSelection {
  const normalizedCommitIds = [...new Set(commitIds?.filter(Boolean) ?? [])].sort();
  return {
    baseCommitish,
    targetCommitish,
    ...(normalizeBaseMode(baseMode) === 'merge-base' ? { baseMode: 'merge-base' as const } : {}),
    ...(normalizedCommitIds.length > 0 ? { commitIds: normalizedCommitIds } : {}),
  };
}

export function diffSelectionsEqual(
  left: DiffSelection | null | undefined,
  right: DiffSelection | null | undefined,
): boolean {
  return (
    left?.baseCommitish === right?.baseCommitish &&
    left?.targetCommitish === right?.targetCommitish &&
    normalizeBaseMode(left?.baseMode) === normalizeBaseMode(right?.baseMode) &&
    (left?.commitIds ?? []).join(',') === (right?.commitIds ?? []).join(',')
  );
}

export function getDiffSelectionKey(selection: DiffSelection): string {
  return `${selection.baseCommitish}:${selection.targetCommitish}:${normalizeBaseMode(selection.baseMode)}:${selection.commitIds?.join(',') ?? ''}`;
}

export function getMergeBaseTargetRef(targetCommitish: string): string {
  if (targetCommitish === '.' || targetCommitish === 'staged' || targetCommitish === 'working') {
    return 'HEAD';
  }

  return targetCommitish;
}
