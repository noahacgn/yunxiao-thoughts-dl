import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface CompletedDocumentProgress {
  readonly markdownPath: string;
  readonly assetCount: number;
  readonly warningCount: number;
  readonly completedAt: string;
}

export interface FailedDocumentProgress {
  readonly markdownPath: string;
  readonly error: string;
  readonly failedAt: string;
}

export interface DownloadProgressState {
  readonly version: 1;
  readonly updatedAt: string;
  readonly completed: Record<string, CompletedDocumentProgress>;
  readonly failures: Record<string, FailedDocumentProgress>;
}

export function createEmptyProgressState(): DownloadProgressState {
  return {
    version: 1,
    updatedAt: new Date(0).toISOString(),
    completed: {},
    failures: {}
  };
}

export async function loadProgress(progressPath: string): Promise<DownloadProgressState> {
  try {
    const text = await readFile(progressPath, 'utf8');
    const parsed = JSON.parse(text) as Partial<DownloadProgressState>;
    if (parsed.version !== 1 || parsed.completed === undefined || parsed.failures === undefined) {
      throw new Error('progress.json 格式不兼容。');
    }
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date(0).toISOString(),
      completed: parsed.completed,
      failures: parsed.failures
    };
  } catch (error) {
    if (isFileMissingError(error)) {
      return createEmptyProgressState();
    }
    throw error;
  }
}

export async function saveProgress(progressPath: string, state: DownloadProgressState): Promise<void> {
  const updatedState: DownloadProgressState = {
    ...state,
    updatedAt: new Date().toISOString()
  };
  await mkdir(path.dirname(progressPath), { recursive: true });
  const temporaryPath = `${progressPath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporaryPath, `${JSON.stringify(updatedState, null, 2)}\n`, 'utf8');
  await rename(temporaryPath, progressPath);
}

export function markDocumentCompleted(
  state: DownloadProgressState,
  nodeId: string,
  progress: Omit<CompletedDocumentProgress, 'completedAt'>
): void {
  state.completed[nodeId] = {
    ...progress,
    completedAt: new Date().toISOString()
  };
  delete state.failures[nodeId];
}

export function markDocumentFailed(
  state: DownloadProgressState,
  nodeId: string,
  progress: Omit<FailedDocumentProgress, 'failedAt'>
): void {
  state.failures[nodeId] = {
    markdownPath: progress.markdownPath,
    error: sanitizeProgressError(progress.error),
    failedAt: new Date().toISOString()
  };
  delete state.completed[nodeId];
}

export function sanitizeProgressError(error: string): string {
  return error
    .replace(/login_aliyunid_ticket=[^;\s]+/g, 'login_aliyunid_ticket=[redacted]')
    .replace(/TEAMBITION_SESSIONID=[^;\s]+/g, 'TEAMBITION_SESSIONID=[redacted]')
    .replace(/https?:\/\/\S+/g, '[redacted-url]')
    .replace(/\b(Signature|token|X-Amz-Signature)=([^&\s]+)/gi, '$1=[redacted]');
}

function isFileMissingError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
