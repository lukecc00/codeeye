import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { AgentRunSnapshot, AgentRunStatus } from '../../types/agent';
import '@xterm/xterm/css/xterm.css';

interface AgentTerminalModalProps {
  run: AgentRunSnapshot;
  onClose: () => void;
  onStop: (runId: string) => Promise<void>;
}

const STATUS_LABELS: Record<AgentRunStatus, string> = {
  queued: '等待中',
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已停止',
};

export function AgentTerminalModal({ run, onClose, onStop }: AgentTerminalModalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const previousOutputRef = useRef('');
  const [stopError, setStopError] = useState<string | null>(null);
  const [isStopping, setIsStopping] = useState(false);
  const isActive = run.status === 'queued' || run.status === 'running';

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const terminal = new Terminal({
      convertEol: true,
      cursorBlink: false,
      disableStdin: true,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      fontSize: 13,
      scrollback: 10_000,
      theme: {
        background: '#0d1117',
        foreground: '#c9d1d9',
        cursor: '#58a6ff',
        selectionBackground: '#264f78',
      },
    });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(container);
    terminalRef.current = terminal;
    requestAnimationFrame(() => fitAddon.fit());
    const handleResize = () => fitAddon.fit();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      terminal.dispose();
      terminalRef.current = null;
      previousOutputRef.current = '';
    };
  }, [run.id]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    const previous = previousOutputRef.current;
    if (run.terminalOutput.startsWith(previous)) {
      terminal.write(run.terminalOutput.slice(previous.length));
    } else if (run.terminalOutput !== previous) {
      terminal.reset();
      terminal.write(run.terminalOutput);
    }
    previousOutputRef.current = run.terminalOutput;
  }, [run.terminalOutput]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleStop = async () => {
    setIsStopping(true);
    setStopError(null);
    try {
      await onStop(run.id);
    } catch (error) {
      setStopError(error instanceof Error ? error.message : '停止 Agent 失败');
    } finally {
      setIsStopping(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Agent 运行终端"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex h-[82vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-github-border bg-github-bg-secondary shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-github-border px-4 py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-github-text-primary">Agent 运行终端</h2>
              <span className="rounded-full border border-github-border bg-github-bg-tertiary px-2 py-0.5 text-xs text-github-text-secondary">
                {STATUS_LABELS[run.status]}
              </span>
              <span className="rounded-full border border-github-border px-2 py-0.5 text-[11px] text-github-text-muted">
                只读
              </span>
            </div>
            <p className="mt-1 truncate text-xs text-github-text-secondary">
              {run.repository.repositoryName} · {run.repository.relativePath} ·{' '}
              {run.repository.branch}
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-github-text-muted">运行 ID：{run.id}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {isActive && (
              <button
                type="button"
                onClick={() => void handleStop()}
                disabled={isStopping}
                className="inline-flex items-center gap-1.5 rounded border border-github-danger/60 px-3 py-1.5 text-xs text-github-danger hover:bg-github-danger/10 disabled:opacity-60"
              >
                <Square size={12} fill="currentColor" />
                {isStopping ? '正在停止...' : '停止 Agent'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1.5 text-github-text-secondary hover:bg-github-bg-tertiary hover:text-github-text-primary"
              aria-label="关闭 Agent 终端"
            >
              <X size={18} />
            </button>
          </div>
        </div>
        {stopError && (
          <div className="border-b border-github-danger/30 bg-github-danger/10 px-4 py-2 text-xs text-github-danger">
            {stopError}
          </div>
        )}
        <div className="min-h-0 flex-1 bg-[#0d1117] p-2">
          <div ref={containerRef} className="h-full w-full" data-testid="agent-terminal" />
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-github-border px-4 py-2 text-xs text-github-text-secondary">
          <span>过程输出仅显示在这里，不会写入评论。</span>
          {run.completedAt && (
            <span>结束时间：{new Date(run.completedAt).toLocaleString('zh-CN')}</span>
          )}
        </div>
      </div>
    </div>
  );
}
