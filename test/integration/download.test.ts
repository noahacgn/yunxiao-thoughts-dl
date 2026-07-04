import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runDownload } from '../../src/index.js';

const server = setupServer();
const tempDirs: string[] = [];

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});

afterEach(async () => {
  server.resetHandlers();
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

afterAll(() => {
  server.close();
});

describe('runDownload integration', () => {
  it('downloads a workspace into Markdown, assets, index and progress', async () => {
    const tempDir = await createTempDir();
    let secondPageSeen = false;
    server.use(
      http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId', ({ request }) => {
        expect(request.headers.get('cookie')).toBe('login_aliyunid_ticket=ticket');
        return HttpResponse.json({ result: { _id: 'ws-1', name: '示例知识库', description: '描述' } });
      }),
      http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId/documentTree', () =>
        HttpResponse.json({
          result: [
            { _id: 'doc-1', _nodeId: 'node-1', type: 'document', title: '入门', pos: 1 },
            { _id: 'doc-2', _nodeId: 'node-2', type: 'document', title: '进阶', pos: 2 }
          ]
        })
      ),
      http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId/documents/doc-1/sections', () =>
        HttpResponse.json({
          result: [
            { _id: 'p1', pos: 1, content: { type: 'paragraph', text: '第一篇' } },
            {
              _id: 'img1',
              pos: 2,
              content: {
                type: 'image',
                raw: {
                  downloadUrl: 'https://assets.example.com/image.png?Signature=abc',
                  fileName: 'image.png',
                  mimeType: 'image/png'
                }
              }
            },
            { _id: 'rel1', pos: 3, content: { type: 'relation', raw: { documentId: 'doc-2', title: '进阶' } } }
          ]
        })
      ),
      http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId/documents/doc-2/sections', ({ request }) => {
        const url = new URL(request.url);
        if (url.searchParams.get('pageToken') === 'next') {
          secondPageSeen = true;
          return HttpResponse.json({ result: [{ _id: 'p3', pos: 2, content: { type: 'paragraph', text: '第二页' } }] });
        }
        return HttpResponse.json({
          nextPageToken: 'next',
          result: [{ _id: 'p2', pos: 1, content: { type: 'paragraph', text: '第一页' } }]
        });
      }),
      http.get('https://assets.example.com/image.png', () => new HttpResponse('image-bytes'))
    );

    const result = await runDownload({
      url: 'https://thoughts.aliyun.com/workspaces/ws-1',
      ticket: 'ticket',
      distDir: tempDir,
      ignoreAssets: false,
      concurrency: 2,
      resourceConcurrency: 1,
      retry: 0,
      progress: false
    });

    const introMarkdown = await readFile(path.join(result.outputDir, '入门.md'), 'utf8');
    const advancedMarkdown = await readFile(path.join(result.outputDir, '进阶.md'), 'utf8');
    const indexMarkdown = await readFile(path.join(result.outputDir, 'index.md'), 'utf8');
    const progressText = await readFile(path.join(result.outputDir, 'progress.json'), 'utf8');
    const assetText = await readFile(path.join(result.outputDir, 'assets', 'doc-1', '0001-image.png'), 'utf8');

    expect(result).toMatchObject({ completed: 2, failed: 0, skipped: 0, workspaceId: 'ws-1' });
    expect(secondPageSeen).toBe(true);
    expect(introMarkdown).toContain('第一篇');
    expect(introMarkdown).toContain('![image.png](./assets/doc-1/0001-image.png)');
    expect(introMarkdown).toContain('[进阶](./进阶.md)');
    expect(introMarkdown).not.toContain('Signature=');
    expect(advancedMarkdown).toContain('第一页');
    expect(advancedMarkdown).toContain('第二页');
    expect(indexMarkdown).toContain('# 示例知识库');
    expect(indexMarkdown).toContain('[入门](./入门.md)');
    expect(progressText).not.toContain('ticket');
    expect(progressText).not.toContain('Signature=');
    expect(assetText).toBe('image-bytes');
  });

  it('records failed documents and resumes by skipping completed Markdown files', async () => {
    const tempDir = await createTempDir();
    let assetShouldFail = true;
    let secondDocumentSectionCalls = 0;
    installResumeHandlers(() => assetShouldFail, () => {
      secondDocumentSectionCalls += 1;
    });

    const firstRun = await runDownload({
      url: 'https://thoughts.aliyun.com/workspaces/ws-1',
      ticket: 'ticket',
      distDir: tempDir,
      ignoreAssets: false,
      concurrency: 2,
      resourceConcurrency: 1,
      retry: 0,
      progress: false
    });
    expect(firstRun).toMatchObject({ completed: 1, failed: 1, skipped: 0 });
    const firstProgress = await readFile(path.join(firstRun.outputDir, 'progress.json'), 'utf8');
    expect(firstProgress).toContain('HTTP 500');
    expect(firstProgress).not.toContain('Signature=');

    assetShouldFail = false;
    const secondRun = await runDownload({
      url: 'https://thoughts.aliyun.com/workspaces/ws-1',
      ticket: 'ticket',
      distDir: tempDir,
      ignoreAssets: false,
      concurrency: 2,
      resourceConcurrency: 1,
      retry: 0,
      progress: false
    });

    expect(secondRun).toMatchObject({ completed: 1, failed: 0, skipped: 1 });
    expect(secondDocumentSectionCalls).toBe(1);
    const finalProgress = await readFile(path.join(secondRun.outputDir, 'progress.json'), 'utf8');
    expect(finalProgress).not.toContain('"failures": {\n    "node-1"');
  });

  it('continues when one document returns 404 sections', async () => {
    const tempDir = await createTempDir();
    server.use(
      http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId', () =>
        HttpResponse.json({ result: { _id: 'ws-1', name: '示例知识库' } })
      ),
      http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId/documentTree', () =>
        HttpResponse.json({
          result: [
            { _id: 'missing', _nodeId: 'node-missing', type: 'document', title: '丢失', pos: 1 },
            { _id: 'ok', _nodeId: 'node-ok', type: 'document', title: '正常', pos: 2 }
          ]
        })
      ),
      http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId/documents/missing/sections', () =>
        HttpResponse.json({ errorCode: 404012, message: 'missing' }, { status: 404 })
      ),
      http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId/documents/ok/sections', () =>
        HttpResponse.json({ result: [{ _id: 'p', content: { type: 'paragraph', text: 'ok' } }] })
      )
    );

    const result = await runDownload({
      url: 'https://thoughts.aliyun.com/workspaces/ws-1',
      ticket: 'ticket',
      distDir: tempDir,
      ignoreAssets: true,
      concurrency: 2,
      resourceConcurrency: 1,
      retry: 0,
      progress: false
    });

    expect(result).toMatchObject({ completed: 1, failed: 1, skipped: 0 });
    await expect(readFile(path.join(result.outputDir, '正常.md'), 'utf8')).resolves.toContain('ok');
    await expect(readFile(path.join(result.outputDir, 'progress.json'), 'utf8')).resolves.toContain('文档不存在');
  });
});

