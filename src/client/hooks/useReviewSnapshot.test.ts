import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import type { DiffResponse } from '../../types/diff';

import { useReviewSnapshot } from './useReviewSnapshot';

const createDiff = (contents: string[]): DiffResponse => ({
  commit: 'base...working',
  baseCommitish: 'base',
  targetCommitish: '.',
  files: [
    {
      path: 'src/app.ts',
      status: 'modified',
      additions: contents.length,
      deletions: 0,
      chunks: [
        {
          header: '@@ -1,0 +1,2 @@',
          oldStart: 1,
          oldLines: 0,
          newStart: 1,
          newLines: contents.length,
          lines: contents.map((content, index) => ({
            type: 'add' as const,
            content,
            newLineNumber: index + 1,
          })),
        },
      ],
    },
  ],
});

describe('useReviewSnapshot', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('creates an opening baseline, survives diff refreshes, and can mark the current state as seen', async () => {
    const initialDiff = createDiff(['const seen = true;']);
    const currentDiff = createDiff(['const seen = true;', 'const fresh = true;']);
    const { result, rerender } = renderHook(
      ({ diffData }: { diffData: DiffResponse }) =>
        useReviewSnapshot(diffData, 'repo:base-working'),
      { initialProps: { diffData: initialDiff } },
    );

    await waitFor(() => {
      expect(result.current.snapshot).not.toBeNull();
      expect(result.current.analysis?.changedFileCount).toBe(0);
    });

    rerender({ diffData: currentDiff });

    await waitFor(() => {
      expect(result.current.analysis?.additions).toBe(1);
      expect(result.current.displayDiffData?.files[0]?.incremental?.hasChanges).toBe(true);
    });

    act(() => {
      result.current.setOnlyIncremental(true);
    });
    expect(result.current.onlyIncremental).toBe(true);

    act(() => {
      result.current.markCurrentAsReviewed();
    });

    expect(result.current.onlyIncremental).toBe(false);
    expect(result.current.analysis?.changedFileCount).toBe(0);
  });
});
