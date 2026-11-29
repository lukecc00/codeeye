import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import type { AgentRunEvent, AgentRunSnapshot } from '../../types/agent';
import type { CommentThread, DiffSelection } from '../../types/diff';
import { resolveEventSourceUrl } from '../utils/eventSourceUrl';
import { AgentTerminalModal } from '../components/AgentTerminalModal';

const TERMINAL_BUFFER_LIMIT = 512 * 1024;

export interface AgentRunContextValue {
  enabled: boolean;
  getLatestRun: (threadId: string) => AgentRunSnapshot | undefined;
  isStarting: (threadId: string) => boolean;
  getError: (threadId: string) => string | undefined;
  startAgent: (thread: CommentThread) => Promise<void>;
  resolveThread: (threadId: string) => Promise<void>;
  openTerminal: (runId: string) => void;
}

const DISABLED_CONTEXT: AgentRunContextValue = {
  enabled: false,
  getLatestRun: () => undefined,
  isStarting: () => false,
  getError: () => undefined,
  startAgent: () => Promise.resolve(),
  resolveThread: () => Promise.resolve(),
  openTerminal: () => undefined,
};

export const AgentRunContext = createContext<AgentRunContextValue>(DISABLED_CONTEXT);

interface AgentRunProviderProps {
  enabled: boolean;
  repositoryId?: string;
  selection: DiffSelection | null;
  children: ReactNode;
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

async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: unknown };
    if (typeof payload.error === 'string' && payload.error.trim()) return payload.error;
  } catch {
    // Use fallback below.
  }
  return fallback;
}

function isActiveRun(run: AgentRunSnapshot): boolean {
  return run.status === 'queued' || run.status === 'running';
}

