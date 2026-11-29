import type { AgentRunSnapshot } from './agent.js';

export type CrAgentRunKind = 'summary' | 'review';

interface CrAgentSummaryResult {
  markdown: string;
}

interface CrAgentReviewResult {
  summary: string;
  issueCount: number;
  threadIds: string[];
}

export interface CrAgentRunResult {
  kind: CrAgentRunKind;
  summary?: CrAgentSummaryResult;
  review?: CrAgentReviewResult;
  error?: string;
}

export interface CrAgentRunResponse {
  run: AgentRunSnapshot;
  result?: CrAgentRunResult;
}

export interface CrAgentRunListResponse {
  runs: CrAgentRunResponse[];
}

export interface StartCrAgentRunRequest {
  repositoryId: string;
  ignoreWhitespace?: boolean;
}

export interface CrAgentFinding {
  path: string;
  content: string;
  suggestion_code?: string;
  existing_code?: string;
  start_line: number;
  end_line: number;
  category?:
    | 'bug'
    | 'security'
    | 'performance'
    | 'maintainability'
    | 'test'
    | 'style'
    | 'documentation'
    | 'other';
  severity?: 'critical' | 'high' | 'medium' | 'low';
}

export interface CrAgentReviewOutput {
  summary?: string;
  comments: CrAgentFinding[];
}
