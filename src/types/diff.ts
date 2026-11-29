export interface DiffFile {
  path: string;
  oldPath?: string;
  status: 'modified' | 'added' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
  chunks: DiffChunk[];
  isGenerated?: boolean;
  incremental?: IncrementalFileSummary;
}

export interface IncrementalFileSummary {
  hasChanges: boolean;
  additions: number;
  deletions: number;
  revertedLines: number;
  metadataChanged: boolean;
}

export interface DiffChunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface DiffLine {
  type: 'add' | 'delete' | 'normal' | 'hunk' | 'remove' | 'context' | 'header';
  content: string;
  oldLineNumber?: number;
  newLineNumber?: number;
  isIncremental?: boolean;
}

export type DiffViewMode = 'split' | 'unified';
export type DiffSide = 'old' | 'new';
export type DiffLineRange = number | { start: number; end: number };

export interface DiffCommentPosition {
  side: DiffSide;
  line: DiffLineRange;
}

export interface DiffCommentCodeSnapshot {
  content: string;
  language?: string;
}

export type BaseMode = 'direct' | 'merge-base';

export interface DiffSelection {
  baseCommitish: string;
  targetCommitish: string;
  baseMode?: BaseMode;
  commitIds?: string[];
}

export interface DiffResponse {
  commit: string;
  files: DiffFile[];
  ignoreWhitespace?: boolean;
  isEmpty?: boolean;
  openInEditorAvailable?: boolean;
  baseCommitish?: string;
  targetCommitish?: string;
  requestedBaseCommitish?: string;
  requestedTargetCommitish?: string;
  requestedBaseMode?: BaseMode;
  requestedCommitIds?: string[];
  selectionWarnings?: string[];
  clearComments?: boolean;
  repositoryId?: string;
  agentEnabled?: boolean;
  reviewAgentEnabled?: boolean;
  commentImports?: CommentImport[];
  commentImportId?: string;
}

export interface ReviewSnapshotLine {
  type: 'add' | 'delete';
  content: string;
}

export interface ReviewSnapshotFile {
  path: string;
  oldPath?: string;
  status: DiffFile['status'];
  lines: ReviewSnapshotLine[];
}

export interface ReviewSnapshot {
  version: 1;
  contextKey: string;
  createdAt: string;
  files: ReviewSnapshotFile[];
}

export interface GeneratedStatusResponse {
  path: string;
  ref: string;
  isGenerated: boolean;
  source: 'path' | 'content';
}

export type LineNumber = number | [number, number];

export interface Comment {
  id: string;
  file: string;
  line: LineNumber;
  body: string;
  timestamp: string;
  author?: string;
  codeContent?: string; // The actual code content for this line
  side?: DiffSide; // Which side the comment is on
}

export interface LineSelection {
  side: DiffSide;
  lineNumber: number;
}

export interface LegacyDiffComment {
  id: string;
  filePath: string;
  body: string;
  author?: string;
  createdAt: string; // ISO 8601 format
  updatedAt: string; // ISO 8601 format

  position: DiffCommentPosition;

  codeSnapshot?: DiffCommentCodeSnapshot;
}

export interface DiffCommentMessage {
  id: string;
  body: string;
  author?: string;
  createdAt: string;
  updatedAt: string;
}

// New data structures for enhanced comment and viewed state management
export interface DiffCommentThread {
  id: string;
  filePath: string;
  createdAt: string; // ISO 8601 format
  updatedAt: string; // ISO 8601 format

  position: DiffCommentPosition;

  codeSnapshot?: DiffCommentCodeSnapshot;

  messages: DiffCommentMessage[];
}

interface CommentImportBase {
  id?: string;
  filePath: string;
  position: DiffCommentPosition;
  body: string;
  author?: string;
  createdAt?: string;
  updatedAt?: string;
  codeSnapshot?: DiffCommentCodeSnapshot;
}

