import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { sanitizePathPart } from '../parse/path.js';
import type { NormalizedThoughtsAsset } from '../types/thoughts.js';

export interface PlannedAssetDownload {
  readonly asset: NormalizedThoughtsAsset;
  readonly relativePath: string;
  readonly absolutePath: string;
}

export interface AssetDownloadFailure {
  readonly assetId: string;
  readonly title: string;
  readonly message: string;
}

export interface AssetDownloadOptions {
  readonly fetchImpl?: typeof fetch;
  readonly retry: number;
  readonly limiter?: TaskLimiter;
}

export type TaskLimiter = <T>(task: () => Promise<T>) => Promise<T>;

const mimeExtensions = new Map<string, string>([
  ['application/gzip', '.gz'],
  ['application/json', '.json'],
  ['application/msword', '.doc'],
  ['application/pdf', '.pdf'],
  ['application/vnd.ms-excel', '.xls'],
  ['application/vnd.ms-powerpoint', '.ppt'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', '.pptx'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xlsx'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  ['application/x-yaml', '.yaml'],
  ['application/zip', '.zip'],
  ['image/gif', '.gif'],
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/svg+xml', '.svg'],
  ['image/webp', '.webp'],
  ['text/csv', '.csv'],
  ['text/markdown', '.md'],
  ['text/plain', '.txt'],
  ['text/x-python', '.py'],
  ['text/xml', '.xml']
]);

export function createConcurrencyLimiter(concurrency: number): TaskLimiter {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error('并发数必须是正整数。');
  }
  let active = 0;
  const queue: Array<() => void> = [];

  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= concurrency) {
      await new Promise<void>((resolve) => {
        queue.push(resolve);
      });
    }
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      queue.shift()?.();
    }
  };
}

export async function runLimited<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<readonly R[]> {
  const limiter = createConcurrencyLimiter(concurrency);
  return Promise.all(items.map((item, index) => limiter(() => worker(item, index))));
}

export function planAssetDownloads(
  assets: readonly NormalizedThoughtsAsset[],
  relativeAssetDir: string,
  absoluteOutputDir: string
): readonly PlannedAssetDownload[] {
  const usedNames = new Set<string>();
  return assets.map((asset, index) => {
    const fileName = makeAssetFileName(asset, index + 1, usedNames);
    const relativePath = path.join(relativeAssetDir, fileName);
    return {
      asset,
      relativePath,
      absolutePath: path.join(absoluteOutputDir, relativePath)
    };
  });
}

export function makeAssetFileName(asset: NormalizedThoughtsAsset, index: number, usedNames: Set<string> = new Set()): string {
  const prefix = String(index).padStart(4, '0');
  const rawBase = asset.fileName ?? getUrlBasename(asset.sourceUrl) ?? asset.title ?? asset.assetId;
  const extension = inferExtension(rawBase, asset.sourceUrl, asset.mimeType);
  const rawStem = stripExtension(rawBase);
  const safeStem = sanitizePathPart(rawStem, asset.assetId);
  let candidate = `${prefix}-${safeStem}${extension}`;
  let duplicateIndex = 2;
  while (usedNames.has(candidate.toLocaleLowerCase())) {
    candidate = `${prefix}-${safeStem}-${duplicateIndex}${extension}`;
    duplicateIndex += 1;
  }
  usedNames.add(candidate.toLocaleLowerCase());
  return candidate;
}

export async function downloadAssetPlans(
  plans: readonly PlannedAssetDownload[],
  options: AssetDownloadOptions
): Promise<readonly AssetDownloadFailure[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const limiter = options.limiter ?? createConcurrencyLimiter(1);
  const failures = await Promise.all(
    plans.map((plan) =>
      limiter(async () => {
        try {
          await downloadSingleAsset(plan, fetchImpl, options.retry);
          return undefined;
        } catch (error) {
          return {
            assetId: plan.asset.assetId,
            title: plan.asset.title,
            message: summarizeAssetError(error, plan.asset.title)
          };
        }
      })
    )
  );
  return failures.filter((failure): failure is AssetDownloadFailure => failure !== undefined);
}

async function downloadSingleAsset(plan: PlannedAssetDownload, fetchImpl: typeof fetch, retry: number): Promise<void> {
  const sourceUrl = plan.asset.sourceUrl;
  if (sourceUrl === undefined || sourceUrl.length === 0) {
    throw new Error('资源缺少 downloadUrl。');
  }
  await withRetry(retry, async () => {
    await mkdir(path.dirname(plan.absolutePath), { recursive: true });
    const response = await fetchImpl(sourceUrl);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    if (response.body === null) {
      throw new Error('响应没有可读取的 body。');
    }
    const temporaryPath = `${plan.absolutePath}.tmp-${process.pid}-${Date.now()}`;
    try {
      await pipeline(Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>), createWriteStream(temporaryPath));
      await rename(temporaryPath, plan.absolutePath);
    } catch (error) {
      await rm(temporaryPath, { force: true }).catch(() => undefined);
      throw error;
    }
  });
}

async function withRetry(retry: number, task: () => Promise<void>): Promise<void> {
  const attempts = Math.max(1, retry + 1);
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await task();
      return;
    } catch (error) {
      lastError = error;
      if (attempt === attempts) {
        break;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function summarizeAssetError(error: unknown, title: string): string {
  const detail = error instanceof Error ? error.message : String(error);
  return `资源下载失败：${title}，${redactUrl(detail)}`;
}

function redactUrl(value: string): string {
  return value.replace(/https?:\/\/\S+/g, '[redacted-url]');
}

function inferExtension(fileName: string, sourceUrl: string | undefined, mimeType: string | undefined): string {
  const fileExtension = path.extname(fileName);
  if (fileExtension.length > 0) {
    return fileExtension;
  }
  const urlBaseName = getUrlBasename(sourceUrl);
  if (urlBaseName !== undefined) {
    const urlExtension = path.extname(urlBaseName);
    if (urlExtension.length > 0) {
      return urlExtension;
    }
  }
  if (mimeType !== undefined) {
    const extension = mimeExtensions.get(mimeType.toLowerCase());
    if (extension !== undefined) {
      return extension;
    }
  }
  return '.bin';
}

function stripExtension(fileName: string): string {
  const extension = path.extname(fileName);
  return extension.length > 0 ? fileName.slice(0, -extension.length) : fileName;
}

function getUrlBasename(sourceUrl: string | undefined): string | undefined {
  if (sourceUrl === undefined || sourceUrl.length === 0) {
    return undefined;
  }
  try {
    const parsed = new URL(sourceUrl);
    const baseName = path.posix.basename(parsed.pathname);
    return baseName.length > 0 ? decodeURIComponent(baseName) : undefined;
  } catch {
    return undefined;
  }
}
