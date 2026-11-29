import {
  Columns,
  AlignLeft,
  Settings,
  PanelLeftClose,
  PanelLeft,
  Keyboard,
  RefreshCw,
} from 'lucide-react';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';

import {
  type DiffCommentThread,
  type DiffResponse,
  type DiffSelection,
  type DiffViewMode,
  type DiffSide,
  type LineNumber,
  type CommentNavigationDirection,
  type CommentThread,
  type CommentThreadNavigationState,
  type RepositoriesResponse,
  type RepositorySwitchResponse,
  type RevisionsResponse,
} from '../types/diff';
import { DEFAULT_DIFF_VIEW_MODE, normalizeDiffViewMode } from '../utils/diffMode';
import { mergeCommentThreads } from '../utils/commentImports';
import {
  createDiffSelection,
  diffSelectionsEqual,
  getDiffSelectionKey,
  normalizeBaseMode,
} from '../utils/diffSelection';

import { Checkbox } from './components/Checkbox';
import { CommitScopeSelector } from './components/CommitScopeSelector';
import { CommentsDropdown } from './components/CommentsDropdown';
import { CommentsListModal } from './components/CommentsListModal';
import { CrAgentToolbar } from './components/CrAgentToolbar';
import { DiffQuickMenu } from './components/DiffQuickMenu';
import { DiffViewer } from './components/DiffViewer';
import { FileList } from './components/FileList';
import { HelpModal } from './components/HelpModal';
import { Logo } from './components/Logo';
import { ReloadButton } from './components/ReloadButton';
import { RepositorySelector } from './components/RepositorySelector';
import { RevisionDetailModal } from './components/RevisionDetailModal';
import { ReviewSnapshotToolbar } from './components/ReviewSnapshotToolbar';
import { SettingsModal } from './components/SettingsModal';
import { SparkleAnimation } from './components/SparkleAnimation';
import { WordHighlightProvider } from './contexts/WordHighlightContext';
import { useAppearanceSettings } from './hooks/useAppearanceSettings';
import { useDiffComments } from './hooks/useDiffComments';
import { useExpandedLines, type MergedChunk } from './hooks/useExpandedLines';
import { useFileWatch } from './hooks/useFileWatch';
import { useKeyboardNavigation } from './hooks/useKeyboardNavigation';
import { useLazyDiffRendering } from './hooks/useLazyDiffRendering';
import { useReviewSnapshot } from './hooks/useReviewSnapshot';
import { useViewedFiles } from './hooks/useViewedFiles';
import { useViewport } from './hooks/useViewport';
import { hasMultipleCommentAuthors } from './utils/commentAuthors';
import { copyTextToClipboard } from './utils/clipboard';
import { getFileElementId } from './utils/domUtils';
import { findCommentPosition } from './utils/navigation/positionHelpers';
import { resolveEventSourceUrl } from './utils/eventSourceUrl';
import {
  EMPTY_MERGED_CHUNKS_STATE,
  buildMergedChunksState,
  getMergedChunksForVersion,
} from './utils/mergedChunks';
import { buildFileLineIndex, isThreadOutdated } from './utils/outdatedComments';
import { AgentRunProvider } from './agent/AgentRunContext';

const EMPTY_COMMENT_THREADS: CommentThread[] = [];
const EMPTY_MERGED_CHUNKS: MergedChunk[] = [];
const DIFF_VIEW_MODE_STORAGE_KEY = 'difit.diffViewMode';
const SIDEBAR_WIDTH_STORAGE_KEY = 'difit.sidebarWidth';
const SIDEBAR_OPEN_STORAGE_KEY = 'difit.sidebarOpen';
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 600;
const SIDEBAR_DEFAULT_WIDTH = 280;
const API_REQUEST_TIMEOUT_MS = 15_000;
const REPOSITORY_REFRESH_TIMEOUT_MS = 30_000;

const fetchWithTimeout = async (
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = API_REQUEST_TIMEOUT_MS,
): Promise<Response> => {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, {
      ...init,
      signal: controller.signal,
    });
  } catch (fetchError) {
    if ((fetchError as { name?: string } | null)?.name === 'AbortError') {
      throw new Error('请求超时，服务可能繁忙或已断开，请稍后重试');
    }
    throw fetchError;
  } finally {
    window.clearTimeout(timeoutId);
  }
};

const readApiError = async (response: Response, fallback: string): Promise<string> => {
  try {
    const payload = (await response.json()) as { error?: unknown };
    if (typeof payload.error === 'string' && payload.error.trim()) {
      return payload.error;
    }
  } catch {
    // Fall back to the localized client message.
  }
  return fallback;
};

const getStoredDiffViewMode = (): DiffViewMode | null => {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const stored = window.localStorage.getItem(DIFF_VIEW_MODE_STORAGE_KEY);
    if (stored === null) {
      return null;
    }
    switch (stored) {
      case 'split':
      case 'side-by-side':
      case 'unified':
      case 'inline':
        return normalizeDiffViewMode(stored);
      default:
        return null;
    }
  } catch {
    return null;
  }
};

const getInitialDiffViewMode = () => getStoredDiffViewMode() ?? DEFAULT_DIFF_VIEW_MODE;

const getInitialSidebarWidth = () => {
  if (typeof window === 'undefined') {
    return SIDEBAR_DEFAULT_WIDTH;
  }
  const stored = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
  if (!stored) {
    return SIDEBAR_DEFAULT_WIDTH;
  }
  const parsed = Number.parseInt(stored, 10);
  if (!Number.isFinite(parsed)) {
    return SIDEBAR_DEFAULT_WIDTH;
  }
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, parsed));
};

const getInitialFileTreeOpen = () => {
  if (typeof window === 'undefined') {
    return true;
  }
  const stored = window.localStorage.getItem(SIDEBAR_OPEN_STORAGE_KEY);
  if (stored === null) {
    return true;
  }
  if (stored === 'true') {
    return true;
  }
  if (stored === 'false') {
    return false;
  }
  return true;
};

