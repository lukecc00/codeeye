import { execFile } from 'child_process';
import { mkdtemp, readFile, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

import { describe, expect, it } from 'vitest';

import {
  buildOcrPreviewArgs,
  buildOcrReviewArgs,
  OpenCodeReviewService,
  parseOpenCodeReviewOutput,
} from './open-code-review.js';

const execFileAsync = promisify(execFile);

async function git(repositoryPath: string, args: string[], env?: Record<string, string>) {
  const result = await execFileAsync('git', args, {
    cwd: repositoryPath,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
  return result.stdout.trim();
}

describe('buildOcrPreviewArgs', () => {
  it('uses range mode for commit comparisons', () => {
    expect(
      buildOcrPreviewArgs('/repo', {
        baseCommitish: 'abc1234',
        targetCommitish: 'def5678',
        baseMode: 'merge-base',
      }),
    ).toEqual(['delegate', 'preview', '--repo', '/repo', '--from', 'abc1234', '--to', 'def5678']);
  });

  it.each(['.', 'working', 'staged'])('uses workspace mode for %s', (targetCommitish) => {
    expect(
      buildOcrPreviewArgs('/repo', {
        baseCommitish: 'abc1234',
        targetCommitish,
      }),
    ).toEqual(['delegate', 'preview', '--repo', '/repo']);
  });
});

describe('buildOcrReviewArgs', () => {
  it('runs a structured range review for commit comparisons', () => {
    expect(
      buildOcrReviewArgs('/repo', {
        baseCommitish: 'abc1234',
        targetCommitish: 'def5678',
      }),
    ).toEqual([
      'review',
      '--repo',
      '/repo',
      '--format',
      'json',
      '--audience',
      'agent',
      '--background',
      expect.stringContaining('简体中文'),
      '--from',
      'abc1234',
      '--to',
      'def5678',
    ]);
  });

  it.each(['.', 'working', 'staged'])('runs a workspace review for %s', (targetCommitish) => {
    expect(
      buildOcrReviewArgs('/repo', {
        baseCommitish: 'abc1234',
        targetCommitish,
      }),
    ).toEqual([
      'review',
      '--repo',
      '/repo',
      '--format',
      'json',
      '--audience',
      'agent',
      '--background',
      expect.stringContaining('不允许输出英文句子'),
    ]);
  });
});

describe('parseOpenCodeReviewOutput', () => {
  it('reads native structured findings and model metadata', () => {
    expect(
      parseOpenCodeReviewOutput(
        JSON.stringify({
          status: 'complete',
          llm: { model: 'gpt-5.6-sol' },
          message: 'Review complete',
          project_summary: 'Summary',
          session_id: 'session-1',
          summary: { files_reviewed: 2, total_tokens: 123, elapsed: '2s' },
          comments: [
            {
              path: 'Sample.kt',
              content: 'Nullable crash',
              start_line: 3,
              end_line: 3,
              severity: 'medium',
            },
          ],
        }),
      ),
    ).toEqual({
      status: 'complete',
      message: 'Review complete',
      projectSummary: 'Summary',
      sessionId: 'session-1',
      model: 'gpt-5.6-sol',
      comments: [
        {
          path: 'Sample.kt',
          content: 'Nullable crash',
          start_line: 3,
          end_line: 3,
          severity: 'medium',
        },
      ],
      filesReviewed: 2,
      totalTokens: 123,
      elapsed: '2s',
    });
  });

  it('rejects non-JSON output', () => {
    expect(() => parseOpenCodeReviewOutput('not-json')).toThrow('OpenCodeReview 未返回有效 JSON');
  });
});

describe('OpenCodeReviewService.prepareRunContext', () => {
  it('creates an isolated base-to-worktree snapshot without changing the real index', async () => {
    const repositoryPath = await mkdtemp(join(tmpdir(), 'difit-ocr-repo-'));
    const snapshotDirectory = await mkdtemp(join(tmpdir(), 'difit-ocr-snapshots-'));
    await git(repositoryPath, ['init', '-q']);
    await git(repositoryPath, ['config', 'user.email', 'test@example.com']);
    await git(repositoryPath, ['config', 'user.name', 'Test User']);
    await writeFile(join(repositoryPath, 'Sample.kt'), 'fun title() = "safe"\n');
    await git(repositoryPath, ['add', 'Sample.kt']);
    await git(repositoryPath, ['commit', '-q', '-m', 'initial']);
    const baseCommitish = await git(repositoryPath, ['rev-parse', 'HEAD']);

    await writeFile(join(repositoryPath, 'Sample.kt'), 'fun title() = unsafeCall()\n');
    const statusBefore = await git(repositoryPath, ['status', '--short']);
    const service = new OpenCodeReviewService({ snapshotDirectory });
    const context = await service.prepareRunContext(
      repositoryPath,
      { baseCommitish, targetCommitish: '.' },
      [
        {
          path: 'Sample.kt',
          status: 'modified',
          additions: 1,
          deletions: 1,
          chunks: [],
        },
      ],
    );

    expect(context.selection.baseCommitish).toBe(baseCommitish);
    expect(context.selection.targetCommitish).not.toBe('.');
    expect(
      await git(
        repositoryPath,
        ['show', `${context.selection.targetCommitish}:Sample.kt`],
        context.env,
      ),
    ).toBe('fun title() = unsafeCall()');
    expect(await git(repositoryPath, ['status', '--short'])).toBe(statusBefore);
    expect(await readFile(join(repositoryPath, 'Sample.kt'), 'utf8')).toBe(
      'fun title() = unsafeCall()\n',
    );

    await context.cleanup?.();
  });
});
