import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SingleBar } from 'cli-progress';
import { ThoughtsApiClient, ThoughtsApiError } from '../api/thoughts.js';
import {
  createConcurrencyLimiter,
  downloadAssetPlans,
  planAssetDownloads,
  runLimited
} from './assets.js';
import { collectSectionAssets, renderSectionsToMarkdown } from '../parse/markdown.js';
import {
  buildWorkspacePathPlan,
  parseThoughtsUrl,
  sanitizePathPart,
  toMarkdownRelativePath,
  type PlannedDocument
} from '../parse/path.js';
import {
  loadProgress,
  markDocumentCompleted,
  markDocumentFailed,
  saveProgress,
  sanitizeProgressError,
  type DownloadProgressState
} from '../state/progress.js';
import type { RunDownloadOptions, RunDownloadResult } from '../index.js';
import type { ThoughtsNode, ThoughtsWorkspace } from '../types/thoughts.js';

interface DocumentProcessResult {
  readonly status: 'completed' | 'failed' | 'skipped';
}

export async function downloadWorkspace(options: RunDownloadOptions): Promise<RunDownloadResult> {
  const parsedUrl = parseThoughtsUrl(options.url);
  const apiClient = new ThoughtsApiClient({
    ticket: options.ticket,
    cookie: options.cookie,
    fetchImpl: options.fetchImpl
  });
  const workspace = await apiClient.getWorkspace(parsedUrl.workspaceId);
  const tree = await apiClient.getDocumentTree(parsedUrl.workspaceId);
  const workspaceName = getWorkspaceName(workspace, parsedUrl.workspaceId);
  const outputDir = path.resolve(options.distDir, sanitizePathPart(workspaceName, parsedUrl.workspaceId));
  await mkdir(outputDir, { recursive: true });

  const plan = buildWorkspacePathPlan(tree);
  const progressPath = path.join(outputDir, 'progress.json');
  const progress = await loadProgress(progressPath);
  const assetLimiter = createConcurrencyLimiter(options.resourceConcurrency);
  let progressWrite = Promise.resolve();

  const progressBar = createProgressBar(options.progress === true, plan.documents.length);
  const relationPathById = new Map<string, string>([
    ...plan.documentPathByNodeId.entries(),
    ...plan.documentPathByDocumentId.entries()
  ]);

  let processResult: readonly DocumentProcessResult[];
  try {
    processResult = await runLimited(plan.documents, options.concurrency, async (document) => {
      const result = await processDocument({
        apiClient,
        assetLimiter,
        document,
        outputDir,
        progress,
        relationPathById,
        options,
        workspaceId: parsedUrl.workspaceId
      });
      progressWrite = progressWrite.then(async () => {
        if (result.status === 'completed') {
          markDocumentCompleted(progress, document.nodeId, {
            markdownPath: document.markdownPath,
            assetCount: result.assetCount,
            warningCount: result.warningCount
          });
        } else if (result.status === 'failed') {
          markDocumentFailed(progress, document.nodeId, {
            markdownPath: document.markdownPath,
            error: result.error
          });
        }
        await saveProgress(progressPath, progress);
      });
      await progressWrite;
      progressBar?.increment();
      return { status: result.status } satisfies DocumentProcessResult;
    });
  } finally {
    progressBar?.stop();
  }
  await writeWorkspaceIndex(outputDir, workspace, tree, plan.documentPathByNodeId);

  return {
    workspaceId: parsedUrl.workspaceId,
    outputDir,
    completed: processResult.filter((result) => result.status === 'completed').length,
    failed: processResult.filter((result) => result.status === 'failed').length,
    skipped: processResult.filter((result) => result.status === 'skipped').length
  };
}

async function processDocument(input: {
  readonly apiClient: ThoughtsApiClient;
  readonly assetLimiter: ReturnType<typeof createConcurrencyLimiter>;
  readonly document: PlannedDocument;
  readonly outputDir: string;
  readonly progress: DownloadProgressState;
  readonly relationPathById: ReadonlyMap<string, string>;
  readonly options: RunDownloadOptions;
  readonly workspaceId: string;
}): Promise<
  | { readonly status: 'completed'; readonly assetCount: number; readonly warningCount: number }
  | { readonly status: 'failed'; readonly error: string }
  | { readonly status: 'skipped' }