export interface ThreadCommentImport extends CommentImportBase {
  type: 'thread';
}

export interface ReplyCommentImport extends CommentImportBase {
  type: 'reply';
}

export type CommentImport = ThreadCommentImport | ReplyCommentImport;

export interface ViewedFileRecord {
  filePath: string;
  viewedAt: string; // ISO 8601 format
  diffContentHash: string; // SHA-256 hash
}

export interface ViewedHashIndexEntry {
  filePath: string;
  diffContentHash: string;
  hashVersion: 1;
  viewedAt: string; // ISO 8601 format
}

export interface ViewedHashIndex {
  version: 1;
  lastModifiedAt: string; // ISO 8601 format
  entries: ViewedHashIndexEntry[];
}

export interface LegacyDiffContextStorage {
  version: 1; // Schema version
  baseCommitish: string;
  targetCommitish: string;
  createdAt: string; // ISO 8601 format
  lastModifiedAt: string; // ISO 8601 format

  comments: LegacyDiffComment[];
  viewedFiles: ViewedFileRecord[];
}

export interface DiffContextStorage {
  version: 2; // Schema version
  baseCommitish: string;
  targetCommitish: string;
  baseMode?: BaseMode;
  createdAt: string; // ISO 8601 format
  lastModifiedAt: string; // ISO 8601 format

  threads: DiffCommentThread[];
  viewedFiles: ViewedFileRecord[];
  appliedCommentImportIds: string[];
}

export interface CommentThread {
  id: string;
  file: string;
  line: LineNumber;
  side?: DiffSide;
  createdAt: string;
  updatedAt: string;
  codeContent?: string;
  isOutdated?: boolean;
  messages: DiffCommentMessage[];
}

export type CommentNavigationDirection = 'previous' | 'next';

export interface CommentThreadNavigationState {
  previousId?: string;
  nextId?: string;
  index: number;
  total: number;
}

// Revision selector types
interface RevisionOption {
  value: string;
  label: string;
}

interface BranchInfo {
  name: string;
  current: boolean;
}

export interface CommitInfo {
  hash: string;
  shortHash: string;
  message: string;
  authorName?: string;
  authorEmail?: string;
  parentHashes?: string[];
  isMerge?: boolean;
  inSelectedRange?: boolean;
}

export interface RevisionsResponse {
  specialOptions: RevisionOption[];
  branches: BranchInfo[];
  commits: CommitInfo[];
  currentUserName?: string;
  currentUserEmail?: string;
  currentUserCommitIds?: string[];
  originDefaultBranch?: string;
  resolvedBase?: string;
  resolvedTarget?: string;
  commitsTruncated?: boolean;
  commitLimit?: number;
}

export type RepositoryPlatform = 'android' | 'harmony' | 'ios' | 'other';
export type RepositoryKind = 'base' | 'worktree' | 'repository';

export interface RepositoryInfo {
  id: string;
  name: string;
  repositoryName: string;
  platform: RepositoryPlatform;
  kind: RepositoryKind;
  path: string;
  relativePath: string;
  currentBranch: string;
  defaultBranch?: string;
  remoteUrl?: string;
}

export interface RepositoriesResponse {
  repositories: RepositoryInfo[];
  currentRepositoryId: string;
}

export interface RepositorySwitchResponse {
  repository: RepositoryInfo;
  selection: DiffSelection;
}

// Expanded lines types for showing more context in diffs
export interface ExpandedLinesState {
  [filePath: string]: FileExpandedState;
}

export interface FileExpandedState {
  oldContent?: string[];
  newContent?: string[];
  expandedRanges: ExpandedRange[];
  oldTotalLines?: number;
  newTotalLines?: number;
}

interface ExpandedRange {
  chunkIndex: number;
  direction: 'up' | 'down';
  count: number;
}

export interface ExpandedLine extends DiffLine {
  isExpanded?: boolean;
}
