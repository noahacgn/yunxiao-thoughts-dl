import { downloadWorkspace } from './download/workspace.js';

export interface RunDownloadOptions {
  readonly url: string;
  readonly ticket?: string;
  readonly cookie?: string;
  readonly distDir: string;
  readonly ignoreAssets: boolean;
  readonly concurrency: number;
  readonly resourceConcurrency: number;
  readonly retry: number;
  readonly progress?: boolean;
  readonly fetchImpl?: typeof fetch;
}

export interface RunDownloadResult {
  readonly workspaceId: string;
  readonly outputDir: string;
  readonly completed: number;
  readonly failed: number;
  readonly skipped: number;
}

export async function runDownload(options: RunDownloadOptions): Promise<RunDownloadResult> {
  return downloadWorkspace(options);
}
