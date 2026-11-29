import '@testing-library/jest-dom';
import { vi } from 'vitest';
import { Agent, setGlobalDispatcher } from 'undici';

// Disable keep-alive for tests to prevent ECONNRESET errors
// Use pipelining=0 instead of keepAlive=false for this version of undici
setGlobalDispatcher(new Agent({ pipelining: 0 }));

// Mock fetch globally for component tests, but not for server integration tests
if (!process.env.VITEST_SERVER_TEST) {
  global.fetch = vi.fn();
}

// Mock console.error to suppress error logs during tests
global.console.error = vi.fn();

// Mock window.getComputedStyle
Object.defineProperty(window, 'getComputedStyle', {
  value: () => ({
    getPropertyValue: () => '',
  }),
});

// Global test utilities
export const mockFetch = (response: any, revisionsResponse?: any, repositoriesResponse?: any) => {
  (global.fetch as any).mockImplementation((url: string) => {
    if (url.includes('/api/repositories')) {
      return Promise.resolve({
        ok: true,
        json: async () =>
          repositoriesResponse ?? {
            currentRepositoryId: 'test-repository',
            repositories: [
              {
                id: 'test-repository',
                name: 'test-worktree',
                repositoryName: 'test-repository',
                platform: 'other',
                kind: 'worktree',
                path: '/workspace/test-worktree',
                relativePath: 'worktrees/test-worktree',
                currentBranch: 'test-branch',
              },
            ],
          },
      });
    }
    // Handle /api/revisions endpoint
    if (url.includes('/api/revisions')) {
      return Promise.resolve({
        ok: revisionsResponse !== null,
        json: async () =>
          revisionsResponse ?? {
            specialOptions: [],
            branches: [],
            commits: [],
          },
      });
    }
    // Default: /api/diff and others
    return Promise.resolve({
      ok: true,
      json: async () => response,
      blob: async () => ({ size: 1024 }),
    });
  });
};

export const mockFetchError = (error: string) => {
  (global.fetch as any).mockRejectedValue(new Error(error));
};
