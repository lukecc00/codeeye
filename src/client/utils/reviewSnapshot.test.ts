import { describe, expect, it, beforeEach } from 'vitest';

import type { DiffResponse } from '../../types/diff';

import {
  analyzeIncrementalDiff,
  buildIncrementalDiffData,
  createReviewSnapshot,
  loadReviewSnapshot,
  saveReviewSnapshot,
} from './reviewSnapshot';

const createDiff = (
  lines: DiffResponse['files'][number]['chunks'][number]['lines'],
): DiffResponse => ({
  commit: 'base...working',
  baseCommitish: 'base',
  targetCommitish: '.',
  files: [
    {
      path: 'src/app.ts',
      status: 'modified',
      additions: lines.filter((line) => line.type === 'add').length,
      deletions: lines.filter((line) => line.type === 'delete').length,
      chunks: [
        {
          header: '@@ -1,3 +1,4 @@',
          oldStart: 1,
          oldLines: 3,
          newStart: 1,
          newLines: 4,
          lines,
        },
      ],
    },
  ],
});

describe('reviewSnapshot', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('persists and reloads a review snapshot for the same context', () => {
    const diff = createDiff([{ type: 'add', content: 'const a = 1;', newLineNumber: 1 }]);
    const snapshot = createReviewSnapshot('repo:base-working', diff, '2026-08-05T00:00:00.000Z');

    saveReviewSnapshot(snapshot);

    expect(loadReviewSnapshot('repo:base-working')).toEqual(snapshot);
    expect(loadReviewSnapshot('repo:other')).toBeNull();
  });

  it('marks only lines added after the review baseline as incremental', () => {
    const baseline = createDiff([
      { type: 'normal', content: 'const keep = true;', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'add', content: 'const seen = true;', newLineNumber: 2 },
    ]);
    const current = createDiff([
      { type: 'normal', content: 'const keep = true;', oldLineNumber: 1, newLineNumber: 1 },
      { type: 'add', content: 'const seen = true;', newLineNumber: 2 },
      { type: 'add', content: 'const fresh = true;', newLineNumber: 3 },
      { type: 'delete', content: 'const removed = false;', oldLineNumber: 4 },
    ]);
    const snapshot = createReviewSnapshot('repo:base-working', baseline);

    const analysis = analyzeIncrementalDiff(current, snapshot);
    const fileAnalysis = analysis.files.get('src/app.ts');

    expect(analysis.changedFileCount).toBe(1);
    expect(analysis.additions).toBe(1);
    expect(analysis.deletions).toBe(1);
    expect(fileAnalysis?.lineIds).toEqual(new Set(['0:2', '0:3']));

    const fullDiff = buildIncrementalDiffData(current, analysis, false);
    expect(fullDiff.files[0]?.chunks[0]?.lines.map((line) => line.isIncremental ?? false)).toEqual([
      false,
      false,
      true,
      true,
    ]);

    const incrementalOnlyDiff = buildIncrementalDiffData(current, analysis, true);
    expect(incrementalOnlyDiff.files).toHaveLength(1);
    expect(incrementalOnlyDiff.files[0]?.additions).toBe(1);
    expect(incrementalOnlyDiff.files[0]?.deletions).toBe(1);
    expect(
      incrementalOnlyDiff.files[0]?.chunks[0]?.lines.some(
        (line) => line.content === 'const fresh = true;',
      ),
    ).toBe(true);
  });

  it('keeps reverted baseline changes visible at file summary level', () => {
    const baseline = createDiff([{ type: 'add', content: 'temporary();', newLineNumber: 1 }]);
    const current = createDiff([]);
    const snapshot = createReviewSnapshot('repo:base-working', baseline);

    const analysis = analyzeIncrementalDiff(current, snapshot);
    const incrementalOnlyDiff = buildIncrementalDiffData(current, analysis, true);

    expect(analysis.changedFileCount).toBe(1);
    expect(analysis.revertedLines).toBe(1);
    expect(incrementalOnlyDiff.files).toHaveLength(1);
    expect(incrementalOnlyDiff.files[0]?.incremental?.revertedLines).toBe(1);
    expect(incrementalOnlyDiff.files[0]?.chunks).toEqual([]);
  });
});
