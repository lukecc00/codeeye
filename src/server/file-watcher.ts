import { join, relative, resolve } from 'path';

import { type Response } from 'express';
import { simpleGit, type SimpleGit } from 'simple-git';

import { DiffMode, type WatchEvent } from '../types/watch.js';

const GIT_COMMAND_TIMEOUT_MS = 30_000;
const CHECK_IGNORE_BATCH_SIZE = 500;

interface FileWatcherConfig {
  watchPath: string;
  diffMode: DiffMode;
  debounceMs: number;
  onCacheInvalidate?: () => void;
}

interface ModeWatchConfig {
  watchPaths: string[];
  ignore: string[];
}

type WatchChangeType = 'file' | 'commit' | 'staging';
type WatchSubscription = { unsubscribe: () => Promise<void> };

const MODE_WATCH_CONFIGS: Record<DiffMode, ModeWatchConfig> = {
  [DiffMode.DEFAULT]: {
    watchPaths: ['.git'],
    ignore: ['.git/objects/**', 'node_modules/**'],
  },
  [DiffMode.WORKING]: {
    watchPaths: ['.', '.git'],
    ignore: ['.git/objects/**', 'node_modules/**'],
  },
  [DiffMode.STAGED]: {
    watchPaths: ['.git'],
    ignore: ['.git/objects/**'],
  },
  [DiffMode.DOT]: {
    watchPaths: ['.', '.git'],
    ignore: ['.git/objects/**', '.git/FETCH_HEAD', '.git/ORIG_HEAD', 'node_modules/**'],
  },
  [DiffMode.SPECIFIC]: {
    watchPaths: [], // No watching for specific commit comparisons
    ignore: [],
  },
};

export class FileWatcherService {
  private subscriptions: WatchSubscription[] = [];
  private clients: Response[] = [];
  private debounceTimer: NodeJS.Timeout | null = null;
  private pendingChangeType: WatchChangeType | null = null;
  private config: FileWatcherConfig | null = null;
  private git: SimpleGit | null = null;

  constructor() {}

  private startQueue: Promise<void> = Promise.resolve();

  /** Restarts are serialized so two quick repository switches cannot leave duplicate watchers. */
  start(
    diffMode: DiffMode,
    watchPath: string,
    debounceMs = 300,
    onCacheInvalidate?: () => void,
  ): Promise<void> {
    const next = this.startQueue
      .catch(() => undefined)
      .then(() => this.startNow(diffMode, watchPath, debounceMs, onCacheInvalidate));
    this.startQueue = next;
    return next;
  }

  private async startNow(
    diffMode: DiffMode,
    watchPath: string,
    debounceMs: number,
    onCacheInvalidate?: () => void,
  ): Promise<void> {
    this.config = { watchPath, diffMode, debounceMs, onCacheInvalidate };

    // Stop existing watchers; open pages stay connected across a restart.
    await this.stop({ keepClients: true });

    // No watching for specific commit comparisons
    if (diffMode === DiffMode.SPECIFIC) {
      console.log('🔍 File watching disabled (specific commit comparison)');
      return;
    }

    const modeConfig = MODE_WATCH_CONFIGS[diffMode];

    // Initialize git instance for .gitignore checking
    this.git = simpleGit(watchPath, { timeout: { block: GIT_COMMAND_TIMEOUT_MS } });

    try {
      await this.setupWatchers(modeConfig, watchPath);
    } catch (error) {
      console.error('❌ Failed to start file watcher:', error);
      throw error;
    }
  }