async function createTempDir(): Promise<string> {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'thoughts-download-'));
  tempDirs.push(tempDir);
  return tempDir;
}

function installResumeHandlers(assetShouldFail: () => boolean, onSecondDocumentSections: () => void): void {
  server.use(
    http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId', () =>
      HttpResponse.json({ result: { _id: 'ws-1', name: '示例知识库' } })
    ),
    http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId/documentTree', () =>
      HttpResponse.json({
        result: [
          { _id: 'doc-1', _nodeId: 'node-1', type: 'document', title: '需要重试', pos: 1 },
          { _id: 'doc-2', _nodeId: 'node-2', type: 'document', title: '已完成', pos: 2 }
        ]
      })
    ),
    http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId/documents/doc-1/sections', () =>
      HttpResponse.json({
        result: [
          {
            _id: 'img',
            content: {
              type: 'image',
              raw: {
                downloadUrl: 'https://assets.example.com/retry.png?Signature=abc',
                fileName: 'retry.png'
              }
            }
          }
        ]
      })
    ),
    http.get('https://thoughts.aliyun.com/api/workspaces/:workspaceId/documents/doc-2/sections', () => {
      onSecondDocumentSections();
      return HttpResponse.json({ result: [{ _id: 'p', content: { type: 'paragraph', text: 'done' } }] });
    }),
    http.get('https://assets.example.com/retry.png', () =>
      assetShouldFail() ? new HttpResponse('fail', { status: 500 }) : new HttpResponse('ok')
    )
  );
}
