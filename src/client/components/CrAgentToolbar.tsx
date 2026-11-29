import {
  Bot,
  Check,
  Copy,
  FileSearch,
  ListTree,
  LoaderCircle,
  MessageSquareWarning,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type {
  CrAgentRunListResponse,
  CrAgentRunResponse,
  CrAgentRunKind,
} from '../../types/cr-agent';
import type { AgentRunStatus } from '../../types/agent';
import type { DiffFile, DiffSelection } from '../../types/diff';

import { extractMarkdownText, isElementWithCodeProps, isSafeUrl } from '../utils/markdownUtils';

import { PrismSyntaxHighlighter } from './PrismSyntaxHighlighter';
import type { AppearanceSettings } from './SettingsModal';
import { Tooltip } from './Tooltip';

interface CrAgentToolbarProps {
  enabled: boolean;
  repositoryId?: string;
  selection: DiffSelection | null;
  ignoreWhitespace: boolean;
  files: DiffFile[];
  syntaxTheme?: AppearanceSettings['syntaxTheme'];
  onNavigateFile: (path: string) => void;
  onReviewCompleted: () => Promise<void>;
  onOpenComments: () => void;
}

const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

const SUMMARY_REMARK_PLUGINS = [remarkGfm];

interface SummaryHeading {
  id: string;
  level: number;
  text: string;
}

const stripOuterMarkdownFence = (markdown: string): string => {
  const fenceMatch = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(markdown.trim());
  return fenceMatch?.[1]?.trim() ?? markdown;
};

export function normalizeSummaryMarkdown(markdown: string): string {
  const withoutFence = stripOuterMarkdownFence(
    markdown.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' '),
  );

  return withoutFence
    .split('\n')
    .map((line) => (line.trim() ? line.replace(/[\t ]+$/g, '') : ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^(\d+)\.\s*\n+\s*\*\*([^*\n]+)\*\*\s*$/gm, '## $1. $2')
    .replace(/^(\d+)\.\s*\n\s*(#{1,3})\s+/gm, '$2 $1. ')
    .replace(/^(\d+)\.\s*\n+\s*([^#>*`\-\n][^\n]{1,80})\s*$/gm, '## $1. $2')
    .trim();
}

function cleanHeadingText(text: string): string {
  return text
    .replace(/\[([^\]]+)]\([^)]+\)/g, '$1')
    .replace(/[`*_~#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractSummaryHeadings(markdown: string): SummaryHeading[] {
  const headings: SummaryHeading[] = [];
  const headingPattern = /^(#{1,3})\s+(.+?)\s*#*\s*$/gm;
  let match: RegExpExecArray | null;

  while ((match = headingPattern.exec(markdown)) !== null) {
    const text = cleanHeadingText(match[2] ?? '');
    if (!text) continue;
    headings.push({
      id: `cr-summary-heading-${headings.length}`,
      level: match[1]?.length ?? 1,
      text,
    });
  }

  return headings;
}

const transformSummaryUrl = (url: string) => (isSafeUrl(url) ? url : '');

function SummaryReader({
  markdown,
  syntaxTheme,
}: {
  markdown: string;
  syntaxTheme?: AppearanceSettings['syntaxTheme'];
}) {
  let headingIndex = 0;
  const createHeading = (level: 1 | 2 | 3, children?: React.ReactNode) => {
    const id = `cr-summary-heading-${headingIndex++}`;
    const Tag: 'h1' | 'h2' | 'h3' = level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3';
    const className =
      level === 1
        ? 'scroll-mt-6 border-b border-github-border pb-2 text-2xl font-semibold tracking-tight text-github-text-primary first:mt-0'
        : level === 2
          ? 'scroll-mt-6 mt-7 text-xl font-semibold text-blue-400 first:mt-0'
          : 'scroll-mt-6 mt-5 text-base font-semibold text-github-warning first:mt-0';

    return (
      <Tag id={id} className={className}>
        {children}
      </Tag>
    );
  };

  return (
    <div className="rounded-2xl border border-github-border bg-github-bg-primary p-6 shadow-sm">
      <div className="text-[15px] leading-7 text-github-text-secondary">
        <ReactMarkdown
          remarkPlugins={SUMMARY_REMARK_PLUGINS}
          urlTransform={transformSummaryUrl}
          components={{
            h1: ({ children }: { children?: React.ReactNode }) => createHeading(1, children),
            h2: ({ children }: { children?: React.ReactNode }) => createHeading(2, children),
            h3: ({ children }: { children?: React.ReactNode }) => createHeading(3, children),
            h4: ({ children }: { children?: React.ReactNode }) => (
              <h4 className="mt-4 text-sm font-semibold text-github-text-primary first:mt-0">
                {children}
              </h4>
            ),
            p: ({ children }: { children?: React.ReactNode }) => (
              <p className="my-2 first:mt-0 last:mb-0">{children}</p>
            ),
            ul: ({ children }: { children?: React.ReactNode }) => (
              <ul className="my-3 list-disc space-y-1.5 pl-6 marker:text-blue-400 first:mt-0 last:mb-0">
                {children}
              </ul>
            ),
            ol: ({ children }: { children?: React.ReactNode }) => (
              <ol className="my-3 list-decimal space-y-1.5 pl-6 marker:font-semibold marker:text-blue-400 first:mt-0 last:mb-0">
                {children}
              </ol>
            ),
            li: ({ children }: { children?: React.ReactNode }) => (
              <li className="pl-1">{children}</li>
            ),
            strong: ({ children }: { children?: React.ReactNode }) => (
              <strong className="font-semibold text-github-text-primary">{children}</strong>
            ),
            em: ({ children }: { children?: React.ReactNode }) => (
              <em className="text-github-warning not-italic">{children}</em>
            ),
            blockquote: ({ children }: { children?: React.ReactNode }) => (
              <blockquote className="my-4 rounded-r-lg border-l-4 border-blue-500 bg-blue-500/10 px-4 py-3 text-github-text-primary">
                {children}
              </blockquote>
            ),
            hr: () => <hr className="my-5 border-github-border" />,
            a: ({ href, children }: { href?: string; children?: React.ReactNode }) => {
              const safeHref = href ?? '';
              if (!safeHref || !isSafeUrl(safeHref)) return <span>{children}</span>;
              const isExternal = safeHref.startsWith('http');
              return (
                <a
                  href={safeHref}
                  target={isExternal ? '_blank' : undefined}
                  rel={isExternal ? 'noreferrer' : undefined}
                  className="font-medium text-blue-400 underline underline-offset-4 hover:text-blue-300"
                >
                  {children}
                </a>
              );
            },
            pre: ({ children }: { children?: React.ReactNode }) => {
              const nodes = Array.isArray(children) ? children : [children];
              const codeElement = nodes.find(isElementWithCodeProps);
              const codeText = extractMarkdownText(codeElement ?? children).replace(/\n$/, '');
              const language = /language-(\S+)/.exec(codeElement?.props.className ?? '')?.[1];

              return (
                <pre className="my-4 overflow-x-auto rounded-xl border border-github-border bg-github-bg-secondary p-4 text-xs leading-5 text-github-text-primary">
                  {codeText.trim() ? (
                    <PrismSyntaxHighlighter
                      code={codeText}
                      language={language}
                      syntaxTheme={syntaxTheme}
                      className="font-mono text-github-text-primary"
                    />
                  ) : (
                    children
                  )}
                </pre>
              );
            },
            code: ({ className, children }: { className?: string; children?: React.ReactNode }) => {
              if (className) return <code className={className}>{children}</code>;
              return (
                <code className="rounded-md border border-github-border bg-github-bg-tertiary px-1.5 py-0.5 font-mono text-[85%] text-github-text-primary">
                  {children}
                </code>
              );
            },
            table: ({ children }: { children?: React.ReactNode }) => (
              <div className="my-4 overflow-x-auto rounded-xl border border-github-border first:mt-0 last:mb-0">
                <table className="w-full border-collapse text-sm">{children}</table>
              </div>
            ),
            thead: ({ children }: { children?: React.ReactNode }) => (
              <thead className="bg-github-bg-secondary text-github-text-primary">{children}</thead>
            ),
            tr: ({ children }: { children?: React.ReactNode }) => (
              <tr className="border-b border-github-border last:border-b-0">{children}</tr>
            ),
            th: ({ children }: { children?: React.ReactNode }) => (
              <th className="px-3 py-2 text-left font-semibold">{children}</th>
            ),
            td: ({ children }: { children?: React.ReactNode }) => (
              <td className="px-3 py-2 align-top">{children}</td>
            ),
          }}
        >
          {markdown}
        </ReactMarkdown>
      </div>
    </div>
  );
}

async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: unknown };
    if (typeof payload.error === 'string' && payload.error.trim()) return payload.error;
  } catch {
    // Use the fallback below.
  }
  return fallback;
}

function createSelectionQuery(selection: DiffSelection): string {
  const params = new URLSearchParams({
    base: selection.baseCommitish,
    target: selection.targetCommitish,
  });
  if (selection.baseMode === 'merge-base') params.set('baseMode', selection.baseMode);
  if (selection.commitIds?.length) params.set('commits', selection.commitIds.join(','));
  return params.toString();
}

const REVIEW_STATUS_LABELS: Record<AgentRunStatus, string> = {
  queued: '排队中',
  running: '进行中',
  completed: '已结束',
  failed: '失败',
  cancelled: '已取消',
};

function formatRunTime(value: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(value));
}

function getReviewStatusClass(status: AgentRunStatus): string {
  if (status === 'queued' || status === 'running') {
    return 'border-blue-500/40 bg-blue-500/10 text-blue-400';
  }
  if (status === 'completed') {
    return 'border-green-500/40 bg-green-500/10 text-green-400';
  }
  return 'border-github-danger/40 bg-github-danger/10 text-github-danger';
}

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  description?: string;
}

function ModalShell({ title, onClose, children, description }: ModalShellProps) {
  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-[96vw] max-w-[1500px] flex-col overflow-hidden rounded-xl border border-github-border bg-github-bg-primary shadow-2xl">
        <div className="flex items-center justify-between border-b border-github-border px-5 py-4">
          <div className="flex items-center gap-2">
            <Bot size={20} className="text-github-accent" />
            <div>
              <h2 className="text-lg font-semibold text-github-text-primary">{title}</h2>
              {description && (
                <p className="mt-0.5 text-xs text-github-text-secondary">{description}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-github-text-secondary hover:bg-github-bg-tertiary hover:text-github-text-primary"
            aria-label={`关闭${title}`}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function CrAgentToolbar({
  enabled,
  repositoryId,
  selection,
  ignoreWhitespace,
  files,
  syntaxTheme,
  onNavigateFile,
  onReviewCompleted,
  onOpenComments,
}: CrAgentToolbarProps) {
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [summaryResponse, setSummaryResponse] = useState<CrAgentRunResponse | null>(null);
  const [reviewResponse, setReviewResponse] = useState<CrAgentRunResponse | null>(null);
  const [summaryStarting, setSummaryStarting] = useState(false);
  const [reviewStarting, setReviewStarting] = useState(false);
  const [summaryHistoryLoading, setSummaryHistoryLoading] = useState(false);
  const [reviewRuns, setReviewRuns] = useState<CrAgentRunResponse[]>([]);
  const [reviewHistoryLoading, setReviewHistoryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [summaryCopied, setSummaryCopied] = useState(false);
  const mountedRef = useRef(true);
  const refreshedReviewRunsRef = useRef(new Set<string>());
  const polledRunsRef = useRef(new Set<string>());

  const selectionCommitIdsKey = selection?.commitIds?.join(',') ?? '';
  const rawSummaryMarkdown = summaryResponse?.result?.summary?.markdown ?? '';
  const normalizedSummaryMarkdown = useMemo(
    () => normalizeSummaryMarkdown(rawSummaryMarkdown),
    [rawSummaryMarkdown],
  );
  const summaryHeadings = useMemo(
    () => extractSummaryHeadings(normalizedSummaryMarkdown),
    [normalizedSummaryMarkdown],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setSummaryResponse(null);
    setReviewResponse(null);
    setSummaryStarting(false);
    setReviewStarting(false);
    setSummaryHistoryLoading(false);
    setReviewRuns([]);
    setReviewHistoryLoading(false);
    setSummaryError(null);
    setReviewError(null);
    setSummaryCopied(false);
    refreshedReviewRunsRef.current.clear();
    polledRunsRef.current.clear();
  }, [
    repositoryId,
    selection?.baseCommitish,
    selection?.targetCommitish,
    selection?.baseMode,
    selectionCommitIdsKey,
  ]);

  useEffect(() => {
    setSummaryCopied(false);
  }, [normalizedSummaryMarkdown]);

  const updateReviewRun = useCallback((payload: CrAgentRunResponse) => {
    setReviewRuns((current) =>
      [payload, ...current.filter((entry) => entry.run.id !== payload.run.id)].sort((left, right) =>
        right.run.createdAt.localeCompare(left.run.createdAt),
      ),
    );
  }, []);

  const loadSummaryHistory = useCallback(async () => {
    if (!repositoryId || !selection) return;
    setSummaryHistoryLoading(true);
    setSummaryError(null);
    try {
      const params = new URLSearchParams(createSelectionQuery(selection));
      params.set('kind', 'summary');
      params.set('repositoryId', repositoryId);
      const response = await fetch(`/api/cr-agent/runs?${params.toString()}`);
      if (!response.ok) {
        throw new Error(await readApiError(response, '加载评估改动记录失败'));
      }
      const payload = (await response.json()) as CrAgentRunListResponse;
      if (!mountedRef.current) return;
      const latest = payload.runs[0] ?? null;
      setSummaryResponse(latest);
      if (latest?.run.status === 'failed') {
        setSummaryError(latest.result?.error ?? latest.run.error ?? '上次评估失败，请重新发起');
      }
    } catch (error) {
      if (mountedRef.current) {
        setSummaryError(error instanceof Error ? error.message : '加载评估改动记录失败');
      }
    } finally {
      if (mountedRef.current) setSummaryHistoryLoading(false);
    }
  }, [repositoryId, selection]);

  const loadReviewHistory = useCallback(async () => {
    if (!repositoryId || !selection) return;
    setReviewHistoryLoading(true);
    setReviewError(null);
    try {
      const params = new URLSearchParams(createSelectionQuery(selection));
      params.set('kind', 'review');
      params.set('repositoryId', repositoryId);
      const response = await fetch(`/api/cr-agent/runs?${params.toString()}`);
      if (!response.ok) {
        throw new Error(await readApiError(response, '加载 Review Agent 评审记录失败'));
      }
      const payload = (await response.json()) as CrAgentRunListResponse;
      if (!mountedRef.current) return;
      setReviewRuns(payload.runs);
      setReviewResponse((current) => {
        if (current) {
          return (
            payload.runs.find((entry) => entry.run.id === current.run.id) ?? payload.runs[0] ?? null
          );
        }
        return payload.runs[0] ?? null;
      });
    } catch (error) {
      if (mountedRef.current) {
        setReviewError(error instanceof Error ? error.message : '加载 Review Agent 评审记录失败');
      }
    } finally {
      if (mountedRef.current) setReviewHistoryLoading(false);
    }
  }, [repositoryId, selection]);

  useEffect(() => {
    if (reviewOpen) void loadReviewHistory();
  }, [loadReviewHistory, reviewOpen]);

  useEffect(() => {
    if (summaryOpen) void loadSummaryHistory();
  }, [loadSummaryHistory, summaryOpen]);

  const pollRun = useCallback(
    async (kind: CrAgentRunKind, runId: string) => {
      for (let attempt = 0; attempt < 900 && mountedRef.current; attempt++) {
        await delay(1000);
        const response = await fetch(`/api/cr-agent/runs/${encodeURIComponent(runId)}`);
        if (!response.ok) {
          throw new Error(await readApiError(response, '加载 Review Agent 运行结果失败'));
        }
        const payload = (await response.json()) as CrAgentRunResponse;
        if (!mountedRef.current) return;
        if (kind === 'summary') {
          setSummaryResponse(payload);
          if (payload.run.status === 'failed') {
            setSummaryError(
              payload.result?.error ?? payload.run.error ?? '本次评估失败，请重新发起',
            );
          }
        } else {
          setReviewResponse(payload);
          updateReviewRun(payload);
        }
        if (!['queued', 'running'].includes(payload.run.status)) {
          if (
            kind === 'review' &&
            payload.run.status === 'completed' &&
            !payload.result?.error &&
            !refreshedReviewRunsRef.current.has(runId)
          ) {
            refreshedReviewRunsRef.current.add(runId);
            await onReviewCompleted();
          }
          return;
        }
      }
      throw new Error('Review Agent 运行超时，请稍后查看终端日志');
    },
    [onReviewCompleted, updateReviewRun],
  );

  const startRun = useCallback(
    async (kind: CrAgentRunKind) => {
      if (!enabled || !repositoryId || !selection) return;
      const setError = kind === 'summary' ? setSummaryError : setReviewError;
      const setResponse = kind === 'summary' ? setSummaryResponse : setReviewResponse;
      const setStarting = kind === 'summary' ? setSummaryStarting : setReviewStarting;
      setError(null);
      setStarting(true);
      try {
        const response = await fetch(`/api/cr-agent/${kind}?${createSelectionQuery(selection)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ repositoryId, ignoreWhitespace }),
        });
        if (!response.ok) {
          throw new Error(
            await readApiError(
              response,
              kind === 'summary' ? '启动增量梳理失败' : '启动 Review Agent 评审失败',
            ),
          );
        }
        const payload = (await response.json()) as CrAgentRunResponse;
        setResponse(payload);
        if (kind === 'review') {
          updateReviewRun(payload);
        }
        if (payload.run.status === 'queued' || payload.run.status === 'running') {
          polledRunsRef.current.add(payload.run.id);
          void pollRun(kind, payload.run.id).catch((error) => {
            if (mountedRef.current) {
              polledRunsRef.current.delete(payload.run.id);
              setError(error instanceof Error ? error.message : 'Review Agent 运行失败');
            }
          });
        }
      } catch (error) {
        setError(error instanceof Error ? error.message : 'Review Agent 运行失败');
      } finally {
        if (mountedRef.current) setStarting(false);
      }
    },
    [enabled, ignoreWhitespace, pollRun, repositoryId, selection, updateReviewRun],
  );

  useEffect(() => {
    if (!summaryResponse) return;
    const isActive =
      summaryResponse.run.status === 'queued' || summaryResponse.run.status === 'running';
    if (!isActive || polledRunsRef.current.has(summaryResponse.run.id)) return;
    polledRunsRef.current.add(summaryResponse.run.id);
    void pollRun('summary', summaryResponse.run.id).catch((error) => {
      if (mountedRef.current) {
        polledRunsRef.current.delete(summaryResponse.run.id);
        setSummaryError(error instanceof Error ? error.message : 'Review Agent 运行失败');
      }
    });
  }, [pollRun, summaryResponse]);

  useEffect(() => {
    for (const entry of reviewRuns) {
      const isActive = entry.run.status === 'queued' || entry.run.status === 'running';
      if (!isActive || polledRunsRef.current.has(entry.run.id)) continue;
      polledRunsRef.current.add(entry.run.id);
      void pollRun('review', entry.run.id).catch((error) => {
        if (mountedRef.current) {
          polledRunsRef.current.delete(entry.run.id);
          setReviewError(error instanceof Error ? error.message : 'Review Agent 运行失败');
        }
      });
    }
  }, [pollRun, reviewRuns]);

  const summaryActive =
    summaryStarting ||
    summaryResponse?.run.status === 'queued' ||
    summaryResponse?.run.status === 'running';
  const reviewActive =
    reviewStarting ||
    reviewRuns.some((entry) => entry.run.status === 'queued' || entry.run.status === 'running');
  const latestCompletedReviewRun =
    reviewRuns.find((entry) => entry.run.status === 'completed' && entry.result?.review) ??
    (reviewResponse?.run.status === 'completed' && reviewResponse.result?.review
      ? reviewResponse
      : null);
  const reviewResult = latestCompletedReviewRun?.result?.review;

  const copySummaryMarkdown = useCallback(async () => {
    if (!normalizedSummaryMarkdown) return;
    try {
      await navigator.clipboard.writeText(normalizedSummaryMarkdown);
      setSummaryCopied(true);
      window.setTimeout(() => {
        if (mountedRef.current) setSummaryCopied(false);
      }, 1600);
    } catch {
      setSummaryCopied(false);
    }
  }, [normalizedSummaryMarkdown]);

  const scrollToSummaryHeading = useCallback((id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  if (!enabled) return null;

  return (
    <>
      <div className="flex items-center gap-2">
        <Tooltip
          placement="bottom"
          content="快速梳理本次增量的改动范围、影响面和重点 CR 方向，只做阅读评估，不会写评论。"
        >
          <button
            type="button"
            onClick={() => {
              setSummaryOpen(true);
            }}
            disabled={!repositoryId || !selection}
            className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/70 bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            title="快速梳理增量改动范围、影响面和审查重点"
          >
            {summaryActive ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : (
              <FileSearch size={14} />
            )}
            评估改动
          </button>
        </Tooltip>
        <Tooltip
          placement="bottom"
          content="主动运行 Review Agent 评审；发现方法或逻辑问题时，会评论到对应代码修改位置并提供一键修复入口。"
        >
          <button
            type="button"
            onClick={() => {
              setReviewOpen(true);
            }}
            disabled={!repositoryId || !selection}
            className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/60 bg-blue-500/10 px-3 py-1.5 text-xs font-medium text-blue-400 transition-colors hover:bg-blue-500/20 disabled:cursor-not-allowed disabled:opacity-50"
            title="主动运行 Review Agent，并把问题评论到对应代码位置"
          >
            {reviewActive ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : (
              <ShieldCheck size={14} />
            )}
            Review Agent
            {reviewResult && reviewResult.issueCount > 0 && (
              <span className="rounded-full bg-github-danger px-1.5 py-0.5 text-[10px] leading-none text-white">
                {reviewResult.issueCount}
              </span>
            )}
          </button>
        </Tooltip>
      </div>

      {summaryOpen && (
        <ModalShell
          title="评估改动"
          description="快速阅读本次增量的改动范围、影响面和 CR 重点，不会写入评论。"
          onClose={() => setSummaryOpen(false)}
        >
          <div
            className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden xl:grid-cols-[300px_minmax(0,1fr)_260px]"
            style={{ height: 'min(78vh, 860px)' }}
          >
            <aside className="h-full overflow-y-auto border-b border-github-border bg-github-bg-secondary p-4 xl:border-r xl:border-b-0">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-github-text-primary">
                  变更文件（{files.length}）
                </h3>
                <button
                  type="button"
                  onClick={() => void loadSummaryHistory()}
                  disabled={summaryHistoryLoading}
                  className="rounded p-1.5 text-github-text-secondary hover:bg-github-bg-tertiary disabled:opacity-50"
                  title="刷新评估记录"
                >
                  <RefreshCw size={14} className={summaryHistoryLoading ? 'animate-spin' : ''} />
                </button>
              </div>
              <div className="space-y-1.5">
                {files.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => {
                      onNavigateFile(file.path);
                      setSummaryOpen(false);
                    }}
                    className="w-full rounded-lg border border-transparent px-2 py-2 text-left hover:border-github-border hover:bg-github-bg-tertiary"
                  >
                    <span className="block truncate font-mono text-xs text-github-text-primary">
                      {file.path}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-github-text-muted">
                      +{file.additions} / -{file.deletions} · {file.status}
                    </span>
                  </button>
                ))}
              </div>
            </aside>
            <main className="h-full overflow-y-auto bg-github-bg-primary p-6">
              <div className="mx-auto max-w-4xl space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-github-border bg-github-bg-secondary px-4 py-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-400">
                      改动评估记录
                    </div>
                    <h3 className="mt-0.5 text-base font-semibold text-github-text-primary">
                      增量改动阅读面板
                    </h3>
                    {summaryResponse && (
                      <p className="mt-1 text-xs text-github-text-muted">
                        最近一次：{formatRunTime(summaryResponse.run.createdAt)} ·{' '}
                        {REVIEW_STATUS_LABELS[summaryResponse.run.status]}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void copySummaryMarkdown()}
                      disabled={!normalizedSummaryMarkdown || summaryActive}
                      className="inline-flex items-center gap-1.5 rounded-md border border-github-border px-3 py-1.5 text-xs font-medium text-github-text-primary hover:bg-github-bg-tertiary disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {summaryCopied ? <Check size={14} /> : <Copy size={14} />}
                      {summaryCopied ? '已复制' : '复制内容'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void loadSummaryHistory()}
                      disabled={summaryHistoryLoading}
                      className="inline-flex items-center gap-1.5 rounded-md border border-github-border px-3 py-1.5 text-xs font-medium text-github-text-primary hover:bg-github-bg-tertiary disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshCw
                        size={14}
                        className={summaryHistoryLoading ? 'animate-spin' : ''}
                      />
                      刷新记录
                    </button>
                    <button
                      type="button"
                      onClick={() => void startRun('summary')}
                      disabled={summaryActive}
                      className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshCw size={14} className={summaryActive ? 'animate-spin' : ''} />
                      {normalizedSummaryMarkdown ? '重新评估' : '发起评估'}
                    </button>
                  </div>
                </div>

                {summaryHistoryLoading && !summaryResponse && (
                  <div className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-2xl border border-github-border bg-github-bg-secondary text-github-text-secondary">
                    <LoaderCircle size={24} className="animate-spin text-blue-400" />
                    <p>正在加载上次评估结果...</p>
                  </div>
                )}
                {summaryActive && (
                  <div className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-github-border bg-github-bg-secondary text-github-text-secondary">
                    <LoaderCircle size={28} className="animate-spin text-blue-400" />
                    <p>正在分析增量、影响范围和审查重点...</p>
                  </div>
                )}
                {summaryError && (
                  <div className="rounded-lg border border-github-danger/40 bg-github-danger/10 p-3 text-sm text-github-danger">
                    {summaryError}
                  </div>
                )}
                {!summaryActive && normalizedSummaryMarkdown && (
                  <SummaryReader markdown={normalizedSummaryMarkdown} syntaxTheme={syntaxTheme} />
                )}
                {!summaryActive &&
                  !summaryHistoryLoading &&
                  !summaryError &&
                  !normalizedSummaryMarkdown && (
                    <div className="rounded-2xl border border-dashed border-github-border bg-github-bg-secondary p-8 text-center text-sm text-github-text-secondary">
                      暂无评估内容。打开面板不会自动分析，点击“发起评估”开始生成增量梳理。
                    </div>
                  )}
              </div>
            </main>
            <aside className="hidden h-full overflow-y-auto border-l border-github-border bg-github-bg-secondary p-4 xl:block">
              <div className="mb-3 flex items-center gap-2 text-github-text-primary">
                <ListTree size={16} className="text-blue-400" />
                <h3 className="text-sm font-semibold">目录</h3>
              </div>
              {summaryHeadings.length > 0 ? (
                <nav className="space-y-1" aria-label="评估改动目录">
                  {summaryHeadings.map((heading) => (
                    <button
                      key={heading.id}
                      type="button"
                      onClick={() => scrollToSummaryHeading(heading.id)}
                      className={`block w-full rounded-md px-2 py-1.5 text-left text-xs leading-5 text-github-text-secondary hover:bg-github-bg-tertiary hover:text-github-text-primary ${
                        heading.level === 1
                          ? 'font-semibold'
                          : heading.level === 2
                            ? 'pl-4'
                            : 'pl-6'
                      }`}
                    >
                      {heading.text}
                    </button>
                  ))}
                </nav>
              ) : (
                <p className="rounded-lg border border-dashed border-github-border p-3 text-xs leading-5 text-github-text-muted">
                  评估内容生成后会在这里展示章节目录，便于快速跳转。
                </p>
              )}
            </aside>
          </div>
        </ModalShell>
      )}

      {reviewOpen && (
        <ModalShell
          title="Review Agent 主动评审"
          description="打开弹窗只查看历史；只有点击“发起评审”或“重新发起”才会运行新一轮评审。"
          onClose={() => setReviewOpen(false)}
        >
          <div
            className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[340px_minmax(0,1fr)]"
            style={{ height: 'min(76vh, 820px)' }}
          >
            <aside className="min-h-0 overflow-y-auto border-b border-github-border bg-github-bg-secondary p-4 lg:border-r lg:border-b-0">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-github-text-primary">评审记录</h3>
                  <p className="mt-0.5 text-[11px] text-github-text-muted">
                    共 {reviewRuns.length} 次，仅展示当前仓库和对比分支
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadReviewHistory()}
                  disabled={reviewHistoryLoading}
                  className="rounded border border-github-border bg-github-bg-primary p-1.5 text-github-text-secondary hover:text-github-text-primary disabled:opacity-50"
                  title="刷新评审记录"
                  aria-label="刷新评审记录"
                >
                  <RefreshCw size={14} className={reviewHistoryLoading ? 'animate-spin' : ''} />
                </button>
              </div>

              {reviewHistoryLoading && reviewRuns.length === 0 && (
                <div className="flex items-center gap-2 rounded-lg border border-github-border bg-github-bg-primary p-3 text-xs text-github-text-secondary">
                  <LoaderCircle size={14} className="animate-spin text-blue-400" />
                  正在加载评审记录...
                </div>
              )}

              {!reviewHistoryLoading && reviewRuns.length === 0 && (
                <div className="rounded-lg border border-dashed border-github-border bg-github-bg-primary p-4 text-xs leading-5 text-github-text-muted">
                  暂无评审记录。打开弹窗不会自动发起任务，可在右侧手动开始首次评审。
                </div>
              )}

              <div className="space-y-2">
                {reviewRuns.map((entry, index) => {
                  const result = entry.result?.review;
                  const isSelected = reviewResponse?.run.id === entry.run.id;
                  const isActive = entry.run.status === 'queued' || entry.run.status === 'running';
                  return (
                    <button
                      key={entry.run.id}
                      type="button"
                      onClick={() => {
                        setReviewError(null);
                        setReviewResponse(entry);
                      }}
                      className={`w-full rounded-lg border p-3 text-left transition-colors ${
                        isSelected
                          ? 'border-blue-500 bg-blue-500/10'
                          : 'border-github-border bg-github-bg-primary hover:border-blue-500/50 hover:bg-github-bg-tertiary'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-github-text-primary">
                          第 {reviewRuns.length - index} 次评审
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${getReviewStatusClass(entry.run.status)}`}
                        >
                          {isActive && <LoaderCircle size={10} className="animate-spin" />}
                          {REVIEW_STATUS_LABELS[entry.run.status]}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-github-text-muted">
                        <time dateTime={entry.run.createdAt}>
                          {formatRunTime(entry.run.createdAt)}
                        </time>
                        <span>
                          {result
                            ? `${result.issueCount} 个问题`
                            : isActive
                              ? '问题数统计中'
                              : '未生成问题数'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            <main className="min-h-0 overflow-y-auto bg-github-bg-primary p-6">
              <div className="mx-auto max-w-4xl space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-blue-500/30 bg-blue-500/10 p-4">
                  <div>
                    <h3 className="font-semibold text-github-text-primary">
                      {reviewRuns.length > 0 ? '需要时重新发起评审' : '发起首次 Review Agent 评审'}
                    </h3>
                    <p className="mt-1 text-sm text-github-text-secondary">
                      新评审会基于当前仓库、当前分支和当前 Diff 范围运行，并把问题写到对应修改行。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void startRun('review')}
                    disabled={reviewActive || !repositoryId || !selection}
                    className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {reviewActive ? (
                      <LoaderCircle size={15} className="animate-spin" />
                    ) : (
                      <RefreshCw size={15} />
                    )}
                    {reviewActive ? '评审进行中' : reviewRuns.length > 0 ? '重新发起' : '发起评审'}
                  </button>
                </div>

                {reviewError && (
                  <div className="rounded-lg border border-github-danger/40 bg-github-danger/10 p-3 text-sm text-github-danger">
                    {reviewError}
                  </div>
                )}

                {!reviewResponse && !reviewHistoryLoading && (
                  <div className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-github-border bg-github-bg-secondary p-8 text-center">
                    <ShieldCheck size={34} className="text-blue-400" />
                    <div>
                      <p className="font-medium text-github-text-primary">选择左侧记录查看详情</p>
                      <p className="mt-1 text-sm text-github-text-muted">
                        如果还没有记录，可点击上方“发起评审”。
                      </p>
                    </div>
                  </div>
                )}

                {reviewResponse &&
                  (reviewResponse.run.status === 'queued' ||
                    reviewResponse.run.status === 'running') && (
                    <div className="flex min-h-64 flex-col items-center justify-center gap-3 rounded-xl border border-blue-500/30 bg-blue-500/5 text-github-text-secondary">
                      <LoaderCircle size={30} className="animate-spin text-blue-400" />
                      <p>Review Agent 正在筛选文件、加载规则并定位行级问题...</p>
                      <p className="text-xs text-github-text-muted">
                        完成后会自动把中文评论写到对应代码位置。
                      </p>
                    </div>
                  )}

                {reviewResponse?.run.status === 'failed' && (
                  <div className="rounded-xl border border-github-danger/40 bg-github-danger/10 p-4 text-sm text-github-danger">
                    <h3 className="font-semibold">本次评审失败</h3>
                    <p className="mt-2">
                      {reviewResponse.result?.error ?? reviewResponse.run.error}
                    </p>
                  </div>
                )}

                {reviewResponse?.run.status === 'cancelled' && (
                  <div className="rounded-xl border border-github-border bg-github-bg-secondary p-4 text-sm text-github-text-secondary">
                    本次评审已取消，可以点击“重新发起”运行新一轮评审。
                  </div>
                )}

                {reviewResponse?.run.status === 'completed' && reviewResponse.result?.review && (
                  <div className="space-y-5">
                    <div className="flex items-start gap-3 rounded-xl border border-blue-500/35 bg-blue-500/10 p-5">
                      {reviewResponse.result.review.issueCount > 0 ? (
                        <MessageSquareWarning size={30} className="mt-0.5 text-github-warning" />
                      ) : (
                        <ShieldCheck size={30} className="mt-0.5 text-blue-400" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold text-github-text-primary">
                            {reviewResponse.result.review.issueCount > 0
                              ? `发现 ${reviewResponse.result.review.issueCount} 个可定位问题`
                              : '未发现需要落评论的问题'}
                          </h3>
                          <span className="rounded-full border border-green-500/40 bg-green-500/10 px-2 py-0.5 text-[10px] font-medium text-green-400">
                            已结束
                          </span>
                        </div>
                        <p className="mt-2 text-sm leading-6 text-github-text-secondary">
                          {reviewResponse.result.review.summary}
                        </p>
                        <p className="mt-2 text-xs text-github-text-muted">
                          发起时间：{formatRunTime(reviewResponse.run.createdAt)}
                          {reviewResponse.run.completedAt
                            ? ` · 结束时间：${formatRunTime(reviewResponse.run.completedAt)}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    {reviewResponse.result.review.issueCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setReviewOpen(false);
                          onOpenComments();
                        }}
                        className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
                      >
                        查看 Review Agent 评论
                      </button>
                    )}
                  </div>
                )}
              </div>
            </main>
          </div>
        </ModalShell>
      )}
    </>
  );
}
