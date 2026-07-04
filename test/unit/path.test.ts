import { describe, expect, it } from 'vitest';
import {
  buildWorkspacePathPlan,
  parseThoughtsUrl,
  sanitizePathPart,
  toMarkdownRelativePath
} from '../../src/parse/path.js';
import type { ThoughtsNode } from '../../src/types/thoughts.js';

describe('parseThoughtsUrl', () => {
  it('parses workspace URL', () => {
    expect(parseThoughtsUrl('https://thoughts.aliyun.com/workspaces/ws-1?tab=tree#anchor')).toEqual({
      kind: 'workspace',
      workspaceId: 'ws-1'
    });
  });

  it('parses document, folder and file URLs under workspace', () => {
    expect(parseThoughtsUrl('https://thoughts.aliyun.com/workspaces/ws-1/docs/doc-1')).toMatchObject({
      kind: 'document',
      workspaceId: 'ws-1',
      documentId: 'doc-1'
    });
    expect(parseThoughtsUrl('https://thoughts.aliyun.com/workspaces/ws-1/folders/folder-1')).toMatchObject({
      kind: 'folder',
      folderId: 'folder-1'
    });
    expect(parseThoughtsUrl('https://thoughts.aliyun.com/workspaces/ws-1/files/file-1')).toMatchObject({
      kind: 'file',
      fileId: 'file-1'
    });
  });

  it('parses compact document URL with workspaceId query', () => {
    expect(parseThoughtsUrl('https://thoughts.aliyun.com/docs/doc-1?workspaceId=ws-1')).toEqual({
      kind: 'document',
      workspaceId: 'ws-1',
      documentId: 'doc-1'
    });
  });

  it('rejects invalid or unsupported URLs', () => {
    expect(() => parseThoughtsUrl('not a url')).toThrow('URL 无效');
    expect(() => parseThoughtsUrl('https://example.com/workspaces/ws-1')).toThrow('thoughts.aliyun.com');
    expect(() => parseThoughtsUrl('https://thoughts.aliyun.com/docs/doc-1')).toThrow('workspaceId');
  });
});

describe('path planning', () => {
  it('sanitizes Windows path parts without removing Chinese text', () => {
    expect(sanitizePathPart('  介绍:云效/知识库*  ', 'fallback')).toBe('介绍 云效 知识库');
    expect(sanitizePathPart('CON', 'fallback')).toBe('CON-node');
    expect(sanitizePathPart('   ', 'fallback')).toBe('fallback');
  });

  it('deduplicates sibling names and writes parent documents to index.md', () => {
    const tree: ThoughtsNode[] = [
      {
        _id: 'doc-a',
        _nodeId: 'node-a',
        type: 'document',
        title: '指南',
        pos: 1,
        children: [{ _id: 'doc-child', _nodeId: 'node-child', type: 'document', title: '安装', pos: 1 }]
      },
      { _id: 'doc-b', _nodeId: 'node-b', type: 'document', title: '指南', pos: 2 },
      {
        _id: 'folder-a',
        _nodeId: 'folder-a',
        type: 'folder',
        title: '资料',
        pos: 3,
        children: [
          { _id: 'doc-c', _nodeId: 'node-c', type: 'document', title: '安装', pos: 1 },
          { _id: 'doc-d', _nodeId: 'node-d', type: 'document', title: '安装', pos: 2 }
        ]
      }
    ];

    const plan = buildWorkspacePathPlan(tree);

    expect(plan.documents.map((document) => document.markdownPath)).toEqual([
      '指南\\index.md',
      '指南\\安装.md',
      '指南-2.md',
      '资料\\安装.md',
      '资料\\安装-2.md'
    ]);
    expect(plan.documentPathByNodeId.get('node-a')).toBe('指南\\index.md');
    expect(plan.documentPathByDocumentId.get('doc-child')).toBe('指南\\安装.md');
  });

  it('creates POSIX relative Markdown links', () => {
    expect(toMarkdownRelativePath('指南\\index.md', '指南\\安装.md')).toBe('./安装.md');
    expect(toMarkdownRelativePath('资料\\安装.md', '指南\\index.md')).toBe('../指南/index.md');
  });
});