export function AgentRunProvider({
  enabled,
  repositoryId,
  selection,
  children,
}: AgentRunProviderProps) {
  const [runsById, setRunsById] = useState<Record<string, AgentRunSnapshot>>({});
  const [startingThreads, setStartingThreads] = useState<Set<string>>(new Set());
  const [errorsByThread, setErrorsByThread] = useState<Record<string, string>>({});
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const eventSourcesRef = useRef(new Map<string, EventSource>());

  const updateRun = useCallback((run: AgentRunSnapshot) => {
    setRunsById((previous) => ({ ...previous, [run.id]: run }));
  }, []);

  const closeSubscription = useCallback((runId: string) => {
    eventSourcesRef.current.get(runId)?.close();
    eventSourcesRef.current.delete(runId);
  }, []);

  const subscribeToRun = useCallback(
    (run: AgentRunSnapshot) => {
      if (!isActiveRun(run) || eventSourcesRef.current.has(run.id)) return;
      const source = new EventSource(resolveEventSourceUrl(`/api/agent-runs/${run.id}/events`));
      eventSourcesRef.current.set(run.id, source);

      source.addEventListener('snapshot', (rawEvent) => {
        const event = rawEvent as MessageEvent<string>;
        updateRun(JSON.parse(event.data) as AgentRunSnapshot);
      });
      source.addEventListener('output', (rawEvent) => {
        const event = rawEvent as MessageEvent<string>;
        const payload = JSON.parse(event.data) as AgentRunEvent;
        if (payload.type !== 'output') return;
        setRunsById((previous) => {
          const current = previous[payload.runId];
          if (!current) return previous;
          return {
            ...previous,
            [payload.runId]: {
              ...current,
              terminalOutput: `${current.terminalOutput}${payload.data}`.slice(
                -TERMINAL_BUFFER_LIMIT,
              ),
            },
          };
        });
      });
      source.addEventListener('status', (rawEvent) => {
        const event = rawEvent as MessageEvent<string>;
        const payload = JSON.parse(event.data) as AgentRunEvent;
        if (payload.type !== 'status') return;
        updateRun(payload.run);
        if (!isActiveRun(payload.run)) closeSubscription(payload.run.id);
      });
    },
    [closeSubscription, updateRun],
  );

  useEffect(() => {
    const eventSources = eventSourcesRef.current;
    for (const source of eventSources.values()) source.close();
    eventSources.clear();
    setRunsById({});
    setErrorsByThread({});
    setSelectedRunId(null);

    if (!enabled || !repositoryId || !selection) return;

    let cancelled = false;
    const loadRuns = async () => {
      const response = await fetch(
        `/api/agent-runs?repositoryId=${encodeURIComponent(repositoryId)}&${createSelectionQuery(selection)}`,
      );
      if (!response.ok) throw new Error(await readApiError(response, '加载 Agent 运行记录失败'));
      const payload = (await response.json()) as { runs?: AgentRunSnapshot[] };
      if (cancelled) return;
      const nextRuns = Object.fromEntries((payload.runs ?? []).map((run) => [run.id, run]));
      setRunsById(nextRuns);
      for (const run of payload.runs ?? []) subscribeToRun(run);
    };
    void loadRuns().catch((error) => {
      if (!cancelled) console.error('Failed to load agent runs:', error);
    });

    return () => {
      cancelled = true;
      for (const source of eventSources.values()) source.close();
      eventSources.clear();
    };
  }, [enabled, repositoryId, selection, subscribeToRun]);

  const getLatestRun = useCallback(
    (threadId: string) =>
      Object.values(runsById)
        .filter((run) => run.threadId === threadId)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0],
    [runsById],
  );

  const startAgent = useCallback(
    async (thread: CommentThread) => {
      if (!enabled || !repositoryId || !selection) return;
      setStartingThreads((previous) => new Set(previous).add(thread.id));
      setErrorsByThread((previous) => {
        const next = { ...previous };
        delete next[thread.id];
        return next;
      });
      try {
        const response = await fetch(`/api/agent-runs?${createSelectionQuery(selection)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ repositoryId, threadId: thread.id }),
        });
        if (!response.ok) throw new Error(await readApiError(response, '启动 Agent 失败'));
        const run = (await response.json()) as AgentRunSnapshot;
        updateRun(run);
        subscribeToRun(run);
      } catch (error) {
        setErrorsByThread((previous) => ({
          ...previous,
          [thread.id]: error instanceof Error ? error.message : '启动 Agent 失败',
        }));
      } finally {
        setStartingThreads((previous) => {
          const next = new Set(previous);
          next.delete(thread.id);
          return next;
        });
      }
    },
    [enabled, repositoryId, selection, subscribeToRun, updateRun],
  );

  const stopAgent = useCallback(
    async (runId: string) => {
      const response = await fetch(`/api/agent-runs/${runId}/stop`, { method: 'POST' });
      if (!response.ok) throw new Error(await readApiError(response, '停止 Agent 失败'));
      updateRun((await response.json()) as AgentRunSnapshot);
    },
    [updateRun],
  );

  const resolveThread = useCallback(
    async (threadId: string) => {
      if (!enabled || !repositoryId || !selection) return;
      setErrorsByThread((previous) => {
        const next = { ...previous };
        delete next[threadId];
        return next;
      });

      const params = new URLSearchParams(createSelectionQuery(selection));
      params.set('repositoryId', repositoryId);
      const response = await fetch(
        `/api/comments/${encodeURIComponent(threadId)}?${params.toString()}`,
        { method: 'DELETE' },
      );
      if (!response.ok) {
        const message = await readApiError(response, '解决评论线程失败');
        setErrorsByThread((previous) => ({ ...previous, [threadId]: message }));
        throw new Error(message);
      }
    },
    [enabled, repositoryId, selection],
  );

  const contextValue = useMemo<AgentRunContextValue>(
    () => ({
      enabled,
      getLatestRun,
      isStarting: (threadId) => startingThreads.has(threadId),
      getError: (threadId) => errorsByThread[threadId],
      startAgent,
      resolveThread,
      openTerminal: setSelectedRunId,
    }),
    [enabled, errorsByThread, getLatestRun, resolveThread, startAgent, startingThreads],
  );
  const selectedRun = selectedRunId ? runsById[selectedRunId] : undefined;

  return (
    <AgentRunContext.Provider value={contextValue}>
      {children}
      {selectedRun && (
        <AgentTerminalModal
          run={selectedRun}
          onClose={() => setSelectedRunId(null)}
          onStop={stopAgent}
        />
      )}
    </AgentRunContext.Provider>
  );
}

export function useAgentRuns(): AgentRunContextValue {
  return useContext(AgentRunContext);
}
