import { randomUUID } from 'crypto';
import { chmod, mkdir, readFile, readdir, rename, writeFile } from 'fs/promises';
import { join, resolve } from 'path';

import type { AgentRunSelection, AgentRunSnapshot } from '../types/agent.js';
import type { CrAgentRunKind, CrAgentRunResponse, CrAgentRunResult } from '../types/cr-agent.js';

const STORE_VERSION = 1;
const INTERRUPTED_RUN_MESSAGE = 'CodeEye 服务已重启，本次运行未完成，请重新发起。';

interface StoredCrAgentRun {
  version: typeof STORE_VERSION;
  kind: CrAgentRunKind;
  response: CrAgentRunResponse;
}

interface CrAgentRunFilter {
  kind: CrAgentRunKind;
  repositoryId?: string;
  selection?: AgentRunSelection;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isRunKind(value: unknown): value is CrAgentRunKind {
  return value === 'summary' || value === 'review';
}

function parseStoredRun(value: unknown): StoredCrAgentRun | undefined {
  if (!isRecord(value) || value.version !== STORE_VERSION || !isRunKind(value.kind)) {
    return undefined;
  }
  if (!isRecord(value.response) || !isRecord(value.response.run)) return undefined;

  const run = value.response.run;
  if (
    typeof run.id !== 'string' ||
    typeof run.threadId !== 'string' ||
    typeof run.status !== 'string' ||
    typeof run.createdAt !== 'string' ||
    !isRecord(run.repository) ||
    typeof run.repository.id !== 'string' ||
    !isRecord(run.selection) ||
    typeof run.selection.baseCommitish !== 'string' ||
    typeof run.selection.targetCommitish !== 'string'
  ) {
    return undefined;
  }

  return value as unknown as StoredCrAgentRun;
}

function cloneResponse(response: CrAgentRunResponse): CrAgentRunResponse {
  return {
    run: {
      ...response.run,
      repository: { ...response.run.repository },
      selection: { ...response.run.selection },
    },
    ...(response.result
      ? {
          result: {
            ...response.result,
            ...(response.result.summary ? { summary: { ...response.result.summary } } : {}),
            ...(response.result.review
              ? {
                  review: {
                    ...response.result.review,
                    threadIds: [...response.result.review.threadIds],
                  },
                }
              : {}),
          },
        }
      : {}),
  };
}

function isActiveRun(run: AgentRunSnapshot): boolean {
  return run.status === 'queued' || run.status === 'running';
}

function interruptedResult(kind: CrAgentRunKind): CrAgentRunResult {
  return { kind, error: INTERRUPTED_RUN_MESSAGE };
}

function markInterrupted(record: StoredCrAgentRun): StoredCrAgentRun {
  if (!isActiveRun(record.response.run)) return record;

  const completedAt = new Date().toISOString();
  return {
    ...record,
    response: {
      run: {
        ...record.response.run,
        status: 'failed',
        completedAt,
        exitCode: null,
        error: INTERRUPTED_RUN_MESSAGE,
        finalMessage: INTERRUPTED_RUN_MESSAGE,
        terminalOutput: [record.response.run.terminalOutput, INTERRUPTED_RUN_MESSAGE]
          .filter(Boolean)
          .join('\n'),
      },
      result: interruptedResult(record.kind),
    },
  };
}

function selectionsEqual(left: AgentRunSelection, right: AgentRunSelection): boolean {
  return (
    left.baseCommitish === right.baseCommitish &&
    left.targetCommitish === right.targetCommitish &&
    left.baseMode === right.baseMode &&
    (left.commitIds ?? []).join(',') === (right.commitIds ?? []).join(',')
  );
}

export class CrAgentRunStore {
  private readonly directory: string;
  private readonly records = new Map<string, StoredCrAgentRun>();
  private writeQueue = Promise.resolve();

  constructor(directory: string) {
    this.directory = resolve(directory);
  }

  async load(): Promise<void> {
    await this.ensureDirectory();
    const entries = await readdir(this.directory, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        const parsed = parseStoredRun(
          JSON.parse(await readFile(join(this.directory, entry.name), 'utf8')),
        );
        if (!parsed) continue;
        const restored = markInterrupted(parsed);
        this.records.set(restored.response.run.id, restored);
        if (restored !== parsed) await this.persist(restored);
      } catch {
        // Ignore incomplete or corrupted history entries instead of breaking CodeEye startup.
      }
    }
  }

  async save(kind: CrAgentRunKind, response: CrAgentRunResponse): Promise<CrAgentRunResponse> {
    const next: StoredCrAgentRun = {
      version: STORE_VERSION,
      kind,
      response: cloneResponse(response),
    };
    const existing = this.records.get(response.run.id);
    if (existing && !isActiveRun(existing.response.run) && isActiveRun(response.run)) {
      return cloneResponse(existing.response);
    }

    this.records.set(response.run.id, next);
    await this.persist(next);
    return cloneResponse(next.response);
  }

  get(runId: string): { kind: CrAgentRunKind; response: CrAgentRunResponse } | undefined {
    const record = this.records.get(runId);
    return record ? { kind: record.kind, response: cloneResponse(record.response) } : undefined;
  }

  list(filter: CrAgentRunFilter): CrAgentRunResponse[] {
    return [...this.records.values()]
      .filter((record) => record.kind === filter.kind)
      .filter(
        (record) =>
          !filter.repositoryId || record.response.run.repository.id === filter.repositoryId,
      )
      .filter(
        (record) =>
          !filter.selection || selectionsEqual(record.response.run.selection, filter.selection),
      )
      .sort((left, right) =>
        right.response.run.createdAt.localeCompare(left.response.run.createdAt),
      )
      .map((record) => cloneResponse(record.response));
  }

  private async ensureDirectory(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await chmod(this.directory, 0o700);
  }

  private persist(record: StoredCrAgentRun): Promise<void> {
    const operation = this.writeQueue
      .catch(() => undefined)
      .then(async () => {
        await this.ensureDirectory();
        const path = join(this.directory, `${record.response.run.id}.json`);
        const temporaryPath = `${path}.${randomUUID()}.tmp`;
        await writeFile(temporaryPath, `${JSON.stringify(record, null, 2)}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        });
        await rename(temporaryPath, path);
      });
    this.writeQueue = operation;
    return operation;
  }
}
