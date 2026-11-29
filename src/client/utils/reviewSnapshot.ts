import { diffArrays } from 'diff';

import type {
  DiffFile,
  DiffLine,
  DiffResponse,
  IncrementalFileSummary,
  ReviewSnapshot,
  ReviewSnapshotFile,
  ReviewSnapshotLine,
} from '../../types/diff';

const REVIEW_SNAPSHOT_STORAGE_PREFIX = 'difit-review-snapshot-v1';
const INCREMENTAL_CONTEXT_LINES = 2;

interface CurrentChangedLine {
  id: string;
  line: DiffLine & ReviewSnapshotLine;
}

export interface IncrementalFileAnalysis extends IncrementalFileSummary {
  lineIds: Set<string>;
}

export interface IncrementalDiffAnalysis {
  baselineCreatedAt: string;
  files: Map<string, IncrementalFileAnalysis>;
  changedFileCount: number;
  additions: number;
  deletions: number;
  revertedLines: number;
  removedFilePaths: string[];
}

const getStorageKey = (contextKey: string) =>
  `${REVIEW_SNAPSHOT_STORAGE_PREFIX}/${encodeURIComponent(contextKey)}`;

const isChangedLine = (line: DiffLine): line is DiffLine & ReviewSnapshotLine =>
  line.type === 'add' || line.type === 'delete';

const getSnapshotLines = (file: DiffFile): ReviewSnapshotLine[] =>
  file.chunks.flatMap((chunk) =>
    chunk.lines.filter(isChangedLine).map((line) => ({ type: line.type, content: line.content })),
  );

const getCurrentChangedLines = (file: DiffFile): CurrentChangedLine[] =>
  file.chunks.flatMap((chunk, chunkIndex) =>
    chunk.lines.flatMap((line, lineIndex) =>
      isChangedLine(line)
        ? [
            {
              id: `${chunkIndex}:${lineIndex}`,
              line,
            },
          ]
        : [],
    ),
  );

const getLineToken = (line: ReviewSnapshotLine): string => `${line.type}\u0000${line.content}`;

const isReviewSnapshot = (value: unknown, contextKey: string): value is ReviewSnapshot => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ReviewSnapshot>;
  return (
    candidate.version === 1 &&
    candidate.contextKey === contextKey &&
    typeof candidate.createdAt === 'string' &&
    Array.isArray(candidate.files)
  );
};

export function createReviewSnapshot(
  contextKey: string,
  diffData: DiffResponse,
  createdAt = new Date().toISOString(),
): ReviewSnapshot {
  return {
    version: 1,
    contextKey,
    createdAt,
    files: diffData.files.map(
      (file): ReviewSnapshotFile => ({
        path: file.path,
        oldPath: file.oldPath,
        status: file.status,
        lines: getSnapshotLines(file),
      }),
    ),
  };
}

