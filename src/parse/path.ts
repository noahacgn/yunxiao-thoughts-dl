import path from 'node:path';
import type { ThoughtsNode } from '../types/thoughts.js';

export type ThoughtsUrlKind = 'workspace' | 'document' | 'folder' | 'file';

export interface ParsedThoughtsUrl {
  readonly kind: ThoughtsUrlKind;
  readonly workspaceId: string;
  readonly documentId?: string;
  readonly folderId?: string;
  readonly fileId?: string;
}

export interface PlannedDocument {
  readonly node: ThoughtsNode;
  readonly nodeId: string;
  readonly documentId: string;
  readonly title: string;
  readonly markdownPath: string;
  readonly assetDir: string;
}

export interface WorkspacePathPlan {
  readonly documents: readonly PlannedDocument[];
  readonly documentPathByNodeId: ReadonlyMap<string, string>;
  readonly documentPathByDocumentId: ReadonlyMap<string, string>;
}

const reservedWindowsNames = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9'
]);

export function parseThoughtsUrl(input: string): ParsedThoughtsUrl {
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error('URL 无效，请提供 thoughts.aliyun.com 的知识库、文档、文件夹或文件 URL。');
  }

  if (parsed.hostname !== 'thoughts.aliyun.com') {
    throw new Error('URL 域名必须是 thoughts.aliyun.com。');
  }

  const pathSegments = parsed.pathname.split('/').filter(Boolean);
  const hashSegments = parsed.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const segments = pathSegments.length > 0 ? pathSegments : hashSegments;
  const queryWorkspaceId = parsed.searchParams.get('workspaceId') ?? undefined;

  if (segments[0] === 'workspaces' && segments[1] !== undefined) {
    const workspaceId = segments[1];
    const childKind = segments[2];
    const childId = segments[3];
    if (childKind === 'docs' && childId !== undefined) {
      return { kind: 'document', workspaceId, documentId: childId };
    }
    if (childKind === 'folders' && childId !== undefined) {
      return { kind: 'folder', workspaceId, folderId: childId };
    }
    if (childKind === 'files' && childId !== undefined) {
      return { kind: 'file', workspaceId, fileId: childId };
    }
    return { kind: 'workspace', workspaceId };
  }

  if (queryWorkspaceId !== undefined && queryWorkspaceId.length > 0) {
    if (segments[0] === 'docs' && segments[1] !== undefined) {
      return { kind: 'document', workspaceId: queryWorkspaceId, documentId: segments[1] };
    }
    if (segments[0] === 'folders' && segments[1] !== undefined) {
      return { kind: 'folder', workspaceId: queryWorkspaceId, folderId: segments[1] };
    }
    if (segments[0] === 'files' && segments[1] !== undefined) {
      return { kind: 'file', workspaceId: queryWorkspaceId, fileId: segments[1] };
    }
  }

  throw new Error('URL 中缺少 workspaceId。首版请使用 /workspaces/{workspaceId} 或携带 workspaceId 查询参数的 URL。');
}

export function getNodeId(node: ThoughtsNode): string {
  const id = node._nodeId ?? node.nodeId ?? node._id ?? node.id ?? node.documentId ?? node.fileId;
  if (id === undefined || id.length === 0) {
    throw new Error('目录节点缺少可识别 ID。');
  }
  return id;
}

export function getDocumentId(node: ThoughtsNode): string {
  const id = node.documentId ?? node._id ?? node.id ?? node._nodeId ?? node.nodeId;
  if (id === undefined || id.length === 0) {
    throw new Error('文档节点缺少可识别 documentId。');
  }
  return id;
}

export function getNodeTitle(node: ThoughtsNode): string {
  return node.title ?? node.name ?? getNodeId(node);
}

export function sanitizePathPart(input: string, fallback: string): string {
  const cleaned = Array.from(input.normalize('NFC'))
    .map((character) => (isIllegalPathCharacter(character) ? ' ' : character))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  const value = cleaned.length > 0 ? cleaned : fallback;
  const upper = value.toUpperCase();
  return reservedWindowsNames.has(upper) ? `${value}-node` : value;
}

export function makeUniquePathPart(rawName: string, usedNames: Set<string>): string {
  const extension = path.extname(rawName);
  const baseName = extension.length > 0 ? rawName.slice(0, -extension.length) : rawName;
  let candidate = rawName;
  let index = 2;
  while (usedNames.has(candidate.toLocaleLowerCase())) {
    candidate = `${baseName}-${index}${extension}`;
    index += 1;
  }
  usedNames.add(candidate.toLocaleLowerCase());
  return candidate;
}

function reservePathPart(rawName: string, usedNames: Set<string>): void {
  usedNames.add(rawName.toLocaleLowerCase());
}

function isIllegalPathCharacter(character: string): boolean {
  return /[<>:"/\\|?*]/.test(character) || character.charCodeAt(0) < 32;
}

export function toMarkdownRelativePath(fromMarkdownPath: string, toPath: string): string {
  const fromDir = path.posix.dirname(toPosixPath(fromMarkdownPath));
  const relative = path.posix.relative(fromDir, toPosixPath(toPath));
  if (relative.length === 0) {
    return './index.md';
  }
  return relative.startsWith('.') ? relative : `./${relative}`;
}

export function toPosixPath(value: string): string {
  return value.split(path.sep).join('/');
}

export function buildWorkspacePathPlan(nodes: readonly ThoughtsNode[]): WorkspacePathPlan {
  const documents: PlannedDocument[] = [];
  const documentPathByNodeId = new Map<string, string>();
  const documentPathByDocumentId = new Map<string, string>();

  function walk(siblings: readonly ThoughtsNode[], parentParts: readonly string[]): void {
    const usedNames = new Set<string>();
    const ordered = [...siblings].sort((left, right) => (left.pos ?? 0) - (right.pos ?? 0));
    for (const node of ordered) {
      const nodeId = getNodeId(node);
      const title = getNodeTitle(node);
      const safeTitle = sanitizePathPart(title, nodeId);
      const children = node.children ?? [];
      const type = node.type ?? 'document';

      if (type === 'folder') {
        const folderName = makeUniquePathPart(safeTitle, usedNames);
        reservePathPart(`${folderName}.md`, usedNames);
        walk(children, [...parentParts, folderName]);
        continue;
      }

      if (type === 'document') {
        const documentId = getDocumentId(node);
        if (children.length > 0) {
          const folderName = makeUniquePathPart(safeTitle, usedNames);
          reservePathPart(`${folderName}.md`, usedNames);
          const markdownPath = path.join(...parentParts, folderName, 'index.md');
          const assetDir = path.join(...parentParts, folderName, 'assets', documentId);
          documents.push({ node, nodeId, documentId, title, markdownPath, assetDir });
          documentPathByNodeId.set(nodeId, markdownPath);
          documentPathByDocumentId.set(documentId, markdownPath);
          walk(children, [...parentParts, folderName]);
        } else {
          const fileName = makeUniquePathPart(`${safeTitle}.md`, usedNames);
          reservePathPart(fileName.slice(0, -path.extname(fileName).length), usedNames);
          const markdownPath = path.join(...parentParts, fileName);
          const assetDir = path.join(...parentParts, 'assets', documentId);
          documents.push({ node, nodeId, documentId, title, markdownPath, assetDir });
          documentPathByNodeId.set(nodeId, markdownPath);
          documentPathByDocumentId.set(documentId, markdownPath);
        }
      }
    }
  }

  walk(nodes, []);
  return { documents, documentPathByNodeId, documentPathByDocumentId };
}