  private async setupWatchers(modeConfig: ModeWatchConfig, basePath: string): Promise<void> {
    // Loaded lazily so environments without a native @parcel/watcher binding
    // (e.g. an unsupported platform) degrade to no live reload instead of
    // failing at module load time.
    const { subscribe } = await import('@parcel/watcher');

    for (const watchPath of modeConfig.watchPaths) {
      const fullPaths =
        watchPath === '.git'
          ? await this.resolveGitDirectories(basePath)
          : [join(basePath, watchPath)];

      for (const fullPath of fullPaths) {
        try {
          let subscription: WatchSubscription | null = null;
          let disabled = false;

          const disableCurrentWatcher = async (error: Error): Promise<void> => {
            if (disabled) return;
            disabled = true;

            const message = `File watcher disabled for ${watchPath} (${fullPath}): ${error.message}`;
            console.warn(`⚠️  ${message}`);
            this.broadcast({
              type: 'error',
              diffMode: this.config?.diffMode || DiffMode.DEFAULT,
              changeType: 'file',
              timestamp: new Date().toISOString(),
              message,
            });

            if (!subscription) return;
            this.subscriptions = this.subscriptions.filter((item) => item !== subscription);
            try {
              await subscription.unsubscribe();
            } catch (unsubscribeError) {
              console.warn(
                `Error unsubscribing failed file watcher for ${fullPath}:`,
                unsubscribeError,
              );
            }
          };

          subscription = (await subscribe(
            fullPath,
            async (err, events) => {
              if (err) {
                await disableCurrentWatcher(err);
                return;
              }

              if (disabled) {
                return;
              }

              const relevantChangeTypes: WatchChangeType[] = [];
              const candidates = events.filter(
                (event) => !this.shouldIgnoreEvent(event.path, modeConfig.ignore),
              );

              if (watchPath === '.') {
                // A build can emit tens of thousands of events under ignored output dirs: check them
                // in batches with one git process each, and stop at the first non-ignored change.
                if (
                  await this.hasNonIgnoredPath(
                    candidates.map((event) => event.path),
                    basePath,
                  )
                ) {
                  this.debouncedBroadcast('file');
                }
                return;
              }

              for (const event of candidates) {
                if (watchPath === '.git') {
                  const changeType = this.getGitChangeType(
                    event.path,
                    fullPath,
                    this.config?.diffMode,
                  );
                  if (changeType) {
                    relevantChangeTypes.push(changeType);
                  }
                  continue;
                }

                relevantChangeTypes.push('file');
              }

              if (relevantChangeTypes.length > 0) {
                const changeType = relevantChangeTypes.reduce<WatchChangeType>(
                  (current, candidate) => this.preferChangeType(current, candidate),
                  'file',
                );
                this.debouncedBroadcast(changeType);
              }
            },
            {
              ignore: modeConfig.ignore,
            },
          )) as WatchSubscription;

          if (!disabled) {
            this.subscriptions.push(subscription);
          }
        } catch (error) {
          console.warn(`⚠️  Could not watch ${fullPath}:`, error);
          // Continue with other watchers even if one fails
        }
      }
    }
  }

  /** Resolve both the worktree Git directory and shared common Git directory. */
  private async resolveGitDirectories(basePath: string): Promise<string[]> {
    try {
      const git = simpleGit(basePath, { timeout: { block: GIT_COMMAND_TIMEOUT_MS } });
      const gitDir = resolve(basePath, (await git.revparse(['--git-dir'])).trim());
      const commonDir = await git
        .revparse(['--git-common-dir'])
        .then((value) => resolve(basePath, value.trim()))
        .catch(() => gitDir);
      return [...new Set([gitDir, commonDir])];
    } catch {
      return [join(basePath, '.git')];
    }
  }

  private shouldIgnoreEvent(filePath: string, ignorePatterns: string[]): boolean {
    return ignorePatterns.some((pattern) => {
      if (pattern.startsWith('!')) {
        const positivePattern = pattern.slice(1);
        return !this.matchesPattern(filePath, positivePattern);
      }
      return this.matchesPattern(filePath, pattern);
    });
  }

  private matchesPattern(filePath: string, pattern: string): boolean {
    const regex = pattern.replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*');
    return new RegExp(regex).test(filePath);
  }

