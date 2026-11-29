import {
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  Copy,
  ChevronDown,
  ChevronRight,
  Edit2,
  LoaderCircle,
  MessageSquareReply,
  SquareTerminal,
  Trash2,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';

import {
  type CommentNavigationDirection,
  type CommentThread,
  type CommentThreadNavigationState,
  type DiffCommentMessage,
} from '../../types/diff';
import { useAgentRuns } from '../agent/AgentRunContext';
import { useClickOutside } from '../hooks/useClickOutside';
import { formatAgentAuthor, isFixAgentAuthor, isReviewAgentAuthor } from '../utils/agentAuthors';
import { copyTextToClipboard } from '../utils/clipboard';

import { CommentBodyRenderer } from './CommentBodyRenderer';
import { CommentForm } from './CommentForm';
import type { AppearanceSettings } from './SettingsModal';

interface ThreadMessageItemProps {
  message: DiffCommentMessage;
  isRootMessage?: boolean;
  showAuthorBadge: boolean;
  syntaxTheme?: AppearanceSettings['syntaxTheme'];
  filename?: string;
  originalCode?: string;
  onUpdate: (newBody: string) => void;
  onResolveOrDelete: () => void;
  actionLabel: string;
  confirmPrompt?: string;
  onClick?: (e: React.MouseEvent) => void;
}

function ThreadMessageItem({
  message,
  isRootMessage = false,
  showAuthorBadge,
  syntaxTheme,
  filename,
  originalCode,
  onUpdate,
  onResolveOrDelete,
  actionLabel,
  confirmPrompt,
  onClick,
}: ThreadMessageItemProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  const confirmContainerRef = useRef<HTMLDivElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const isUserAuthoredMessage = message.author?.trim() === 'User';
  const normalizedAuthor = message.author?.trim() || '';
  const isReviewAgentMessage = isReviewAgentAuthor(normalizedAuthor);
  const isAgentMessage = isFixAgentAuthor(normalizedAuthor);
  const showAuthorHeader = (showAuthorBadge || isReviewAgentMessage) && Boolean(message.author);

  useClickOutside(confirmContainerRef, () => setIsConfirming(false), isConfirming);

  useEffect(() => {
    if (!isConfirming) return;

    confirmButtonRef.current?.focus();

    // Capture phase so Escape only cancels the confirmation and never reaches
    // surrounding Escape handlers (e.g. the CommentsListModal close hotkey).
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setIsConfirming(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [isConfirming]);

  const handleStartEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
  };

  const handleSaveEdit = (nextBody: string) => {
    if (nextBody !== message.body) {
      onUpdate(nextBody);
    }
    setIsEditing(false);
    return Promise.resolve();
  };

  return (
    <div className={isEditing ? '' : 'flex min-w-0 items-start gap-3'} onClick={onClick}>
      {!isEditing ? (
        <>
          <div className="min-w-0 flex-1">
            {showAuthorHeader && (
              <div className="mb-2 flex min-w-0 items-center gap-2 pr-2 text-xs text-github-text-secondary">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                    isReviewAgentMessage
                      ? 'border-blue-500/50 bg-blue-500/10 text-blue-300'
                      : isAgentMessage
                        ? 'border-github-accent/50 bg-github-accent/10 text-github-accent'
                        : 'border-github-border bg-github-bg-primary text-github-text-primary'
                  }`}
                >
                  {(isReviewAgentMessage || isAgentMessage) && (
                    <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-current/15">
                      <Bot size={10} />
                    </span>
                  )}
                  {formatAgentAuthor(message.author)}
                </span>
              </div>
            )}

            <CommentBodyRenderer
              body={message.body}
              originalCode={originalCode}
              filename={filename}
              syntaxTheme={syntaxTheme}
            />
          </div>
          {(isRootMessage || isUserAuthoredMessage) &&
            (isConfirming ? (
              <div
                ref={confirmContainerRef}
                className="flex shrink-0 items-center gap-1.5 pt-0.5"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="whitespace-nowrap text-xs text-github-text-secondary">
                  {confirmPrompt}
                </span>
                <button
                  ref={confirmButtonRef}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsConfirming(false);
                    onResolveOrDelete();
                  }}
                  className={`whitespace-nowrap rounded border border-github-border bg-github-bg-tertiary px-2 py-1 text-xs font-medium transition-all hover:bg-github-bg-primary ${
                    isRootMessage ? 'text-green-700 hover:text-green-800' : 'text-github-danger'
                  }`}
                >
                  {isRootMessage ? '解决' : '删除'}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsConfirming(false);
                  }}
                  className="whitespace-nowrap rounded border border-github-border bg-github-bg-tertiary px-2 py-1 text-xs text-github-text-primary transition-all hover:bg-github-bg-primary"
                >
                  取消
                </button>
              </div>
            ) : (
              <div className="flex shrink-0 items-start gap-2 pt-0.5">
                {isUserAuthoredMessage && (
                  <button
                    type="button"
                    onClick={handleStartEdit}
                    className="rounded border border-github-border bg-github-bg-tertiary p-1.5 text-github-text-primary transition-all hover:bg-github-bg-primary"
                    title="编辑消息"
                  >
                    <Edit2 size={12} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirmPrompt) {
                      setIsConfirming(true);
                      return;
                    }
                    onResolveOrDelete();
                  }}
                  className={`rounded border border-github-border bg-github-bg-tertiary p-1.5 transition-all hover:bg-github-bg-primary ${
                    isRootMessage ? 'text-green-700 hover:text-green-800' : 'text-github-danger'
                  }`}
                  title={actionLabel}
                  aria-label={actionLabel}
                >
                  {isRootMessage ? <Check size={12} /> : <Trash2 size={12} />}
                </button>
              </div>
            ))}
        </>
      ) : (
        <CommentForm
          onSubmit={handleSaveEdit}
          onCancel={handleCancelEdit}
          selectedCode={originalCode}
          syntaxTheme={syntaxTheme}
          filename={filename}
          initialValue={message.body}
          embedded={true}
          title="编辑评论"
          submitLabel="保存"
          placeholder="编辑消息..."
        />
      )}
    </div>
  );
}

interface CommentThreadCardProps {
  thread: CommentThread;
  showAuthorBadges?: boolean;
  confirmRootAction?: boolean;
  onGeneratePrompt: (thread: CommentThread) => string;
  onRemoveThread: (threadId: string) => void;
  onReplyToThread: (threadId: string, body: string) => Promise<void>;
  onRemoveMessage: (threadId: string, messageId: string) => void;
  onUpdateMessage: (threadId: string, messageId: string, newBody: string) => void;
  navigation?: CommentThreadNavigationState;
  onNavigateComment?: (threadId: string, direction: CommentNavigationDirection) => void;
  onClick?: (e: React.MouseEvent) => void;
  syntaxTheme?: AppearanceSettings['syntaxTheme'];
}

export function CommentThreadCard({
  thread,
  showAuthorBadges = false,
  confirmRootAction = true,
  onGeneratePrompt,
  onRemoveThread,
  onReplyToThread,
  onRemoveMessage,
  onUpdateMessage,
  navigation,
  onNavigateComment,
  onClick,
  syntaxTheme,
}: CommentThreadCardProps) {
  const [isCopied, setIsCopied] = useState(false);
  const [isReplying, setIsReplying] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const agentRuns = useAgentRuns();
  const agentRun = agentRuns.getLatestRun(thread.id);
  const isAgentStarting = agentRuns.isStarting(thread.id);
  const agentError = agentRuns.getError(thread.id);
  const isAgentActive = agentRun?.status === 'queued' || agentRun?.status === 'running';
  const isReviewAgentThread =
    thread.id.startsWith('cr-agent-') || isReviewAgentAuthor(thread.messages[0]?.author);
  const agentButtonLabel = isAgentStarting
    ? '正在启动...'
    : isAgentActive
      ? 'Agent 运行中'
      : agentRun
        ? '再次交给 Agent'
        : isReviewAgentThread
          ? '一键修复'
          : '交给 Agent 修改';
  const lineLabel = Array.isArray(thread.line)
    ? `${thread.line[0]}-${thread.line[1]}`
    : thread.line;
  const threadAccentClass = isReviewAgentThread
    ? 'border-blue-500/50 border-l-blue-400'
    : 'border-yellow-600/50 border-l-yellow-400';
  const lineSideLabel = thread.side === 'old' ? '旧代码' : '新代码';
  const messageCount = thread.messages.length;
  const canNavigatePrevious = Boolean(navigation?.previousId && onNavigateComment);
  const canNavigateNext = Boolean(navigation?.nextId && onNavigateComment);

  const handleCopyThread = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const prompt = onGeneratePrompt(thread);
      await copyTextToClipboard(prompt);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch (error) {
      console.error('Failed to copy thread prompt:', error);
    }
  };

  const handleResolveThread = () => {
    if (!agentRuns.enabled) {
      onRemoveThread(thread.id);
      return;
    }

    void agentRuns
      .resolveThread(thread.id)
      .then(() => onRemoveThread(thread.id))
      .catch(() => undefined);
  };

  const rootMessage = thread.messages[0];
  if (!rootMessage) return null;

  return (
    <div
      id={`comment-thread-${thread.id}`}
      data-comment-thread-id={thread.id}
      className={`rounded-md border border-l-4 bg-github-bg-tertiary p-3 shadow-sm transition-all ${threadAccentClass} ${
        onClick ? 'cursor-pointer hover:shadow-md' : ''
      }`}
      onClick={onClick}
    >
      <div className={`flex items-center justify-between gap-3 ${isCollapsed ? '' : 'mb-3'}`}>
        <div className="flex min-w-0 items-center gap-2 text-xs text-github-text-secondary">
          <span
            className="overflow-hidden text-ellipsis whitespace-nowrap rounded px-1 py-0.5 font-mono"
            style={{
              backgroundColor: isReviewAgentThread
                ? 'color-mix(in srgb, #3b82f6 18%, transparent)'
                : 'var(--color-yellow-path-bg)',
              color: isReviewAgentThread ? '#60a5fa' : 'var(--color-yellow-path-text)',
            }}
            title={`${thread.file}:${lineLabel}（${lineSideLabel}）`}
          >
            {thread.file}:{lineLabel}
          </span>
          <span className="hidden shrink-0 text-[10px] text-github-text-muted sm:inline">
            {lineSideLabel} · {messageCount} 条消息
          </span>
          {thread.isOutdated && (
            <span
              className="inline-flex h-5 shrink-0 items-center rounded-full border border-github-text-muted px-2 text-[10px] font-medium text-github-text-muted"
              title="添加评论后相关代码已发生变化"
              aria-label="评论已过期"
            >
              已过期
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {navigation && navigation.total > 1 && (
            <>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onNavigateComment?.(thread.id, 'previous');
                }}
                disabled={!canNavigatePrevious}
                className="rounded border border-github-border bg-github-bg-secondary p-1.5 text-github-text-secondary transition-colors hover:bg-github-bg-primary hover:text-github-text-primary disabled:cursor-not-allowed disabled:opacity-35"
                title="跳转到上一个评论"
                aria-label="上一个评论"
              >
                <ArrowUp size={13} />
              </button>
              <span
                className="min-w-10 text-center text-[10px] tabular-nums text-github-text-muted"
                aria-label={`第 ${navigation.index + 1} 个评论，共 ${navigation.total} 个`}
              >
                {navigation.index + 1}/{navigation.total}
              </span>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onNavigateComment?.(thread.id, 'next');
                }}
                disabled={!canNavigateNext}
                className="rounded border border-github-border bg-github-bg-secondary p-1.5 text-github-text-secondary transition-colors hover:bg-github-bg-primary hover:text-github-text-primary disabled:cursor-not-allowed disabled:opacity-35"
                title="跳转到下一个评论"
                aria-label="下一个评论"
              >
                <ArrowDown size={13} />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setIsCollapsed((previous) => !previous);
              if (!isCollapsed) setIsReplying(false);
            }}
            className="ml-1 inline-flex items-center gap-1 rounded border border-github-border bg-github-bg-secondary px-2 py-1.5 text-xs font-medium text-github-text-primary transition-colors hover:bg-github-bg-primary"
            title={isCollapsed ? '展开评论' : '收起评论'}
            aria-label={isCollapsed ? '展开评论' : '收起评论'}
            aria-expanded={!isCollapsed}
          >
            {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            <span className="hidden sm:inline">{isCollapsed ? '展开' : '收起'}</span>
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
            {agentRuns.enabled && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  void agentRuns.startAgent(thread);
                }}
                disabled={isAgentStarting || isAgentActive}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-github-accent/50 bg-github-accent/10 px-2 py-1 text-xs font-medium text-github-accent transition-all hover:bg-github-accent/20 disabled:cursor-not-allowed disabled:opacity-60"
                title={
                  isReviewAgentThread
                    ? '让 Agent 根据 Review Agent 评论一键修复代码'
                    : '让 Agent 根据该评论修改代码'
                }
              >
                {isAgentStarting || isAgentActive ? (
                  <LoaderCircle size={12} className="animate-spin" />
                ) : (
                  <Bot size={12} />
                )}
                {agentButtonLabel}
              </button>
            )}
            {agentRuns.enabled && agentRun && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  agentRuns.openTerminal(agentRun.id);
                }}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-github-border bg-github-bg-tertiary px-2 py-1 text-xs text-github-text-primary transition-all hover:bg-github-bg-primary"
                title="查看 Agent 运行终端"
              >
                <SquareTerminal size={12} />
                查看终端
              </button>
            )}
            <button
              type="button"
              onClick={handleCopyThread}
              className="whitespace-nowrap rounded px-2 py-1 text-xs transition-all"
              style={{
                backgroundColor: 'var(--color-yellow-btn-bg)',
                color: 'var(--color-yellow-btn-text)',
                border: '1px solid var(--color-yellow-btn-border)',
              }}
              title="复制该评论线程的 AI 提示词"
            >
              <span className="inline-flex items-center gap-1">
                <Copy size={12} />
                {isCopied ? '已复制！' : '复制提示词'}
              </span>
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setIsReplying((previous) => !previous);
              }}
              disabled={isAgentActive}
              aria-label="回复"
              className="rounded border border-github-border bg-github-bg-tertiary p-1.5 text-github-text-primary transition-all hover:bg-github-bg-primary disabled:cursor-not-allowed disabled:opacity-50"
              title={isAgentActive ? 'Agent 运行结束后可继续回复' : '回复评论线程'}
            >
              <MessageSquareReply size={14} />
            </button>
          </div>

          {agentError && (
            <div className="mb-3 rounded border border-github-danger/40 bg-github-danger/10 px-2 py-1.5 text-xs text-github-danger">
              {agentError}
            </div>
          )}

          <div className="space-y-3">
            <ThreadMessageItem
              message={rootMessage}
              isRootMessage={true}
              showAuthorBadge={showAuthorBadges}
              syntaxTheme={syntaxTheme}
              filename={thread.file}
              originalCode={thread.codeContent}
              onUpdate={(newBody) => onUpdateMessage(thread.id, rootMessage.id, newBody)}
              onResolveOrDelete={handleResolveThread}
              actionLabel="解决评论线程"
              confirmPrompt={confirmRootAction ? '确认解决？' : undefined}
            />

            {thread.messages.slice(1).map((message) => (
              <div key={message.id} className="ml-4 border-l border-github-border pl-3">
                <ThreadMessageItem
                  message={message}
                  showAuthorBadge={showAuthorBadges}
                  syntaxTheme={syntaxTheme}
                  filename={thread.file}
                  originalCode={thread.codeContent}
                  onUpdate={(newBody) => onUpdateMessage(thread.id, message.id, newBody)}
                  onResolveOrDelete={() => onRemoveMessage(thread.id, message.id)}
                  actionLabel="删除回复"
                  confirmPrompt="确认删除？"
                />
              </div>
            ))}

            {isReplying && (
              <div
                className="ml-4 border-l border-github-border pl-3"
                onClick={(event) => event.stopPropagation()}
              >
                <CommentForm
                  onSubmit={async (body) => {
                    await onReplyToThread(thread.id, body);
                    if (agentRun && !isAgentActive) {
                      await agentRuns.startAgent(thread);
                    }
                    setIsReplying(false);
                  }}
                  onCancel={() => setIsReplying(false)}
                  selectedCode={thread.codeContent}
                  syntaxTheme={syntaxTheme}
                  filename={thread.file}
                  embedded={true}
                  title="回复评论线程"
                  submitLabel={agentRun ? '回复并继续 Agent' : '回复'}
                  placeholder="填写回复..."
                />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