export function loadReviewSnapshot(contextKey: string): ReviewSnapshot | null {
  if (typeof window === 'undefined') return null;

  try {
    const stored = window.localStorage.getItem(getStorageKey(contextKey));
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    return isReviewSnapshot(parsed, contextKey) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveReviewSnapshot(snapshot: ReviewSnapshot): void {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.setItem(getStorageKey(snapshot.contextKey), JSON.stringify(snapshot));
  } catch (error) {
    console.error('Failed to persist review snapshot:', error);
  }
}

function analyzeFile(
  currentFile: DiffFile,
  snapshotFile: ReviewSnapshotFile | undefined,
): IncrementalFileAnalysis {
  const currentLines = getCurrentChangedLines(currentFile);
  const lineIds = new Set<string>();
  let additions = 0;
  let deletions = 0;
  let revertedLines = 0;

  const metadataChanged =
    !snapshotFile ||
    snapshotFile.status !== currentFile.status ||
    snapshotFile.oldPath !== currentFile.oldPath;

  if (!snapshotFile) {
    currentLines.forEach(({ id, line }) => {
      lineIds.add(id);
      if (line.type === 'add') additions += 1;
      if (line.type === 'delete') deletions += 1;
    });
  } else {
    const previousTokens = snapshotFile.lines.map(getLineToken);
    const currentTokens = currentLines.map(({ line }) => getLineToken(line));
    const changes = diffArrays(previousTokens, currentTokens);
    let currentIndex = 0;

    changes.forEach((change) => {
      const changeLength = change.value.length;
      if (change.added) {
        for (let offset = 0; offset < changeLength; offset += 1) {
          const current = currentLines[currentIndex + offset];
          if (!current) continue;
          lineIds.add(current.id);
          if (current.line.type === 'add') additions += 1;
          if (current.line.type === 'delete') deletions += 1;
        }
        currentIndex += changeLength;
        return;
      }

      if (change.removed) {
        revertedLines += changeLength;
        return;
      }

      currentIndex += changeLength;
    });
  }

  return {
    lineIds,
    additions,
    deletions,
    revertedLines,
    metadataChanged,
    hasChanges: lineIds.size > 0 || revertedLines > 0 || metadataChanged,
  };
}

export function analyzeIncrementalDiff(
  diffData: DiffResponse,
  snapshot: ReviewSnapshot,
): IncrementalDiffAnalysis {
  const snapshotFiles = new Map(snapshot.files.map((file) => [file.path, file]));
  const currentPaths = new Set(diffData.files.map((file) => file.path));
  const files = new Map<string, IncrementalFileAnalysis>();
  let additions = 0;
  let deletions = 0;
  let revertedLines = 0;
  let changedCurrentFiles = 0;

  diffData.files.forEach((file) => {
    const analysis = analyzeFile(file, snapshotFiles.get(file.path));
    files.set(file.path, analysis);
    additions += analysis.additions;
    deletions += analysis.deletions;
    revertedLines += analysis.revertedLines;
    if (analysis.hasChanges) changedCurrentFiles += 1;
  });

  const removedFilePaths = snapshot.files
    .filter((file) => !currentPaths.has(file.path))
    .map((file) => file.path);

  return {
    baselineCreatedAt: snapshot.createdAt,
    files,
    changedFileCount: changedCurrentFiles + removedFilePaths.length,
    additions,
    deletions,
    revertedLines,
    removedFilePaths,
  };
}

function annotateFile(
  file: DiffFile,
  analysis: IncrementalFileAnalysis,
  onlyIncremental: boolean,
): DiffFile {
  const chunks = file.chunks.flatMap((chunk, chunkIndex) => {
    const annotatedLines = chunk.lines.map((line, lineIndex) => ({
      ...line,
      isIncremental: analysis.lineIds.has(`${chunkIndex}:${lineIndex}`),
    }));

    if (!onlyIncremental) {
      return [{ ...chunk, lines: annotatedLines }];
    }

    const includedIndices = new Set<number>();
    annotatedLines.forEach((line, lineIndex) => {
      if (!line.isIncremental) return;
      const start = Math.max(0, lineIndex - INCREMENTAL_CONTEXT_LINES);
      const end = Math.min(annotatedLines.length - 1, lineIndex + INCREMENTAL_CONTEXT_LINES);
      for (let index = start; index <= end; index += 1) {
        includedIndices.add(index);
      }
    });

    if (includedIndices.size === 0) return [];
    return [
      {
        ...chunk,
        lines: annotatedLines.filter((_, lineIndex) => includedIndices.has(lineIndex)),
      },
    ];
  });

  return {
    ...file,
    additions: onlyIncremental ? analysis.additions : file.additions,
    deletions: onlyIncremental ? analysis.deletions : file.deletions,
    chunks,
    incremental: {
      hasChanges: analysis.hasChanges,
      additions: analysis.additions,
      deletions: analysis.deletions,
      revertedLines: analysis.revertedLines,
      metadataChanged: analysis.metadataChanged,
    },
  };
}

export function buildIncrementalDiffData(
  diffData: DiffResponse,
  analysis: IncrementalDiffAnalysis,
  onlyIncremental: boolean,
): DiffResponse {
  const files = diffData.files.flatMap((file) => {
    const fileAnalysis = analysis.files.get(file.path);
    if (!fileAnalysis) return onlyIncremental ? [] : [file];
    if (onlyIncremental && !fileAnalysis.hasChanges) return [];
    return [annotateFile(file, fileAnalysis, onlyIncremental)];
  });

  return { ...diffData, files };
}
