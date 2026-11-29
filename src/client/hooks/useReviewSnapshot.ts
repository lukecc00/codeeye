import { useCallback, useEffect, useMemo, useState } from 'react';

import type { DiffResponse, ReviewSnapshot } from '../../types/diff';
import {
  analyzeIncrementalDiff,
  buildIncrementalDiffData,
  createReviewSnapshot,
  loadReviewSnapshot,
  saveReviewSnapshot,
} from '../utils/reviewSnapshot';

export function useReviewSnapshot(diffData: DiffResponse | null, contextKey: string | null) {
  const [snapshot, setSnapshot] = useState<ReviewSnapshot | null>(null);
  const [loadedContextKey, setLoadedContextKey] = useState<string | null>(null);
  const [onlyIncremental, setOnlyIncremental] = useState(false);

  useEffect(() => {
    if (!diffData || !contextKey) {
      setSnapshot(null);
      setLoadedContextKey(null);
      setOnlyIncremental(false);
      return;
    }

    if (loadedContextKey === contextKey) return;

    const storedSnapshot = loadReviewSnapshot(contextKey);
    const nextSnapshot = storedSnapshot ?? createReviewSnapshot(contextKey, diffData);
    if (!storedSnapshot) {
      saveReviewSnapshot(nextSnapshot);
    }
    setSnapshot(nextSnapshot);
    setLoadedContextKey(contextKey);
    setOnlyIncremental(false);
  }, [contextKey, diffData, loadedContextKey]);

  const activeSnapshot = snapshot?.contextKey === contextKey ? snapshot : null;
  const analysis = useMemo(
    () => (diffData && activeSnapshot ? analyzeIncrementalDiff(diffData, activeSnapshot) : null),
    [activeSnapshot, diffData],
  );
  const displayDiffData = useMemo(
    () =>
      diffData && analysis
        ? buildIncrementalDiffData(diffData, analysis, onlyIncremental)
        : diffData,
    [analysis, diffData, onlyIncremental],
  );

  const markCurrentAsReviewed = useCallback(() => {
    if (!diffData || !contextKey) return;
    const nextSnapshot = createReviewSnapshot(contextKey, diffData);
    saveReviewSnapshot(nextSnapshot);
    setSnapshot(nextSnapshot);
    setLoadedContextKey(contextKey);
    setOnlyIncremental(false);
  }, [contextKey, diffData]);

  return {
    snapshot: activeSnapshot,
    analysis,
    displayDiffData,
    onlyIncremental,
    setOnlyIncremental,
    markCurrentAsReviewed,
  };
}
