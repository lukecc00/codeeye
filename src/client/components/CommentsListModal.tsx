import { X } from 'lucide-react';
import { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useHotkeys, useHotkeysContext } from 'react-hotkeys-hook';

import type {
  CommentNavigationDirection,
  CommentThread,
  CommentThreadNavigationState,
} from '../../types/diff';

import { CommentThreadCard } from './CommentThreadCard';
import type { AppearanceSettings } from './SettingsModal';
import { useAgentRuns } from '../agent/AgentRunContext';

type AgentFixFilter = 'all' | 'triggered' | 'not-triggered';

const AGENT_FIX_FILTER_LABELS: Record<AgentFixFilter, string> = {
  all: '全部',
  triggered: '已触发 Agent 修复',
  'not-triggered': '未触发 Agent 修复',
};

const AGENT_FIX_FILTER_EMPTY_LABELS: Record<AgentFixFilter, string> = {
  all: '暂无评论',
  triggered: '暂无已触发 Agent 修复的评论',
  'not-triggered': '暂无未触发 Agent 修复的评论',
};

interface CommentsListModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (thread: CommentThread) => void;
  comments: CommentThread[];
  showAuthorBadges?: boolean;
  onRemoveThread: (threadId: string) => void;
  onGenerateThreadPrompt: (thread: CommentThread) => string;
  onReplyToThread: (threadId: string, body: string) => Promise<void>;
  onRemoveMessage: (threadId: string, messageId: string) => void;
  onUpdateMessage: (threadId: string, messageId: string, newBody: string) => void;
  commentNavigation?: ReadonlyMap<string, CommentThreadNavigationState>;
  onNavigateComment?: (threadId: string, direction: CommentNavigationDirection) => void;
  syntaxTheme?: AppearanceSettings['syntaxTheme'];
}