  private getGitChangeType(
    filePath: string,
    gitDirectory: string,
    diffMode?: DiffMode,
  ): WatchChangeType | null {
    if (!diffMode) return null;

    const relativePath = relative(gitDirectory, filePath).replace(/\\/g, '/');
    const isCommitMetadata =
      relativePath === 'HEAD' ||
      relativePath === 'logs/HEAD' ||
      relativePath === 'packed-refs' ||
      relativePath.startsWith('logs/refs/') ||
      relativePath.startsWith('refs/heads/') ||
      relativePath.startsWith('refs/remotes/') ||
      relativePath.startsWith('worktrees/');
    if (isCommitMetadata) return 'commit';

    if (
      relativePath === 'index' &&
      (diffMode === DiffMode.WORKING || diffMode === DiffMode.STAGED)
    ) {
      return 'staging';
    }

    return null;
  }

  private preferChangeType(current: WatchChangeType, candidate: WatchChangeType): WatchChangeType {
    const priority: Record<WatchChangeType, number> = { file: 0, staging: 1, commit: 2 };
    return priority[candidate] > priority[current] ? candidate : current;
  }

  private debouncedBroadcast(changeType: WatchChangeType): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.pendingChangeType = this.pendingChangeType
      ? this.preferChangeType(this.pendingChangeType, changeType)
      : changeType;

    const debounceMs = this.config?.debounceMs || 300;
    this.debounceTimer = setTimeout(() => {
      if (this.config?.onCacheInvalidate) {
        this.config.onCacheInvalidate();
      }
      this.broadcastChange(this.pendingChangeType ?? changeType);
      this.pendingChangeType = null;
    }, debounceMs);
  }

  async stop(options: { keepClients?: boolean } = {}): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingChangeType = null;

    await Promise.all(
      this.subscriptions.map(async (subscription) => {
        try {
          await subscription.unsubscribe();
        } catch (error) {
          console.warn('Error unsubscribing from file watcher:', error);
        }
      }),
    );
    this.subscriptions = [];
    if (!options.keepClients) this.clients = [];
  }

  addClient(res: Response): void {
    this.clients.push(res);
    this.sendToClient(res, {
      type: 'connected',
      diffMode: this.config?.diffMode || DiffMode.DEFAULT,
      changeType: 'file',
      timestamp: new Date().toISOString(),
      message: `Connected to file watcher (${this.config?.diffMode} mode)`,
    });
  }

  removeClient(res: Response): void {
    const index = this.clients.indexOf(res);
    if (index > -1) {
      this.clients.splice(index, 1);
    }
  }

  broadcast(event: WatchEvent): void {
    if (this.clients.length === 0) {
      return;
    }
    this.clients.forEach((client) => {
      this.sendToClient(client, event);
    });
  }

  private broadcastChange(changeType: WatchChangeType): void {
    if (this.clients.length === 0 || !this.config) {
      return;
    }

    const event: WatchEvent = {
      type: 'reload',
      diffMode: this.config.diffMode,
      changeType,
      timestamp: new Date().toISOString(),
      message: `Changes detected in ${this.config.diffMode} mode`,
    };

    this.broadcast(event);
  }

  private sendToClient(client: Response, event: unknown): void {
    try {
      client.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch (error) {
      console.error('Failed to send event to client:', error);
      this.removeClient(client);
    }
  }

  private async hasNonIgnoredPath(filePaths: string[], basePath: string): Promise<boolean> {
    if (filePaths.length === 0) return false;
    if (!this.git) return true;

    const relativePaths = [
      ...new Set(filePaths.map((filePath) => filePath.replace(basePath + '/', ''))),
    ];
    for (let index = 0; index < relativePaths.length; index += CHECK_IGNORE_BATCH_SIZE) {
      const batch = relativePaths.slice(index, index + CHECK_IGNORE_BATCH_SIZE);
      try {
        const ignored = new Set(await this.git.checkIgnore(batch));
        if (batch.some((path) => !ignored.has(path))) return true;
      } catch {
        // Cannot tell: treat as a real change rather than missing an update.
        return true;
      }
    }
    return false;
  }
}