function App() {
  const [diffData, setDiffData] = useState<DiffResponse | null>(null);
  const [diffDataVersion, setDiffDataVersion] = useState(0);
  const [diffMode, setDiffMode] = useState<DiffViewMode>(getInitialDiffViewMode);
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isCopiedAll, setIsCopiedAll] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(getInitialSidebarWidth);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFileTreeOpen, setIsFileTreeOpen] = useState(getInitialFileTreeOpen);
  const [isDragging, setIsDragging] = useState(false);
  const [showSparkles, setShowSparkles] = useState(false);
  const [hasTriggeredSparkles, setHasTriggeredSparkles] = useState(false);
  const [isCommentsListOpen, setIsCommentsListOpen] = useState(false);
  const [isRevisionModalOpen, setIsRevisionModalOpen] = useState(false);
  const [isCommitScopeOpen, setIsCommitScopeOpen] = useState(false);
  const [repositories, setRepositories] = useState<RepositoriesResponse | null>(null);
  const [isRepositorySwitching, setIsRepositorySwitching] = useState(false);
  const [isRepositoryRefreshing, setIsRepositoryRefreshing] = useState(false);
  const [collapsedFiles, setCollapsedFiles] = useState<Set<string>>(new Set());
  const collapsedInitializedRef = useRef(false);
  const diffScrollContainerRef = useRef<HTMLElement | null>(null);

  // Revision selector state
  const [revisionOptions, setRevisionOptions] = useState<RevisionsResponse | null>(null);
  const [selectedRevision, setSelectedRevision] = useState<DiffSelection>(
    createDiffSelection('', ''),
  );
  const [resolvedBaseRevision, setResolvedBaseRevision] = useState<string>('');
  const [resolvedTargetRevision, setResolvedTargetRevision] = useState<string>('');
  const hasUserSelectedRevisionRef = useRef(false);
  const currentRequestedBaseModeRef = useRef(selectedRevision.baseMode);
  currentRequestedBaseModeRef.current = diffData?.requestedBaseMode ?? selectedRevision.baseMode;
  const selectedRevisionRef = useRef(selectedRevision);
  selectedRevisionRef.current = selectedRevision;
  const diffRequestIdRef = useRef(0);
  const activeDiffAbortControllerRef = useRef<AbortController | null>(null);
  const resolvedSelection = useMemo<DiffSelection | null>(() => {
    if (!diffData?.baseCommitish || !diffData?.targetCommitish) {
      return null;
    }

    return createDiffSelection(
      diffData.requestedCommitIds?.length
        ? (diffData.requestedBaseCommitish ?? diffData.baseCommitish)
        : diffData.baseCommitish,
      diffData.requestedCommitIds?.length
        ? (diffData.requestedTargetCommitish ?? diffData.targetCommitish)
        : diffData.targetCommitish,
      diffData.requestedBaseMode,
      diffData.requestedCommitIds,
    );
  }, [diffData]);
  const resolvedSelectionKey = useMemo(() => {
    if (!resolvedSelection) {
      return null;
    }

    return getDiffSelectionKey(resolvedSelection);
  }, [resolvedSelection]);

  const { settings, updateSettings } = useAppearanceSettings();
  const { isMobile, isDesktop } = useViewport();

  // New diff-aware comment system
  const {
    hasLoadedComments,
    threads,
    replaceThreads,
    addThread,
    replyToThread,
    removeThread,
    removeMessage,
    updateMessage,
    clearAllComments,
    generateThreadPrompt,
    generateAllCommentsPrompt,
  } = useDiffComments(
    resolvedSelection?.baseCommitish,
    resolvedSelection?.targetCommitish,
    diffData?.commit, // Using commit as currentCommitHash
    undefined, // branchToHash map - could be populated from server data
    diffData?.repositoryId, // Repository identifier for storage isolation
    resolvedSelection?.baseMode,
  );

  const showMobileCommentsBar = isMobile && threads.length > 0;
  const commentsContextKey = useMemo(() => {
    if (!resolvedSelectionKey) {
      return null;
    }

    return `${diffData?.repositoryId ?? 'default'}:${resolvedSelectionKey}`;
  }, [diffData?.repositoryId, resolvedSelectionKey]);
  const reviewSnapshotContextKey = useMemo(() => {
    if (!resolvedSelectionKey) {
      return null;
    }

    return `${diffData?.repositoryId ?? 'default'}:${resolvedSelectionKey}:whitespace=${ignoreWhitespace ? 'ignore' : 'show'}`;
  }, [diffData?.repositoryId, ignoreWhitespace, resolvedSelectionKey]);
  const commentSessionQueryString = useMemo(() => {
    if (!resolvedSelection) {
      return null;
    }

    const params = new URLSearchParams({
      base: resolvedSelection.baseCommitish,
      target: resolvedSelection.targetCommitish,
    });
    if (resolvedSelection.baseMode === 'merge-base') {
      params.set('baseMode', resolvedSelection.baseMode);
    }
    if (resolvedSelection.commitIds?.length) {
      params.set('commits', resolvedSelection.commitIds.join(','));
    }

    return params.toString();
  }, [resolvedSelection]);
  const getCommentApiUrl = useCallback(
    (path: string) => {
      if (!commentSessionQueryString) {
        return path;
      }
      return `${path}?${commentSessionQueryString}`;
    },
    [commentSessionQueryString],
  );
  const [bootstrappedCommentsKey, setBootstrappedCommentsKey] = useState<string | null>(null);
  const hasBootstrappedComments =
    commentsContextKey !== null && commentsContextKey === bootstrappedCommentsKey;
  const bootstrappingCommentsKeyRef = useRef<string | null>(null);
  const skipNextCommentSyncRef = useRef(false);
  // Last server comment version seen; echoed back as baseVersion so the server can detect concurrent writes.
  const serverCommentVersionRef = useRef<number | null>(null);
  const pendingBootstrapAfterLocalResetRef = useRef(false);

  useEffect(() => {
    if (commentsContextKey !== bootstrappedCommentsKey) {
      skipNextCommentSyncRef.current = false;
    }
  }, [bootstrappedCommentsKey, commentsContextKey]);

  const fetchServerThreads = useCallback(async (): Promise<DiffCommentThread[]> => {
    const response = await fetch(getCommentApiUrl('/api/comments-json'));
    if (!response.ok) {
      throw new Error(`Failed to fetch comments: ${response.status} ${response.statusText}`);
    }

    const payload = (await response.json()) as {
      version?: number;
      threads?: DiffCommentThread[];
    };
    if (typeof payload.version === 'number') {
      serverCommentVersionRef.current = payload.version;
    }
    return Array.isArray(payload.threads) ? payload.threads : [];
  }, [getCommentApiUrl]);

  const syncThreadsToServer = useCallback(
    async (nextThreads: DiffCommentThread[]) => {
      const response = await fetch(getCommentApiUrl('/api/comments'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threads: nextThreads,
          baseVersion: serverCommentVersionRef.current ?? undefined,
        }),
      });
      if (!response.ok) {
        throw new Error(`Failed to sync comments: ${response.status} ${response.statusText}`);
      }

      const result = (await response.json()) as {
        version?: number;
        merged?: boolean;
        threads?: DiffCommentThread[];
      };
      if (typeof result.version === 'number') {
        serverCommentVersionRef.current = result.version;
      }
      // Server merged in a concurrent change; adopt it so we don't push a stale set back.
      if (result.merged && Array.isArray(result.threads)) {
        skipNextCommentSyncRef.current = true;
        replaceThreads(result.threads);
      }
    },
    [getCommentApiUrl, replaceThreads],
  );

  // Viewed files management
  const {
    viewedFiles,
    changedSinceViewedFiles,
    hasLoadedInitialViewedFiles,
    toggleFileViewed,
    setFilesViewed,
    clearViewedFiles,
  } = useViewedFiles(
    resolvedSelection?.baseCommitish,
    resolvedSelection?.targetCommitish,
    diffData?.commit,
    undefined,
    diffData?.files,
    diffData?.repositoryId, // Repository identifier for storage isolation
    settings.autoViewedPatterns,
    resolvedSelection?.baseMode,
  );

  const {
    analysis: reviewSnapshotAnalysis,
    displayDiffData,
    onlyIncremental,
    setOnlyIncremental,
    markCurrentAsReviewed,
  } = useReviewSnapshot(diffData, reviewSnapshotContextKey);
  const visibleDiffData = displayDiffData ?? diffData;

  // Reset initialization flag when diff context changes
  useEffect(() => {
    collapsedInitializedRef.current = false;
  }, [diffData?.repositoryId, resolvedSelectionKey, diffData?.commit]);

  // Initialize collapsed files from viewed files (only once per diff)
  useEffect(() => {
    if (!collapsedInitializedRef.current && hasLoadedInitialViewedFiles) {
      setCollapsedFiles(new Set(viewedFiles));
      collapsedInitializedRef.current = true;
    }
  }, [viewedFiles, hasLoadedInitialViewedFiles]);
  const {
    renderedFilePaths,
    ensureFileRendered,
    ensureFilesRenderedUpTo,
    registerLazyFileContainer,
    scrollFileIntoDiffContainer,
    isFileScrolledPastContainerTop,
  } = useLazyDiffRendering({
    diffData: visibleDiffData,
    diffScrollContainerRef,
    setDiffData,
  });

  const toggleFileReviewed = useCallback(
    async (filePath: string) => {
      if (!diffData) return;

      const file = diffData.files.find((f) => f.path === filePath);
      if (!file) return;

      const wasViewed = viewedFiles.has(filePath);
      // Measure before the collapse re-renders: only re-anchor the header when
      // the user is scrolled past it (deep inside a long file), so the viewport
      // doesn't land in unrelated content after collapsing (#164). If the header
      // is already visible, stay stationary and let files below fill up (#402).
      const shouldScrollToHeader = !wasViewed && isFileScrolledPastContainerTop(filePath);
      await toggleFileViewed(filePath, file);

      // Update collapsed state based on viewed state
      setCollapsedFiles((prev) => {
        const newSet = new Set(prev);
        if (!wasViewed) {
          // Marking as viewed -> collapse the file
          newSet.add(filePath);
        } else {
          // Marking as not viewed -> expand the file
          newSet.delete(filePath);
        }
        return newSet;
      });

      if (shouldScrollToHeader) {
        setTimeout(() => {
          scrollFileIntoDiffContainer(filePath);
        }, 100);
      }
    },
    [
      diffData,
      isFileScrolledPastContainerTop,
      scrollFileIntoDiffContainer,
      toggleFileViewed,
      viewedFiles,
    ],
  );

  const toggleFolderReviewed = useCallback(
    async (folderPath: string, reviewed: boolean) => {
      if (!diffData) return;

      const folderFiles = diffData.files.filter((file) => file.path.startsWith(`${folderPath}/`));
      if (folderFiles.length === 0) return;

      await setFilesViewed(folderFiles, reviewed);

      // Keep the collapse state of every file in the folder in sync with its viewed state
      setCollapsedFiles((prev) => {
        const newSet = new Set(prev);
        folderFiles.forEach((file) => {
          if (reviewed) {
            newSet.add(file.path);
          } else {
            newSet.delete(file.path);
          }
        });
        return newSet;
      });
    },
    [diffData, setFilesViewed],
  );

  const toggleFileCollapsed = useCallback((filePath: string) => {
    setCollapsedFiles((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(filePath)) {
        newSet.delete(filePath);
      } else {
        newSet.add(filePath);
      }
      return newSet;
    });
  }, []);

  const toggleAllFilesCollapsed = useCallback(
    (shouldCollapse: boolean) => {
      if (!diffData) return;

      if (shouldCollapse) {
        // Collapse all files
        setCollapsedFiles(new Set(diffData.files.map((f) => f.path)));
      } else {
        // Expand all files
        setCollapsedFiles(new Set());
      }
    },
    [diffData],
  );

  const handleMobileFileSelected = useCallback(() => {
    setIsFileTreeOpen(false);
  }, []);

  const handleDiffModeChange = useCallback((mode: DiffViewMode) => {
    setDiffMode(mode);
    try {
      window.localStorage.setItem(DIFF_VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore localStorage errors (e.g. disabled storage).
    }
  }, []);

  // Lift expand state to App level so navigation and rendering share the same merged chunks
  const {
    isLoading: isExpandLoading,
    expandLines,
    expandAllBetweenChunks,
    prefetchFileContent,
    getMergedChunks,
    lastUpdatedAt,
  } = useExpandedLines({
    baseCommitish: diffData?.baseCommitish,
    targetCommitish: diffData?.targetCommitish,
    diffIdentity: diffDataVersion,
  });

  const getMergedChunksRef = useRef(getMergedChunks);
  useEffect(() => {
    getMergedChunksRef.current = getMergedChunks;
  }, [getMergedChunks]);

  const [mergedChunksState, setMergedChunksState] = useState(EMPTY_MERGED_CHUNKS_STATE);
  const filesByPath = useMemo(() => {
    const map = new Map<string, DiffResponse['files'][number]>();
    visibleDiffData?.files.forEach((file) => {
      map.set(file.path, file);
    });
    return map;
  }, [visibleDiffData]);

  // Recompute merged chunks for the current fetched diff only.
  useEffect(() => {
    if (!visibleDiffData) {
      setMergedChunksState(EMPTY_MERGED_CHUNKS_STATE);
      return;
    }

    setMergedChunksState(
      buildMergedChunksState(diffDataVersion, renderedFilePaths, filesByPath, (file) =>
        getMergedChunksRef.current(file),
      ),
    );
  }, [visibleDiffData, diffDataVersion, filesByPath, renderedFilePaths, lastUpdatedAt]);

  // Create files with merged chunks for keyboard navigation
  const navigableFiles = useMemo(() => {
    if (!visibleDiffData) return [];
    return visibleDiffData.files.map((file) => ({
      ...file,
      chunks:
        getMergedChunksForVersion(mergedChunksState, diffDataVersion, file.path) || file.chunks,
    }));
  }, [diffDataVersion, mergedChunksState, visibleDiffData]);

  const fileLineIndexByPath = useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildFileLineIndex>>();
    navigableFiles.forEach((file) => {
      map.set(file.path, buildFileLineIndex(file));
    });
    return map;
  }, [navigableFiles]);

  const normalizedThreads = useMemo<CommentThread[]>(
    () =>
      threads.map((thread) => ({
        id: thread.id,
        file: thread.filePath,
        line:
          typeof thread.position.line === 'number'
            ? thread.position.line
            : ([thread.position.line.start, thread.position.line.end] as [number, number]),
        side: thread.position.side,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        codeContent: thread.codeSnapshot?.content,
        isOutdated: isThreadOutdated(thread, fileLineIndexByPath.get(thread.filePath)),
        messages: thread.messages,
      })),
    [threads, fileLineIndexByPath],
  );
  const showAuthorBadges = useMemo(
    () => hasMultipleCommentAuthors(normalizedThreads.flatMap((thread) => thread.messages)),
    [normalizedThreads],
  );
  const threadsByFile = useMemo(() => {
    const map = new Map<string, CommentThread[]>();
    normalizedThreads.forEach((thread) => {
      const entry = map.get(thread.file);
      if (entry) {
        entry.push(thread);
      } else {
        map.set(thread.file, [thread]);
      }
    });
    return map;
  }, [normalizedThreads]);

  const sortedCommentThreads = useMemo(() => {
    const fileOrder = new Map<string, number>();
    visibleDiffData?.files.forEach((file, index) => fileOrder.set(file.path, index));
    return [...normalizedThreads].sort((left, right) => {
      const leftFileOrder = fileOrder.get(left.file) ?? Number.MAX_SAFE_INTEGER;
      const rightFileOrder = fileOrder.get(right.file) ?? Number.MAX_SAFE_INTEGER;
      if (leftFileOrder !== rightFileOrder) return leftFileOrder - rightFileOrder;

      const fileCompare = left.file.localeCompare(right.file);
      if (fileCompare !== 0) return fileCompare;

      const leftLine = Array.isArray(left.line) ? left.line[0] : left.line;
      const rightLine = Array.isArray(right.line) ? right.line[0] : right.line;
      if (leftLine !== rightLine) return leftLine - rightLine;

      return left.createdAt.localeCompare(right.createdAt);
    });
  }, [normalizedThreads, visibleDiffData?.files]);

  const commentNavigationById = useMemo(() => {
    const map = new Map<string, CommentThreadNavigationState>();
    sortedCommentThreads.forEach((thread, index) => {
      const previousId = sortedCommentThreads[index - 1]?.id;
      const nextId = sortedCommentThreads[index + 1]?.id;
      map.set(thread.id, {
        ...(previousId ? { previousId } : {}),
        ...(nextId ? { nextId } : {}),
        index,
        total: sortedCommentThreads.length,
      });
    });
    return map;
  }, [sortedCommentThreads]);

  // State to trigger comment creation from keyboard
  const [commentTrigger, setCommentTrigger] = useState<{
    fileIndex: number;
    chunkIndex: number;
    lineIndex: number;
  } | null>(null);
  const fetchDiffDataRef = useRef<((selection?: DiffSelection) => Promise<boolean>) | null>(null);
  const fetchRevisionOptionsRef = useRef<(() => Promise<RevisionsResponse | null>) | null>(null);
  const fetchRepositoriesRef = useRef<
    ((refresh?: boolean) => Promise<RepositoriesResponse>) | null
  >(null);
  const handleWatchReload = useCallback(async () => {
    const tasks: Promise<unknown>[] = [];
    const diffReload = fetchDiffDataRef.current?.();
    if (diffReload) tasks.push(diffReload);
    const revisionsReload = fetchRevisionOptionsRef.current?.();
    if (revisionsReload) tasks.push(revisionsReload);
    const repositoriesReload = fetchRepositoriesRef.current?.(true);
    if (repositoriesReload) tasks.push(repositoriesReload);

    const results = await Promise.allSettled(tasks);
    for (const result of results) {
      if (result.status === 'rejected') {
        console.error('Failed to refresh CodeEye state after file watch event:', result.reason);
      }
    }
  }, []);
  const handleCommentsChanged = useCallback(async () => {
    try {
      const serverThreads = await fetchServerThreads();
      skipNextCommentSyncRef.current = true;
      replaceThreads(serverThreads);
      if (commentsContextKey) {
        setBootstrappedCommentsKey(commentsContextKey);
      }
    } catch (commentsError) {
      console.error('Failed to refresh comments from server:', commentsError);
    }
  }, [commentsContextKey, fetchServerThreads, replaceThreads]);

  // File watch for reload functionality - initialize with callback
  const {
    shouldReload,
    reload,
    reconnect: reconnectWatch,
    error: watchError,
    watchState,
  } = useFileWatch(handleWatchReload, handleCommentsChanged);

  // Track which file the mouse is over so `v` works without a cursor
  const hoveredFileIndexRef = useRef<number | null>(null);
  const getHoveredFileIndex = useCallback(() => hoveredFileIndexRef.current, []);

  const { cursor, isHelpOpen, setIsHelpOpen, setCursorPosition, rememberFilePosition } =
    useKeyboardNavigation({
      files: navigableFiles,
      comments: normalizedThreads,
      viewMode: diffMode,
      reviewedFiles: viewedFiles,
      onToggleReviewed: toggleFileReviewed,
      getHoveredFileIndex,
      onCreateComment: () => {
        if (cursor) {
          setCommentTrigger({
            fileIndex: cursor.fileIndex,
            chunkIndex: cursor.chunkIndex,
            lineIndex: cursor.lineIndex,
          });
        }
      },
      onCopyAllComments: () => {
        if (threads.length > 0) {
          void handleCopyAllComments();
        }
      },
      onDeleteAllComments: () => {
        if (threads.length > 0 && confirm('确定删除所有评论吗？')) {
          clearAllComments();
        }
      },
      onShowCommentsList: () => {
        setIsCommentsListOpen(true);
      },
      onRefresh: () => {
        reload();
      },
    });

  // Viewed button in the diff header: silently remember the toggled file as
  // the navigation position, so keyboard navigation resumes from it without
  // showing any keyboard UI for a mouse interaction
  const handleViewedButtonToggle = useCallback(
    (filePath: string) => {
      void toggleFileReviewed(filePath);
      if (visibleDiffData) {
        const fileIndex = visibleDiffData.files.findIndex((f) => f.path === filePath);
        if (fileIndex !== -1) {
          rememberFilePosition(fileIndex);
        }
      }
    },
    [rememberFilePosition, toggleFileReviewed, visibleDiffData],
  );

  useEffect(() => {
    if (!visibleDiffData || !cursor) return;

    const filePath = visibleDiffData.files[cursor.fileIndex]?.path;
    if (!filePath || renderedFilePaths.has(filePath)) return;

    ensureFilesRenderedUpTo(filePath);
    requestAnimationFrame(() => {
      setCursorPosition(cursor);
    });
  }, [cursor, ensureFilesRenderedUpTo, renderedFilePaths, setCursorPosition, visibleDiffData]);

  const handleLineClick = useCallback(
    (fileIndex: number, chunkIndex: number, lineIndex: number, side: 'left' | 'right') => {
      setCursorPosition({
        fileIndex,
        chunkIndex,
        lineIndex,
        side,
      });
    },
    [setCursorPosition],
  );

  const handleCommentTriggerHandled = useCallback(() => {
    setCommentTrigger(null);
  }, [setCommentTrigger]);

  const handleGenerateThreadPrompt = useCallback(
    (thread: CommentThread) => generateThreadPrompt(thread.id),
    [generateThreadPrompt],
  );

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    const startX = e.clientX;
    const startWidth = sidebarWidth;

    const handleMouseMove = (e: MouseEvent) => {
      const newWidth = Math.max(
        SIDEBAR_MIN_WIDTH,
        Math.min(SIDEBAR_MAX_WIDTH, startWidth + (e.clientX - startX)),
      );
      setSidebarWidth(newWidth);
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  const fetchDiffData = useCallback(
    async (selection?: DiffSelection) => {
      const requestId = diffRequestIdRef.current + 1;
      diffRequestIdRef.current = requestId;
      activeDiffAbortControllerRef.current?.abort();
      const controller = new AbortController();
      activeDiffAbortControllerRef.current = controller;
      try {
        const requestedSelection =
          selection ??
          (hasUserSelectedRevisionRef.current ? selectedRevisionRef.current : undefined);
        const params = new URLSearchParams({
          ignoreWhitespace: String(ignoreWhitespace),
        });
        if (requestedSelection?.baseCommitish) params.set('base', requestedSelection.baseCommitish);
        if (requestedSelection?.targetCommitish)
          params.set('target', requestedSelection.targetCommitish);
        if (requestedSelection?.baseMode === 'merge-base')
          params.set('baseMode', requestedSelection.baseMode);
        if (requestedSelection?.commitIds?.length)
          params.set('commits', requestedSelection.commitIds.join(','));

        const response = await fetch(`/api/diff?${params}`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(await readApiError(response, '获取差异数据失败'));
        }
        const data = (await response.json()) as DiffResponse;
        if (diffRequestIdRef.current !== requestId) {
          return false;
        }
        setDiffData(data);
        setError(null);
        setDiffDataVersion((prev) => prev + 1);

        // Update resolved revision state from server response
        setResolvedBaseRevision(
          data.baseCommitish && data.requestedBaseMode !== 'merge-base' ? data.baseCommitish : '',
        );
        if (data.targetCommitish) setResolvedTargetRevision(data.targetCommitish);

        if (!hasUserSelectedRevisionRef.current) {
          const requestedBase = data.requestedBaseCommitish ?? data.baseCommitish;
          const requestedTarget = data.requestedTargetCommitish ?? data.targetCommitish;
          if (requestedBase && requestedTarget) {
            setSelectedRevision(
              createDiffSelection(
                requestedBase,
                requestedTarget,
                data.requestedBaseMode,
                data.requestedCommitIds,
              ),
            );
          }
        }

        // Lock files are now automatically marked as viewed by useViewedFiles hook
        return true;
      } catch (err) {
        if ((err as { name?: string } | null)?.name === 'AbortError') {
          return false;
        }
        if (diffRequestIdRef.current !== requestId) {
          return false;
        }
        setError(err instanceof Error ? err.message : '未知错误');
        return false;
      } finally {
        if (activeDiffAbortControllerRef.current === controller) {
          activeDiffAbortControllerRef.current = null;
        }
        if (diffRequestIdRef.current === requestId) {
          setLoading(false);
        }
      }
    },
    [ignoreWhitespace],
  );
  fetchDiffDataRef.current = fetchDiffData;

  useEffect(() => {
    void fetchDiffData();
  }, [fetchDiffData]);

  useEffect(() => {
    return () => {
      activeDiffAbortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (isMobile && diffMode !== 'unified') {
      setDiffMode('unified');
    }
  }, [diffMode, isMobile]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth));
    } catch {
      // Ignore localStorage errors (e.g. disabled storage).
    }
  }, [sidebarWidth]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_OPEN_STORAGE_KEY, String(isFileTreeOpen));
    } catch {
      // Ignore localStorage errors (e.g. disabled storage).
    }
  }, [isFileTreeOpen]);

  const fetchRevisionOptions = useCallback(async () => {
    try {
      const response = await fetchWithTimeout('/api/revisions');
      if (!response.ok) {
        setRevisionOptions(null);
        return null;
      }
      const data = (await response.json()) as RevisionsResponse;
      setRevisionOptions(data);
      if (
        data.resolvedBase &&
        normalizeBaseMode(currentRequestedBaseModeRef.current) !== 'merge-base'
      ) {
        setResolvedBaseRevision((prev) => prev || data.resolvedBase || '');
      }
      if (data.resolvedTarget) {
        setResolvedTargetRevision((prev) => prev || data.resolvedTarget || '');
      }
      return data;
    } catch {
      setRevisionOptions(null);
      return null;
    }
  }, []);
  fetchRevisionOptionsRef.current = fetchRevisionOptions;

  const fetchRepositories = useCallback(async (refresh = false) => {
    const response = await fetchWithTimeout(
      refresh ? '/api/repositories/refresh' : '/api/repositories',
      {
        method: refresh ? 'POST' : 'GET',
      },
      refresh ? REPOSITORY_REFRESH_TIMEOUT_MS : API_REQUEST_TIMEOUT_MS,
    );
    if (!response.ok) {
      throw new Error(await readApiError(response, '获取仓库和工作区列表失败'));
    }
    const data = (await response.json()) as RepositoriesResponse;
    if (data.repositories.length > 0) {
      setRepositories(data);
    }
    return data;
  }, []);
  fetchRepositoriesRef.current = fetchRepositories;

  useEffect(() => {
    if (!watchState.lastChangeTime || watchState.lastChangeType !== 'commit') {
      return;
    }

    void fetchRevisionOptions();
    fetchRepositories(true).catch((refreshError) => {
      console.error('Failed to refresh repository metadata after Git change:', refreshError);
    });
  }, [
    fetchRepositories,
    fetchRevisionOptions,
    watchState.lastChangeTime,
    watchState.lastChangeType,
  ]);

  const previousWatchConnectionStatusRef = useRef(watchState.connectionStatus);
  useEffect(() => {
    const previousStatus = previousWatchConnectionStatusRef.current;
    previousWatchConnectionStatusRef.current = watchState.connectionStatus;
    if (previousStatus === 'connected' || watchState.connectionStatus !== 'connected') {
      return;
    }

    void fetchRevisionOptions();
    fetchRepositories(true).catch((refreshError) => {
      console.error('Failed to refresh repository metadata after watch reconnect:', refreshError);
    });
  }, [fetchRepositories, fetchRevisionOptions, watchState.connectionStatus]);

  useEffect(() => {
    void fetchRevisionOptions();
    fetchRepositories().catch(() => setRepositories(null));
  }, [fetchRepositories, fetchRevisionOptions]);

  const handleRepositoryRefresh = useCallback(async () => {
    if (isRepositoryRefreshing) return;

    setIsRepositoryRefreshing(true);
    setError(null);
    try {
      await fetchRepositories(true);
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : '刷新仓库和工作区列表失败');
    } finally {
      setIsRepositoryRefreshing(false);
    }
  }, [fetchRepositories, isRepositoryRefreshing]);

  // Handle revision change
  const handleRevisionChange = useCallback(
    async (nextSelection: DiffSelection) => {
      // Skip if no actual change
      if (diffSelectionsEqual(nextSelection, selectedRevision)) return;

      const previousSelection = selectedRevision;
      hasUserSelectedRevisionRef.current = true;
      selectedRevisionRef.current = nextSelection;
      setSelectedRevision(nextSelection);
      setLoading(true);
      setError(null);
      const succeeded = await fetchDiffData(nextSelection);
      if (!succeeded) {
        selectedRevisionRef.current = previousSelection;
        setSelectedRevision(previousSelection);
      }
    },
    [fetchDiffData, selectedRevision],
  );

  const handleRepositoryChange = useCallback(
    async (repositoryId: string) => {
      if (isRepositorySwitching || repositoryId === repositories?.currentRepositoryId) return;

      setIsRepositorySwitching(true);
      setLoading(true);
      setError(null);
      try {
        const response = await fetchWithTimeout('/api/repository', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: repositoryId }),
        });
        if (!response.ok) {
          throw new Error(await readApiError(response, '切换仓库失败'));
        }

        const result = (await response.json()) as RepositorySwitchResponse;
        setRepositories((previous) =>
          previous ? { ...previous, currentRepositoryId: result.repository.id } : previous,
        );
        hasUserSelectedRevisionRef.current = false;
        selectedRevisionRef.current = result.selection;
        setSelectedRevision(result.selection);
        setResolvedBaseRevision('');
        setResolvedTargetRevision('');
        setRevisionOptions(null);
        setDiffData(null);

        const succeeded = await fetchDiffData();
        if (succeeded) {
          await fetchRevisionOptions();
        }
      } catch (switchError) {
        setError(switchError instanceof Error ? switchError.message : '切换仓库失败');
      } finally {
        setLoading(false);
        setIsRepositorySwitching(false);
      }
    },
    [fetchDiffData, fetchRevisionOptions, isRepositorySwitching, repositories],
  );

  // Clear comments and viewed files on initial load if requested via CLI flag
  const hasCleanedRef = useRef(false);
  useEffect(() => {
    if (diffData?.clearComments && !hasCleanedRef.current) {
      hasCleanedRef.current = true;
      pendingBootstrapAfterLocalResetRef.current = true;
      clearAllComments({ resetAppliedCommentImportIds: true });
      clearViewedFiles();
      console.log(
        '✅ All existing comments and viewed files cleared as requested via --clean flag',
      );
    }
  }, [diffData?.clearComments, clearAllComments, clearViewedFiles]);

  useEffect(() => {
    if (!commentsContextKey || !hasLoadedComments) {
      return;
    }

    if (bootstrappedCommentsKey === commentsContextKey) {
      return;
    }

    if (bootstrappingCommentsKeyRef.current === commentsContextKey) {
      return;
    }

    const shouldReplaceFromServer = pendingBootstrapAfterLocalResetRef.current;
    pendingBootstrapAfterLocalResetRef.current = false;

    bootstrappingCommentsKeyRef.current = commentsContextKey;
    let cancelled = false;

    const bootstrapComments = async () => {
      try {
        const serverThreads = await fetchServerThreads();
        const nextThreads = shouldReplaceFromServer
          ? serverThreads
          : mergeCommentThreads(serverThreads, threads).threads;
        if (cancelled) {
          return;
        }

        skipNextCommentSyncRef.current = true;
        replaceThreads(nextThreads);

        if (
          !shouldReplaceFromServer &&
          JSON.stringify(serverThreads) !== JSON.stringify(nextThreads)
        ) {
          await syncThreadsToServer(nextThreads);
        }
      } catch (commentsError) {
        if (!cancelled) {
          console.error('Failed to bootstrap comments from server:', commentsError);
        }
      } finally {
        if (!cancelled) {
          setBootstrappedCommentsKey(commentsContextKey);
        }
        if (bootstrappingCommentsKeyRef.current === commentsContextKey) {
          bootstrappingCommentsKeyRef.current = null;
        }
      }
    };

    void bootstrapComments();

    return () => {
      cancelled = true;
      if (bootstrappingCommentsKeyRef.current === commentsContextKey) {
        bootstrappingCommentsKeyRef.current = null;
      }
    };
  }, [
    bootstrappedCommentsKey,
    commentsContextKey,
    fetchServerThreads,
    hasLoadedComments,
    replaceThreads,
    syncThreadsToServer,
    threads,
  ]);

  // Trigger sparkle animation when all files are viewed
  useEffect(() => {
    if (diffData) {
      // Reset the trigger flag when not all files are viewed
      if (viewedFiles.size < diffData.files.length) {
        setHasTriggeredSparkles(false);
      }
      // Show sparkles when all files are viewed and not already triggered
      else if (viewedFiles.size === diffData.files.length && !hasTriggeredSparkles) {
        setShowSparkles(true);
        setHasTriggeredSparkles(true);
        // Hide sparkles after animation completes
        setTimeout(() => {
          setShowSparkles(false);
        }, 1000);
      }
    }
  }, [viewedFiles.size, diffData, hasTriggeredSparkles]);

  // Send comments to server whenever they change and before page unload
  useEffect(() => {
    if (!hasBootstrappedComments) {
      return;
    }

    const data = JSON.stringify({
      threads,
      baseVersion: serverCommentVersionRef.current ?? undefined,
    });
    const commentsApiUrl = getCommentApiUrl('/api/comments');

    // Also handle page unload
    const sendCommentsBeforeUnload = () => {
      // Use sendBeacon for reliable delivery during page unload, including empty states.
      navigator.sendBeacon(commentsApiUrl, data);
    };

    window.addEventListener('beforeunload', sendCommentsBeforeUnload);

    if (skipNextCommentSyncRef.current) {
      skipNextCommentSyncRef.current = false;
      return () => {
        window.removeEventListener('beforeunload', sendCommentsBeforeUnload);
      };
    }

    syncThreadsToServer(threads).catch((syncError) => {
      console.error('Failed to sync comments:', syncError);
    });

    return () => {
      window.removeEventListener('beforeunload', sendCommentsBeforeUnload);
    };
  }, [getCommentApiUrl, hasBootstrappedComments, syncThreadsToServer, threads]);

  // Establish SSE connection for tab close detection
  useEffect(() => {
    const eventSource = new EventSource(resolveEventSourceUrl('/api/heartbeat'));

    eventSource.onopen = () => {
      console.log('Connected to server heartbeat');
    };

    eventSource.onerror = () => {
      console.log('Server connection lost');
      eventSource.close();
    };

    // Cleanup on unmount
    return () => {
      eventSource.close();
    };
  }, []);

  const handleAddComment = useCallback(
    (
      file: string,
      line: LineNumber,
      body: string,
      codeContent?: string,
      side?: DiffSide,
    ): Promise<void> => {
      addThread({
        filePath: file,
        body,
        side: side || 'new',
        line: typeof line === 'number' ? line : { start: line[0], end: line[1] },
        codeSnapshot:
          codeContent !== undefined
            ? {
                content: codeContent,
                language: undefined,
              }
            : undefined,
      });
      return Promise.resolve();
    },
    [addThread],
  );

  const handleCopyAllComments = async () => {
    try {
      const prompt = generateAllCommentsPrompt();
      await copyTextToClipboard(prompt);
      setIsCopiedAll(true);
      setTimeout(() => setIsCopiedAll(false), 2000);
    } catch (error) {
      console.error('Failed to copy all comments prompt:', error);
    }
  };

  const handleReplyToThread = useCallback(
    async (threadId: string, body: string): Promise<void> => {
      const previousThreads = threads;
      skipNextCommentSyncRef.current = true;
      const nextThreads = replyToThread({ threadId, body });
      try {
        await syncThreadsToServer(nextThreads);
      } catch (error) {
        skipNextCommentSyncRef.current = true;
        replaceThreads(previousThreads);
        throw error;
      }
    },
    [replaceThreads, replyToThread, syncThreadsToServer, threads],
  );

  const handleNavigateToComment = useCallback(
    (thread: CommentThread) => {
      if (!diffData) return;

      const navigate = () => {
        const position = findCommentPosition(thread, diffData.files);
        if (position) {
          setCursorPosition(position);
        }
      };

      if (onlyIncremental && !visibleDiffData?.files.some((file) => file.path === thread.file)) {
        setOnlyIncremental(false);
        window.setTimeout(navigate, 80);
        return;
      }

      navigate();
    },
    [diffData, onlyIncremental, setCursorPosition, setOnlyIncremental, visibleDiffData?.files],
  );

  const handleNavigateAdjacentComment = useCallback(
    (threadId: string, direction: CommentNavigationDirection) => {
      const state = commentNavigationById.get(threadId);
      const targetId = direction === 'previous' ? state?.previousId : state?.nextId;
      if (!targetId) return;
      const target = sortedCommentThreads.find((thread) => thread.id === targetId);
      if (!target) return;
      handleNavigateToComment(target);
      window.setTimeout(() => {
        document
          .getElementById(`comment-thread-${target.id}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 80);
    },
    [commentNavigationById, handleNavigateToComment, sortedCommentThreads],
  );

  const handleNavigateToFile = useCallback(
    (filePath: string) => {
      if (onlyIncremental && !visibleDiffData?.files.some((file) => file.path === filePath)) {
        setOnlyIncremental(false);
        window.setTimeout(() => {
          document
            .getElementById(getFileElementId(filePath))
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
        return;
      }

      const element = document.getElementById(getFileElementId(filePath));
      element?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [onlyIncremental, setOnlyIncremental, visibleDiffData?.files],
  );

  const handleOpenInEditor = useCallback(
    async (filePath: string, lineNumber: number) => {
      try {
        const response = await fetch('/api/open-in-editor', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filePath,
            line: lineNumber,
            editor: settings.editor,
          }),
        });

        if (!response.ok) {
          const payload: unknown = await response.json().catch(() => null);
          let message = response.statusText;
          if (
            payload &&
            typeof payload === 'object' &&
            'error' in payload &&
            typeof (payload as { error?: unknown }).error === 'string'
          ) {
            message = (payload as { error: string }).error;
          }
          console.error('Failed to open file in editor:', message);
        }
      } catch (error) {
        console.error('Failed to open file in editor:', error);
      }
    },
    [settings.editor],
  );

  const handleGlobalClick = (e: React.MouseEvent) => {
    // Clear cursor position
    setCursorPosition(null);

    // Check if clicking on a comment button
    const target = e.target as HTMLElement;
    const isCommentButton = target.closest('[data-comment-button="true"]');
    const isOpenInEditorButton = target.closest('[data-open-in-editor-button="true"]');
    const isShiftRangeClick = e.shiftKey && target.closest('[data-diff-line-row="true"]');

    // Close empty comment forms (unless clicking on a comment button)
    if (!isCommentButton && !isOpenInEditorButton && !isShiftRangeClick) {
      closeEmptyCommentForms(e);
    }
  };

  const closeEmptyCommentForms = (e: React.MouseEvent) => {
    const emptyForms = document.querySelectorAll('form[data-empty="true"]');
    emptyForms.forEach((form) => {
      // Don't close if clicking inside the form itself
      if (!form.contains(e.target as Node)) {
        const cancelButton = form.querySelector<HTMLButtonElement>('[data-comment-cancel="true"]');
        cancelButton?.click();
      }
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen bg-github-bg-primary">
        <div className="text-github-text-secondary text-base">正在加载差异...</div>
      </div>
    );
  }

  if (error && !diffData) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-github-bg-primary text-center gap-2">
        <h2 className="text-github-danger text-2xl mb-2">发生错误</h2>
        <p className="max-w-3xl px-6 text-github-text-secondary text-base">{error}</p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setError(null);
            void fetchDiffData();
          }}
          className="mt-3 rounded bg-github-accent px-4 py-2 text-sm font-medium text-white hover:bg-github-accent/90"
        >
          重新加载
        </button>
      </div>
    );
  }

  if (!diffData || !visibleDiffData) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-github-bg-primary text-center gap-2">
        <h2 className="text-github-danger text-2xl mb-2">暂无数据</h2>
        <p className="text-github-text-secondary text-base">没有可用的差异数据</p>
      </div>
    );
  }

  const canOpenInEditor =
    diffData.openInEditorAvailable !== false &&
    settings.editor.id !== 'none' &&
    settings.editor.command.trim() !== '' &&
    settings.editor.argsTemplate.trim() !== '';

  return (
    <AgentRunProvider
      enabled={diffData.agentEnabled === true}
      repositoryId={diffData.repositoryId}
      selection={resolvedSelection}
    >
      <WordHighlightProvider>
        <div className="h-screen flex flex-col" onClickCapture={handleGlobalClick}>
          <header
            className={`bg-github-bg-secondary border-b border-github-border flex ${
              isMobile ? 'flex-col' : 'flex-row items-center'
            }`}
          >
            <div
              className={`flex items-center justify-between w-full ${
                isMobile ? 'px-3 py-2 gap-3' : 'px-4 py-3 gap-4 w-auto'
              } ${!isDragging ? '!transition-all !duration-300 !ease-in-out' : ''}`}
              style={{
                width: isMobile ? '100%' : isFileTreeOpen ? `${sidebarWidth}px` : 'auto',
                minWidth: isMobile ? '0px' : isFileTreeOpen ? '200px' : 'auto',
                maxWidth: isMobile ? 'none' : isFileTreeOpen ? '600px' : 'none',
              }}
            >
              <h1>
                <Logo
                  style={{
                    height: '18px',
                    color: 'var(--color-github-text-secondary)',
                  }}
                />
              </h1>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => setIsFileTreeOpen(!isFileTreeOpen)}
                  className="p-2 text-github-text-secondary hover:text-github-text-primary hover:bg-github-bg-tertiary rounded transition-colors"
                  title={isFileTreeOpen ? '收起文件列表' : '展开文件列表'}
                  aria-expanded={isFileTreeOpen}
                  aria-controls="file-tree-panel"
                  aria-label="切换文件列表面板"
                >
                  {isFileTreeOpen ? <PanelLeftClose size={18} /> : <PanelLeft size={18} />}
                </button>
                <button
                  onClick={() => setIsSettingsOpen(true)}
                  className="p-2 text-github-text-secondary hover:text-github-text-primary hover:bg-github-bg-tertiary rounded transition-colors"
                  title="设置"
                >
                  <Settings size={18} />
                </button>
              </div>
            </div>
            {!isMobile && (
              <div
                className={`border-r border-github-border ${!isDragging ? '!transition-all !duration-300 !ease-in-out' : ''}`}
                style={{
                  width: isFileTreeOpen ? '4px' : '0px',
                  height: 'calc(100% - 16px)',
                  margin: '8px 0',
                  transform: 'translateX(-2px)',
                }}
              />
            )}
            <div
              className={`flex-1 flex flex-wrap items-center justify-between ${
                isMobile ? 'px-3 pb-2 gap-3' : 'px-4 py-3 gap-4'
              }`}
            >
              <div className={`flex flex-wrap items-center ${isMobile ? 'gap-2' : 'gap-3'}`}>
                {!isMobile && (
                  <div className="flex bg-github-bg-tertiary border border-github-border rounded-md p-1">
                    <button
                      onClick={() => handleDiffModeChange('split')}
                      className={`px-3 py-1.5 text-xs font-medium rounded transition-all duration-200 flex items-center gap-1.5 cursor-pointer ${
                        diffMode === 'split'
                          ? 'bg-github-bg-primary text-github-text-primary shadow-sm'
                          : 'text-github-text-secondary hover:text-github-text-primary'
                      }`}
                    >
                      <Columns size={14} />
                      左右对比
                    </button>
                    <button
                      onClick={() => handleDiffModeChange('unified')}
                      className={`px-3 py-1.5 text-xs font-medium rounded transition-all duration-200 flex items-center gap-1.5 cursor-pointer ${
                        diffMode === 'unified'
                          ? 'bg-github-bg-primary text-github-text-primary shadow-sm'
                          : 'text-github-text-secondary hover:text-github-text-primary'
                      }`}
                    >
                      <AlignLeft size={14} />
                      统一视图
                    </button>
                  </div>
                )}
                <Checkbox
                  checked={ignoreWhitespace}
                  onChange={setIgnoreWhitespace}
                  label="忽略空白字符"
                  title={ignoreWhitespace ? '显示空白字符变化' : '忽略空白字符变化'}
                />
                {/* File Watch Reload Button */}
                <ReloadButton
                  shouldReload={shouldReload}
                  isReloading={watchState.isReloading}
                  onReload={reload}
                  changeType={watchState.lastChangeType}
                  compact={isMobile}
                />
                {watchState.connectionStatus !== 'connected' && (
                  <button
                    type="button"
                    onClick={reconnectWatch}
                    disabled={watchState.connectionStatus === 'reconnecting'}
                    title={watchError ?? '文件监听连接已断开，点击手动重连'}
                    className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                      watchState.connectionStatus === 'reconnecting'
                        ? 'cursor-wait border-github-border bg-github-bg-tertiary text-github-text-muted'
                        : 'border-github-warning text-github-warning hover:bg-github-bg-tertiary'
                    }`}
                  >
                    <RefreshCw
                      size={12}
                      className={
                        watchState.connectionStatus === 'reconnecting' ? 'animate-spin' : ''
                      }
                    />
                    {watchState.connectionStatus === 'reconnecting' ? '重连中' : '重连监听'}
                  </button>
                )}
                <ReviewSnapshotToolbar
                  analysis={reviewSnapshotAnalysis}
                  onlyIncremental={onlyIncremental}
                  onOnlyIncrementalChange={setOnlyIncremental}
                  onMarkCurrentAsReviewed={markCurrentAsReviewed}
                  compact={!isDesktop}
                />
              </div>
              <div
                className={`flex flex-wrap items-center text-sm text-github-text-secondary ${
                  isMobile ? 'gap-3' : 'gap-4'
                }`}
              >
                <CrAgentToolbar
                  enabled={diffData.reviewAgentEnabled === true}
                  repositoryId={diffData.repositoryId}
                  selection={resolvedSelection}
                  ignoreWhitespace={ignoreWhitespace}
                  files={diffData.files}
                  syntaxTheme={settings.syntaxTheme}
                  onNavigateFile={handleNavigateToFile}
                  onReviewCompleted={handleCommentsChanged}
                  onOpenComments={() => setIsCommentsListOpen(true)}
                />
                {!isMobile && threads.length > 0 && (
                  <CommentsDropdown
                    commentsCount={threads.length}
                    isCopiedAll={isCopiedAll}
                    onCopyAll={handleCopyAllComments}
                    onDeleteAll={clearAllComments}
                    onViewAll={() => setIsCommentsListOpen(true)}
                  />
                )}
                {repositories && (
                  <RepositorySelector
                    repositories={repositories}
                    isSwitching={isRepositorySwitching}
                    isRefreshing={isRepositoryRefreshing}
                    onChange={handleRepositoryChange}
                    onRefresh={handleRepositoryRefresh}
                  />
                )}
                <div className="flex flex-col gap-1 items-center">
                  <div className="text-xs relative">
                    {viewedFiles.size === diffData.files.length
                      ? '所有文件都已审查！'
                      : `已审查 ${viewedFiles.size} / ${diffData.files.length} 个文件`}
                    <SparkleAnimation isActive={showSparkles} />
                  </div>
                  <div
                    className="relative h-2 bg-github-bg-tertiary rounded-full overflow-hidden"
                    style={{
                      width: '90px',
                      border: '1px solid var(--color-github-border)',
                    }}
                  >
                    <div
                      className="absolute top-0 right-0 h-full transition-all duration-300 ease-out"
                      style={{
                        width: `${((diffData.files.length - viewedFiles.size) / diffData.files.length) * 100}%`,
                        backgroundColor: (() => {
                          const remainingPercent =
                            ((diffData.files.length - viewedFiles.size) / diffData.files.length) *
                            100;
                          if (remainingPercent > 50) return 'var(--color-github-accent)'; // green
                          if (remainingPercent > 20) return 'var(--color-github-warning)'; // yellow
                          return 'var(--color-github-danger)'; // red
                        })(),
                      }}
                    />
                  </div>
                </div>
                {revisionOptions ? (
                  <DiffQuickMenu
                    options={revisionOptions}
                    selection={selectedRevision}
                    resolvedBaseRevision={resolvedBaseRevision}
                    resolvedTargetRevision={resolvedTargetRevision}
                    onSelectDiff={(selection) => void handleRevisionChange(selection)}
                    onOpenAdvanced={() => setIsRevisionModalOpen(true)}
                    onOpenCommitScope={() => setIsCommitScopeOpen(true)}
                    compact={!isDesktop}
                  />
                ) : (
                  <span className="text-xs">
                    正在审查：{' '}
                    <code className="bg-github-bg-tertiary px-1.5 py-0.5 rounded text-xs text-github-text-primary">
                      {diffData.commit.includes('...') ? (
                        <>
                          <span className="text-github-text-secondary font-medium">
                            {diffData.commit.split('...')[0]}...
                          </span>
                          <span className="font-medium">{diffData.commit.split('...')[1]}</span>
                        </>
                      ) : (
                        diffData.commit
                      )}
                    </code>
                  </span>
                )}
              </div>
            </div>
          </header>
          {error && (
            <div className="flex items-center justify-between gap-3 border-b border-github-danger/40 bg-github-danger/10 px-4 py-2 text-sm text-github-danger">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setLoading(true);
                  void fetchDiffData(selectedRevisionRef.current);
                }}
                className="shrink-0 rounded border border-github-danger/40 px-2 py-1 text-xs hover:bg-github-danger/10"
              >
                重试
              </button>
            </div>
          )}
          {(diffData.selectionWarnings?.length ?? 0) > 0 && (
            <div className="border-b border-github-warning/40 bg-github-warning/10 px-4 py-2 text-xs text-github-text-secondary">
              有 {diffData.selectionWarnings?.length}{' '}
              个文件因后续提交修改或路径迁移无法安全隔离，已保留目标分支版本；当前 Diff
              只展示可可靠归属到所选提交的变化。
            </div>
          )}
          {revisionOptions && (
            <CommitScopeSelector
              isOpen={isCommitScopeOpen}
              onClose={() => setIsCommitScopeOpen(false)}
              options={revisionOptions}
              selection={selectedRevision}
              onApply={(selection) => void handleRevisionChange(selection)}
            />
          )}
          {revisionOptions && (
            <RevisionDetailModal
              key={isRevisionModalOpen ? getDiffSelectionKey(selectedRevision) : 'closed'}
              isOpen={isRevisionModalOpen}
              onClose={() => setIsRevisionModalOpen(false)}
              options={revisionOptions}
              selection={selectedRevision}
              resolvedBaseRevision={resolvedBaseRevision}
              resolvedTargetRevision={resolvedTargetRevision}
              onApply={(selection) => void handleRevisionChange(selection)}
            />
          )}

          {isMobile && isFileTreeOpen && (
            <button
              type="button"
              aria-label="关闭文件列表"
              className="fixed inset-0 bg-black/40 z-30"
              onClick={() => setIsFileTreeOpen(false)}
            />
          )}

          <div className="flex flex-1 overflow-hidden relative">
            <div
              className={`relative overflow-hidden ${!isDragging ? '!transition-all !duration-300 !ease-in-out' : ''}`}
              style={{
                width: isMobile ? '0px' : isFileTreeOpen ? `${sidebarWidth}px` : '0px',
              }}
            >
              <aside
                id="file-tree-panel"
                className={`bg-github-bg-secondary overflow-y-auto flex flex-col ${
                  isMobile
                    ? 'fixed inset-y-0 right-0 z-40 w-[min(85vw,360px)] border-l border-github-border transition-transform duration-300 ease-out'
                    : 'relative border-r border-github-border'
                }`}
                style={{
                  width: isMobile ? 'min(85vw, 360px)' : `${sidebarWidth}px`,
                  minWidth: isMobile ? '0px' : '200px',
                  maxWidth: isMobile ? 'none' : '600px',
                  height: '100%',
                  transform: isMobile
                    ? isFileTreeOpen
                      ? 'translateX(0)'
                      : 'translateX(100%)'
                    : undefined,
                }}
              >
                <div className="flex-1 overflow-y-auto">
                  <FileList
                    files={visibleDiffData.files}
                    onScrollToFile={scrollFileIntoDiffContainer}
                    onFileSelected={isMobile ? handleMobileFileSelected : undefined}
                    comments={normalizedThreads}
                    reviewedFiles={viewedFiles}
                    onToggleReviewed={toggleFileReviewed}
                    onToggleFolderReviewed={toggleFolderReviewed}
                    selectedFileIndex={cursor?.fileIndex ?? null}
                  />
                </div>
                {!isMobile && (
                  <div className="p-4 border-t border-github-border flex justify-between items-center">
                    <button
                      onClick={() => setIsHelpOpen(true)}
                      className="flex items-center gap-1.5 text-github-text-secondary hover:text-github-text-primary transition-colors"
                      title="键盘快捷键（Shift+?）"
                    >
                      <Keyboard size={16} />
                      <span className="text-sm">快捷键</span>
                    </button>
                  </div>
                )}
              </aside>
            </div>

            {!isMobile && (
              <div
                className={`bg-github-border hover:bg-github-text-muted cursor-col-resize ${!isDragging ? '!transition-all !duration-300 !ease-in-out' : ''}`}
                style={{
                  width: isFileTreeOpen ? '4px' : '0px',
                }}
                onMouseDown={handleMouseDown}
                title="拖动调整文件列表宽度"
              />
            )}

            <main
              ref={diffScrollContainerRef}
              className={`flex-1 overflow-y-auto ${showMobileCommentsBar ? 'pb-16' : ''}`}
            >
              {onlyIncremental && visibleDiffData.files.length === 0 && (
                <div className="flex h-full min-h-64 flex-col items-center justify-center gap-2 text-center">
                  <div className="text-base font-medium text-github-text-primary">
                    {(reviewSnapshotAnalysis?.changedFileCount ?? 0) > 0
                      ? '相对审阅基线的改动已回退或消失'
                      : '暂无相对审阅基线的新改动'}
                  </div>
                  <div className="text-sm text-github-text-secondary">
                    {(reviewSnapshotAnalysis?.changedFileCount ?? 0) > 0
                      ? '当前完整 diff 中没有可展开的新增行，文件树和顶部统计仍会保留回退提示。'
                      : 'AI 继续修改代码后，这里会只展示新变化。'}
                  </div>
                  <button
                    type="button"
                    onClick={() => setOnlyIncremental(false)}
                    className="mt-2 rounded border border-github-border px-3 py-1.5 text-sm text-github-text-secondary hover:bg-github-bg-tertiary hover:text-github-text-primary"
                  >
                    返回完整 diff
                  </button>
                </div>
              )}
              {visibleDiffData.files.map((file, fileIndex) => {
                const fileThreads = threadsByFile.get(file.path) ?? EMPTY_COMMENT_THREADS;
                const mergedChunks =
                  getMergedChunksForVersion(mergedChunksState, diffDataVersion, file.path) ??
                  EMPTY_MERGED_CHUNKS;
                const isRendered = renderedFilePaths.has(file.path);
                return (
                  <div
                    key={file.path}
                    id={getFileElementId(file.path)}
                    data-file-path={file.path}
                    data-rendered={isRendered ? 'true' : 'false'}
                    ref={(node) => registerLazyFileContainer(file.path, node)}
                    className="mb-6"
                    onMouseEnter={() => {
                      hoveredFileIndexRef.current = fileIndex;
                    }}
                    onMouseLeave={() => {
                      if (hoveredFileIndexRef.current === fileIndex) {
                        hoveredFileIndexRef.current = null;
                      }
                    }}
                  >
                    {isRendered ? (
                      <DiffViewer
                        file={file}
                        threads={fileThreads}
                        showAuthorBadges={showAuthorBadges}
                        diffMode={diffMode}
                        reviewedFiles={viewedFiles}
                        isChangedSinceViewed={changedSinceViewedFiles.has(file.path)}
                        onToggleReviewed={handleViewedButtonToggle}
                        collapsedFiles={collapsedFiles}
                        onToggleCollapsed={toggleFileCollapsed}
                        onToggleAllCollapsed={toggleAllFilesCollapsed}
                        onAddComment={handleAddComment}
                        onGenerateThreadPrompt={handleGenerateThreadPrompt}
                        onRemoveThread={removeThread}
                        onReplyToThread={handleReplyToThread}
                        onRemoveMessage={removeMessage}
                        onUpdateMessage={updateMessage}
                        commentNavigation={commentNavigationById}
                        onNavigateComment={handleNavigateAdjacentComment}
                        onOpenInEditor={canOpenInEditor ? handleOpenInEditor : undefined}
                        syntaxTheme={settings.syntaxTheme}
                        baseCommitish={diffData.baseCommitish}
                        targetCommitish={diffData.targetCommitish}
                        cursor={cursor?.fileIndex === fileIndex ? cursor : null}
                        isFocused={cursor?.fileIndex === fileIndex}
                        fileIndex={fileIndex}
                        onLineClick={handleLineClick}
                        commentTrigger={
                          commentTrigger?.fileIndex === fileIndex ? commentTrigger : null
                        }
                        onCommentTriggerHandled={handleCommentTriggerHandled}
                        mergedChunks={mergedChunks}
                        expandLines={expandLines}
                        expandAllBetweenChunks={expandAllBetweenChunks}
                        prefetchFileContent={prefetchFileContent}
                        isExpandLoading={isExpandLoading}
                        diffVersion={diffDataVersion}
                        incrementalOnly={onlyIncremental}
                      />
                    ) : (
                      <div className="bg-github-bg-secondary border border-github-border rounded-md px-4 py-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-xs uppercase tracking-wide text-github-text-muted">
                              延迟渲染
                            </div>
                            <div className="text-sm font-mono text-github-text-primary truncate">
                              {file.path}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => ensureFileRendered(file.path)}
                            className="px-3 py-1.5 text-xs rounded border border-github-border text-github-text-secondary hover:text-github-text-primary hover:bg-github-bg-tertiary"
                          >
                            立即加载
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </main>
          </div>

          {showMobileCommentsBar && (
            <div className="fixed bottom-0 left-0 right-0 z-20 bg-github-bg-secondary border-t border-github-border px-4 py-2 flex justify-end">
              <CommentsDropdown
                commentsCount={threads.length}
                isCopiedAll={isCopiedAll}
                onCopyAll={handleCopyAllComments}
                onDeleteAll={clearAllComments}
                onViewAll={() => setIsCommentsListOpen(true)}
                direction="up"
                compact
              />
            </div>
          )}

          {isSettingsOpen && (
            <SettingsModal
              isOpen={isSettingsOpen}
              onClose={() => setIsSettingsOpen(false)}
              settings={settings}
              onSettingsChange={updateSettings}
            />
          )}

          <HelpModal isOpen={isHelpOpen} onClose={() => setIsHelpOpen(false)} />

          <CommentsListModal
            isOpen={isCommentsListOpen}
            onClose={() => setIsCommentsListOpen(false)}
            onNavigate={handleNavigateToComment}
            comments={normalizedThreads}
            showAuthorBadges={showAuthorBadges}
            onRemoveThread={removeThread}
            onGenerateThreadPrompt={handleGenerateThreadPrompt}
            onReplyToThread={handleReplyToThread}
            onRemoveMessage={removeMessage}
            onUpdateMessage={updateMessage}
            commentNavigation={commentNavigationById}
            onNavigateComment={handleNavigateAdjacentComment}
            syntaxTheme={settings.syntaxTheme}
          />
        </div>
      </WordHighlightProvider>
    </AgentRunProvider>
  );
}

export default App;