export function CommentsListModal({
  isOpen,
  onClose,
  onNavigate,
  comments,
  showAuthorBadges = false,
  onRemoveThread,
  onGenerateThreadPrompt,
  onReplyToThread,
  onRemoveMessage,
  onUpdateMessage,
  commentNavigation,
  onNavigateComment,
  syntaxTheme,
}: CommentsListModalProps) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [agentFixFilter, setAgentFixFilter] = useState<AgentFixFilter>('all');
  const commentRefs = useRef<(HTMLDivElement | null)[]>([]);
  const { enableScope, disableScope } = useHotkeysContext();
  const agentRuns = useAgentRuns();

  const sortedAllThreads = useMemo(
    () =>
      [...comments].sort((a, b) => {
        const fileCompare = a.file.localeCompare(b.file);
        if (fileCompare !== 0) return fileCompare;

        const aLine = Array.isArray(a.line) ? a.line[0] : a.line;
        const bLine = Array.isArray(b.line) ? b.line[0] : b.line;
        if (aLine !== bLine) return aLine - bLine;

        return a.createdAt.localeCompare(b.createdAt);
      }),
    [comments],
  );

  const isThreadAgentTriggered = useCallback(
    (thread: CommentThread) =>
      Boolean(agentRuns.getLatestRun(thread.id)) ||
      thread.messages.some((message) => message.author?.trim() === 'Agent'),
    [agentRuns],
  );

  const triggeredThreadCount = useMemo(
    () => sortedAllThreads.filter(isThreadAgentTriggered).length,
    [isThreadAgentTriggered, sortedAllThreads],
  );
  const pendingThreadCount = sortedAllThreads.length - triggeredThreadCount;

  const sortedThreads = useMemo(() => {
    if (agentFixFilter === 'all') return sortedAllThreads;
    return sortedAllThreads.filter((thread) => {
      const isTriggered = isThreadAgentTriggered(thread);
      return agentFixFilter === 'triggered' ? isTriggered : !isTriggered;
    });
  }, [agentFixFilter, isThreadAgentTriggered, sortedAllThreads]);

  const filterCounts: Record<AgentFixFilter, number> = {
    all: sortedAllThreads.length,
    triggered: triggeredThreadCount,
    'not-triggered': pendingThreadCount,
  };

  const handleThreadClick = useCallback(
    (thread: CommentThread) => {
      onNavigate(thread);
      onClose();
    },
    [onClose, onNavigate],
  );

  const handleDeleteThread = useCallback(
    (thread: CommentThread) => {
      const preview = thread.messages[0]?.body || '';
      if (confirm(`确定解决该评论线程吗？\n\n“${preview}”`)) {
        onRemoveThread(thread.id);
        if (selectedIndex >= sortedThreads.length - 1 && selectedIndex > 0) {
          setSelectedIndex(selectedIndex - 1);
        }
      }
    },
    [onRemoveThread, selectedIndex, sortedThreads.length],
  );

  useEffect(() => {
    setSelectedIndex(0);
  }, [agentFixFilter]);

  useEffect(() => {
    setSelectedIndex((previous) =>
      sortedThreads.length === 0 ? 0 : Math.min(previous, sortedThreads.length - 1),
    );
  }, [sortedThreads.length]);

  useEffect(() => {
    if (isOpen) {
      enableScope('comments-list');
      disableScope('navigation');
    } else {
      enableScope('navigation');
      disableScope('comments-list');
      setSelectedIndex(0);
    }

    return () => {
      enableScope('navigation');
      disableScope('comments-list');
    };
  }, [disableScope, enableScope, isOpen]);

  const hotkeyOptions = { scopes: 'comments-list', enableOnFormTags: false };

  useHotkeys('escape', () => onClose(), hotkeyOptions, [onClose]);

  useHotkeys(
    'j, down',
    () =>
      setSelectedIndex((prev) =>
        sortedThreads.length === 0 ? 0 : Math.min(prev + 1, sortedThreads.length - 1),
      ),
    hotkeyOptions,
    [sortedThreads.length],
  );

  useHotkeys('k, up', () => setSelectedIndex((prev) => Math.max(prev - 1, 0)), hotkeyOptions, []);

  useHotkeys(
    'enter',
    () => {
      if (sortedThreads[selectedIndex]) {
        handleThreadClick(sortedThreads[selectedIndex]);
      }
    },
    hotkeyOptions,
    [handleThreadClick, selectedIndex, sortedThreads],
  );

  useHotkeys(
    'd',
    () => {
      if (sortedThreads[selectedIndex]) {
        handleDeleteThread(sortedThreads[selectedIndex]);
      }
    },
    hotkeyOptions,
    [handleDeleteThread, selectedIndex, sortedThreads],
  );

  useEffect(() => {
    if (commentRefs.current[selectedIndex]) {
      commentRefs.current[selectedIndex]?.scrollIntoView({
        block: 'nearest',
      });
    }
  }, [selectedIndex]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative mx-4 flex h-[86vh] w-[min(96vw,1180px)] flex-col overflow-hidden rounded-lg border border-github-border bg-github-bg-primary shadow-lg">
        <div className="sticky top-0 border-b border-github-border bg-github-bg-primary px-6 py-4">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-github-text-primary">全部评论</h2>
              <p className="mt-1 text-xs text-github-text-secondary">
                共 {sortedAllThreads.length} 个评论线程，{triggeredThreadCount} 个已触发 Agent
                修复，
                {pendingThreadCount} 个未触发
              </p>
            </div>
            <button
              onClick={onClose}
              className="text-github-text-secondary transition-colors hover:text-github-text-primary"
              aria-label="关闭评论列表"
            >
              <X size={20} />
            </button>
          </div>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="text-xs text-github-text-secondary">
              使用 <span className="font-mono">j/k</span> 或 <span className="font-mono">↑/↓</span>{' '}
              导航 • <span className="font-mono">Enter</span> 跳转 •{' '}
              <span className="font-mono">d</span> 解决评论 • <span className="font-mono">Esc</span>{' '}
              关闭
            </div>
            <div
              className="inline-flex w-fit flex-wrap overflow-hidden rounded-md border border-github-border bg-github-bg-secondary p-1"
              role="group"
              aria-label="评论筛选"
            >
              {(Object.keys(AGENT_FIX_FILTER_LABELS) as AgentFixFilter[]).map((filter) => {
                const isActive = filter === agentFixFilter;
                return (
                  <button
                    key={filter}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setAgentFixFilter(filter)}
                    className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                      isActive
                        ? 'bg-github-accent text-white shadow-sm'
                        : 'text-github-text-secondary hover:bg-github-bg-tertiary hover:text-github-text-primary'
                    }`}
                  >
                    {AGENT_FIX_FILTER_LABELS[filter]}
                    <span
                      className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-github-bg-primary text-github-text-muted'
                      }`}
                    >
                      {filterCounts[filter]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="p-6">
            {sortedThreads.length === 0 ? (
              <div className="rounded-lg border border-dashed border-github-border bg-github-bg-secondary px-6 py-12 text-center">
                <p className="text-sm font-medium text-github-text-primary">
                  {AGENT_FIX_FILTER_EMPTY_LABELS[agentFixFilter]}
                </p>
                {sortedAllThreads.length > 0 && (
                  <p className="mt-2 text-xs text-github-text-secondary">
                    可以切换上方筛选条件查看其他评论。
                  </p>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  {sortedThreads.map((thread, index) => (
                    <div
                      key={thread.id}
                      ref={(el) => {
                        commentRefs.current[index] = el;
                      }}
                      className={selectedIndex === index ? 'rounded ring-2 ring-blue-500' : ''}
                    >
                      <CommentThreadCard
                        thread={thread}
                        showAuthorBadges={showAuthorBadges}
                        confirmRootAction={false}
                        onGeneratePrompt={onGenerateThreadPrompt}
                        onRemoveThread={(threadId) => {
                          if (threadId === thread.id) {
                            handleDeleteThread(thread);
                          }
                        }}
                        onReplyToThread={onReplyToThread}
                        onRemoveMessage={onRemoveMessage}
                        onUpdateMessage={onUpdateMessage}
                        navigation={commentNavigation?.get(thread.id)}
                        onNavigateComment={onNavigateComment}
                        syntaxTheme={syntaxTheme}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedIndex(index);
                          handleThreadClick(thread);
                        }}
                      />
                    </div>
                  ))}
                </div>
                <div className="mt-4 border-t border-github-border pt-4 text-center text-xs text-github-text-secondary">
                  第 {selectedIndex + 1} / {sortedThreads.length} 个评论线程
                  {agentFixFilter !== 'all' && `（${AGENT_FIX_FILTER_LABELS[agentFixFilter]}）`}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