> {
  const absoluteMarkdownPath = path.join(input.outputDir, input.document.markdownPath);
  if (input.progress.completed[input.document.nodeId] !== undefined && (await fileExists(absoluteMarkdownPath))) {
    return { status: 'skipped' };
  }

  try {
    const sections = await input.apiClient.getDocumentSections(input.workspaceId, input.document.documentId);
    const assets = input.options.ignoreAssets ? [] : collectSectionAssets(sections);
    const plannedAssets = planAssetDownloads(assets, input.document.assetDir, input.outputDir);
    const assetPathById = new Map(plannedAssets.map((asset) => [asset.asset.assetId, asset.relativePath]));

    if (!input.options.ignoreAssets) {
      const failures = await downloadAssetPlans(plannedAssets, {
        limiter: input.assetLimiter,
        retry: input.options.retry,
        fetchImpl: input.options.fetchImpl
      });
      if (failures.length > 0) {
        throw new Error(failures.map((failure) => failure.message).join('; '));
      }
    }

    const rendered = renderSectionsToMarkdown(sections, {
      currentMarkdownPath: input.document.markdownPath,
      ignoreAssets: input.options.ignoreAssets,
      assetPathById,
      relationPathById: input.relationPathById
    });
    await mkdir(path.dirname(absoluteMarkdownPath), { recursive: true });
    await writeFile(absoluteMarkdownPath, rendered.markdown, 'utf8');
    return {
      status: 'completed',
      assetCount: rendered.assets.length,
      warningCount: rendered.warnings.length
    };
  } catch (error) {
    if (error instanceof ThoughtsApiError && error.status === 401) {
      throw error;
    }
    return {
      status: 'failed',
      error: sanitizeProgressError(error instanceof Error ? error.message : String(error))
    };
  }
}

function createProgressBar(enabled: boolean, total: number): SingleBar | undefined {
  if (!enabled || total === 0) {
    return undefined;
  }
  const progressBar = new SingleBar({
    clearOnComplete: true,
    hideCursor: true,
    format: '下载文档 [{bar}] {value}/{total}'
  });
  progressBar.start(total, 0);
  return progressBar;
}

async function writeWorkspaceIndex(
  outputDir: string,
  workspace: ThoughtsWorkspace,
  tree: readonly ThoughtsNode[],
  documentPathByNodeId: ReadonlyMap<string, string>
): Promise<void> {
  const title = getWorkspaceName(workspace, 'workspace');
  const lines = [`# ${title}`, ''];
  if (workspace.description !== undefined && workspace.description.length > 0) {
    lines.push(workspace.description, '');
  }
  lines.push(...renderTreeIndex(tree, documentPathByNodeId, 'index.md', 0));
  await writeFile(path.join(outputDir, 'index.md'), `${lines.join('\n')}\n`, 'utf8');
}

function renderTreeIndex(
  nodes: readonly ThoughtsNode[],
  documentPathByNodeId: ReadonlyMap<string, string>,
  fromMarkdownPath: string,
  depth: number
): readonly string[] {
  const lines: string[] = [];
  const ordered = [...nodes].sort((left, right) => (left.pos ?? 0) - (right.pos ?? 0));
  for (const node of ordered) {
    const title = node.title ?? node.name ?? node._nodeId ?? node._id ?? '未命名';
    const nodeId = node._nodeId ?? node.nodeId ?? node._id ?? node.id;
    const indent = '  '.repeat(depth);
    if (node.type === 'document' && nodeId !== undefined) {
      const documentPath = documentPathByNodeId.get(nodeId);
      if (documentPath !== undefined) {
        lines.push(`${indent}- [${escapeIndexText(title)}](${toMarkdownRelativePath(fromMarkdownPath, documentPath)})`);
      }
    } else if (node.type === 'folder') {
      lines.push(`${indent}- ${escapeIndexText(title)}`);
    }
    if (node.children !== undefined && node.children.length > 0) {
      lines.push(...renderTreeIndex(node.children, documentPathByNodeId, fromMarkdownPath, depth + 1));
    }
  }
  return lines;
}

function getWorkspaceName(workspace: ThoughtsWorkspace, fallback: string): string {
  return workspace.name ?? workspace.title ?? workspace._id ?? workspace.id ?? fallback;
}

function escapeIndexText(value: string): string {
  return value.replace(/[\\[\]]/g, '\\$&');
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}
