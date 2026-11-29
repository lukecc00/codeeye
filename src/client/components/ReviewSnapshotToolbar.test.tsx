import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';

import type { IncrementalDiffAnalysis } from '../utils/reviewSnapshot';

import { ReviewSnapshotToolbar } from './ReviewSnapshotToolbar';

const analysis: IncrementalDiffAnalysis = {
  baselineCreatedAt: '2026-08-05T12:30:00.000Z',
  files: new Map(),
  changedFileCount: 2,
  additions: 4,
  deletions: 1,
  revertedLines: 1,
  removedFilePaths: [],
};

describe('ReviewSnapshotToolbar', () => {
  it('shows incremental summary and triggers actions', () => {
    const onOnlyIncrementalChange = vi.fn();
    const onMarkCurrentAsReviewed = vi.fn();

    render(
      <ReviewSnapshotToolbar
        analysis={analysis}
        onlyIncremental={false}
        onOnlyIncrementalChange={onOnlyIncrementalChange}
        onMarkCurrentAsReviewed={onMarkCurrentAsReviewed}
      />,
    );

    expect(screen.getByText(/2 个文件，\+4 -1/)).toBeInTheDocument();
    expect(screen.getByText(/1 处已回退或消失/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /只看新增改动/ }));
    expect(onOnlyIncrementalChange).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: /标记当前为已看/ }));
    expect(onMarkCurrentAsReviewed).toHaveBeenCalledTimes(1);
  });

  it('does not render before the baseline analysis is ready', () => {
    const { container } = render(
      <ReviewSnapshotToolbar
        analysis={null}
        onlyIncremental={false}
        onOnlyIncrementalChange={vi.fn()}
        onMarkCurrentAsReviewed={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
