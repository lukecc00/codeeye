import type { DiffSelection, RepositoryKind, RepositoryPlatform } from './diff.js';

export type AgentRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface AgentRunRepository {
  id: string;
  name: string;
  repositoryName: string;
  platform: RepositoryPlatform;
  kind: RepositoryKind;
  path: string;
  relativePath: string;
  branch: string;
}

export type AgentRunSelection = DiffSelection;

export interface AgentRunSnapshot {
  id: string;
  threadId: string;
  parentRunId?: string;
  triggerMessageId?: string;
  sessionId?: string;
  repository: AgentRunRepository;
  selection: AgentRunSelection;
  status: AgentRunStatus;
  pid?: number;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  exitCode?: number | null;
  error?: string;
  finalMessage?: string;
  conversationClosedAt?: string;
  commentReplyWritten: boolean;
  terminalOutput: string;
}

export interface StartAgentRunRequest {
  repositoryId: string;
  threadId: string;
}

interface AgentRunOutputEvent {
  type: 'output';
  runId: string;
  data: string;
}

interface AgentRunStatusEvent {
  type: 'status';
  run: AgentRunSnapshot;
}

export type AgentRunEvent = AgentRunOutputEvent | AgentRunStatusEvent;
