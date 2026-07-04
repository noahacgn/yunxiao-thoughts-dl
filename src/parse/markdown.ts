import path from 'node:path';
import { renderInlineText } from './inline.js';
import { toMarkdownRelativePath, toPosixPath } from './path.js';
import type {
  MarkdownWarning,
  NormalizedThoughtsAsset,
  ThoughtsInlineEntity,
  ThoughtsSection
} from '../types/thoughts.js';

export interface MarkdownRenderOptions {
  readonly currentMarkdownPath: string;
  readonly ignoreAssets?: boolean;
  readonly assetPathById?: ReadonlyMap<string, string>;
  readonly relationPathById?: ReadonlyMap<string, string>;
}

export interface MarkdownRenderResult {
  readonly markdown: string;
  readonly assets: readonly NormalizedThoughtsAsset[];
  readonly warnings: readonly MarkdownWarning[];
}

interface TextPayload {
  readonly text: string;
  readonly entities: readonly ThoughtsInlineEntity[];
}

export function renderSectionsToMarkdown(sections: readonly ThoughtsSection[], options: MarkdownRenderOptions): MarkdownRenderResult {
  const warnings: MarkdownWarning[] = [];
  const assets: NormalizedThoughtsAsset[] = [];
  const blocks: string[] = [];

  for (const [index, section] of sections.entries()) {
    const block = renderSection(section, index, options, assets, warnings);
    if (block.trim().length > 0) {
      blocks.push(block.trimEnd());
    }
  }

  return {
    markdown: blocks.length > 0 ? `${blocks.join('\n\n')}\n` : '',
    assets,
    warnings
  };
}

export function collectSectionAssets(sections: readonly ThoughtsSection[]): readonly NormalizedThoughtsAsset[] {
  const assets: NormalizedThoughtsAsset[] = [];
  for (const [index, section] of sections.entries()) {
    const type = getSectionType(section);
    if (type !== 'image' && type !== 'attachment') {
      continue;
    }
    const asset = extractAsset(section, index, type);
    if (asset !== undefined) {
      assets.push(asset);
    }
  }
  return assets;
}

function renderSection(
  section: ThoughtsSection,
  index: number,
  options: MarkdownRenderOptions,
  assets: NormalizedThoughtsAsset[],
  warnings: MarkdownWarning[]
): string {
  const type = getSectionType(section);
  switch (type) {
    case 'paragraph':
      return renderInlinePayload(getTextPayload(section));
    case 'header-one':
      return renderHeader(section, '#');
    case 'header-two':
      return renderHeader(section, '##');
    case 'header-three':
      return renderHeader(section, '###');
    case 'unordered-list-wrapper':
      return renderList(section, false);
    case 'ordered-list-wrapper':
      return renderList(section, true);
    case 'blockquote-wrapper':
      return renderBlockquote(section);
    case 'code-wrapper':
      return renderCodeBlock(section);
    case 'table':
      return renderTable(section);
    case 'image':
    case 'attachment': {
      const asset = extractAsset(section, index, type);
      if (asset === undefined) {
        return type === 'image' ? '> 资源未下载：未命名图片' : '> 资源未下载：未命名附件';
      }
      assets.push(asset);
      return renderAsset(asset, options);
    }
    case 'embed':
      return renderEmbed(section);
    case 'relation':
      return renderRelation(section, options);
    case 'hr':
      return '---';
    default:
      warnings.push({
        sectionId: getSectionId(section, index),
        type,
        message: `不支持的 Thoughts 块类型：${type}`
      });
      return `<!-- unsupported thoughts block: ${type} -->`;
  }
}

function renderHeader(section: ThoughtsSection, marker: string): string {
  const text = renderInlinePayload(getTextPayload(section));
  return text.length > 0 ? `${marker} ${text}` : '';
}

function renderList(section: ThoughtsSection, ordered: boolean): string {
  const raw = getRawValue(section);
  const items = extractListItems(raw, getTextPayload(section));
  return items
    .map((item) => ({ ...item, text: renderInlinePayload(item.payload) }))
    .filter((item) => item.text.trim().length > 0)
    .map((item) => {
      const indent = '  '.repeat(Math.max(0, item.depth));
      return `${indent}${ordered ? '1.' : '-'} ${item.text}`;
    })
    .join('\n');
}

function renderBlockquote(section: ThoughtsSection): string {
  const text = renderInlinePayload(getTextPayload(section));
  return text
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => `> ${line}`)
    .join('\n');
}

function renderCodeBlock(section: ThoughtsSection): string {
  const raw = getRawValue(section);
  const language =
    readString(section.content, 'language') ??
    readString(section.content?.data, 'language') ??
    readString(raw, 'language') ??
    readString(readRecord(raw, 'data'), 'language') ??
    'text';
  const code = readString(section.content, 'text') ?? collectPlainText(raw);
  const fence = makeCodeFence(code);
  return `${fence}${language}\n${code}\n${fence}`;
}

function renderTable(section: ThoughtsSection): string {
  const rows = extractTableRows(getRawValue(section));
  if (rows.length === 0) {
    return '';
  }
  const width = Math.max(...rows.map((row) => row.length), 1);
  const normalizedRows = rows.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? ''));
  const [header, ...body] = normalizedRows;
  if (header === undefined) {
    return '';
  }
  const headerLine = `| ${header.map(escapeTableCell).join(' | ')} |`;
  const separatorLine = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`;
  const bodyLines = body.map((row) => `| ${row.map(escapeTableCell).join(' | ')} |`);
  return [headerLine, separatorLine, ...bodyLines].join('\n');
}

function renderAsset(asset: NormalizedThoughtsAsset, options: MarkdownRenderOptions): string {
  if (options.ignoreAssets === true) {
    return `> 资源未下载：${asset.title}`;
  }
  const localPath = options.assetPathById?.get(asset.assetId);
  if (localPath === undefined) {
    return `> 资源未下载：${asset.title}`;
  }
  const relativePath = toMarkdownRelativePath(options.currentMarkdownPath, localPath);
  if (asset.kind === 'image') {
    return `![${escapeImageAlt(asset.title)}](${relativePath})`;
  }
  return `[${escapeLinkText(asset.title)}](${relativePath})`;
}

function renderEmbed(section: ThoughtsSection): string {
  const raw = getRawValue(section);
  const url = readString(raw, 'url') ?? readString(raw, 'href') ?? readString(section.content, 'url');
  const title = readString(raw, 'title') ?? readString(raw, 'name') ?? url ?? 'embed';
  return url === undefined ? title : `[${escapeLinkText(title)}](${url})`;
}

function renderRelation(section: ThoughtsSection, options: MarkdownRenderOptions): string {
  const raw = getRawValue(section);
  const targetId =
    readString(raw, 'targetId') ??
    readString(raw, 'documentId') ??
    readString(raw, 'nodeId') ??
    readString(raw, 'id') ??
    readString(section.content, 'targetId') ??
    readString(section.content, 'documentId');
  const title = readString(raw, 'title') ?? readString(raw, 'name') ?? targetId ?? 'relation';
  const targetPath = targetId === undefined ? undefined : options.relationPathById?.get(targetId);
  if (targetPath === undefined) {
    return escapeLinkText(title);
  }
  return `[${escapeLinkText(title)}](${toMarkdownRelativePath(options.currentMarkdownPath, targetPath)})`;
}

function getSectionType(section: ThoughtsSection): string {
  return section.content?.type ?? section.type ?? 'paragraph';
}

function getSectionId(section: ThoughtsSection, index: number): string {
  return section._id ?? section.id ?? `section-${index + 1}`;
}

function renderInlinePayload(payload: TextPayload): string {
  return renderInlineText(payload.text, payload.entities);
}

function getTextPayload(section: ThoughtsSection): TextPayload {
  if (typeof section.content?.text === 'string') {
    return {
      text: section.content.text,
      entities: section.content.entities ?? []
    };
  }
  const raw = getRawValue(section);
  if (isRecord(raw) && typeof raw.text === 'string') {
    return {
      text: raw.text,
      entities: Array.isArray(raw.entities) ? (raw.entities as readonly ThoughtsInlineEntity[]) : []
    };
  }
  return { text: collectPlainText(raw), entities: [] };
}

function getRawValue(section: ThoughtsSection): unknown {
  const raw = section.content?.raw;
  if (typeof raw !== 'string') {
    return raw ?? section.content?.data ?? section.content ?? section;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return '';
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return raw;
  }
}

function extractAsset(section: ThoughtsSection, index: number, type: 'image' | 'attachment'): NormalizedThoughtsAsset | undefined {
  const raw = getRawValue(section);
  const rawData = readRecord(raw, 'data');
  const contentData = readRecord(section.content, 'data');
  const sourceUrl =
    readString(raw, 'downloadUrl') ??
    readString(rawData, 'downloadUrl') ??
    readString(contentData, 'downloadUrl') ??
    readString(raw, 'url') ??
    readString(rawData, 'url') ??
    readString(contentData, 'url') ??
    readString(section.content, 'downloadUrl') ??
    readString(section.content, 'url');
  const fileName =
    readString(raw, 'fileName') ??
    readString(rawData, 'fileName') ??
    readString(contentData, 'fileName') ??
    readString(raw, 'filename') ??
    readString(rawData, 'filename') ??
    readString(raw, 'name') ??
    readString(rawData, 'name') ??
    readString(contentData, 'name') ??
    readString(section.content, 'fileName') ??
    readString(section.content, 'name');
  const mimeType =
    readString(raw, 'mimeType') ??
    readString(rawData, 'mimeType') ??
    readString(contentData, 'mimeType') ??
    readString(raw, 'contentType') ??
    readString(rawData, 'contentType') ??
    readString(section.content, 'mimeType');
  const fileKey = readString(raw, 'fileKey') ?? readString(rawData, 'fileKey') ?? readString(contentData, 'fileKey') ?? readString(section.content, 'fileKey');
  const fileSize =
    readNumber(raw, 'fileSize') ??
    readNumber(rawData, 'fileSize') ??
    readNumber(contentData, 'fileSize') ??
    readNumber(raw, 'size') ??
    readNumber(rawData, 'size') ??
    readNumber(section.content, 'fileSize');
  const title =
    fileName ??
    readString(raw, 'title') ??
    readString(rawData, 'title') ??
    readString(contentData, 'title') ??
    getUrlFileName(sourceUrl) ??
    (type === 'image' ? 'image' : 'attachment');
  if (sourceUrl === undefined && fileName === undefined) {
    return undefined;
  }
  return {
    assetId: getSectionId(section, index),
    kind: type,
    sourceUrl,
    fileName,
    fileSize,
    mimeType,
    fileKey,
    title
  };
}

function getUrlFileName(sourceUrl: string | undefined): string | undefined {
  if (sourceUrl === undefined || sourceUrl.length === 0) {
    return undefined;
  }
  try {
    const parsed = new URL(sourceUrl);
    const basename = path.posix.basename(parsed.pathname);
    return basename.length > 0 ? decodeURIComponent(basename) : undefined;
  } catch {
    return undefined;
  }
}

function extractListItems(raw: unknown, fallback: TextPayload): readonly { readonly depth: number; readonly payload: TextPayload }[] {
  const records: { depth: number; payload: TextPayload }[] = [];

  function visit(value: unknown, inheritedDepth: number): void {
    if (Array.isArray(value)) {
      for (const child of value) {
        visit(child, inheritedDepth);
      }
      return;
    }
    if (!isRecord(value)) {
      return;
    }
    const type = readString(value, 'type') ?? '';
    const depth = readNumber(value, 'depth') ?? readNumber(readRecord(value, 'data'), 'depth') ?? inheritedDepth;
    if (type.endsWith('list-item')) {
      records.push({
        depth,
        payload: {
          text: collectPlainText(value),
          entities: Array.isArray(value.entities) ? (value.entities as readonly ThoughtsInlineEntity[]) : []
        }
      });
      return;
    }
    visit(value.nodes, depth);
    visit(value.children, depth);
    visit(value.items, depth);
  }

  visit(raw, 0);
  if (records.length > 0) {
    return records;
  }
  return fallback.text.length > 0 ? [{ depth: 0, payload: fallback }] : [];
}

function extractTableRows(raw: unknown): string[][] {
  const rows: string[][] = [];

  function visit(value: unknown): void {
    if (Array.isArray(value)) {
      for (const child of value) {
        visit(child);
      }
      return;
    }
    if (!isRecord(value)) {
      return;
    }
    const type = readString(value, 'type') ?? '';
    if (type === 'table-row') {
      const cells = Array.isArray(value.children)
        ? value.children
        : Array.isArray(value.nodes)
          ? value.nodes
          : Array.isArray(value.cells)
            ? value.cells
            : [];
      rows.push(cells.map((cell) => collectPlainText(cell).replace(/\r?\n/g, '<br>')));
      return;
    }
    visit(value.nodes);
    visit(value.children);
    visit(value.rows);
  }

  visit(raw);
  return rows;
}

function collectPlainText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.map(collectPlainText).filter((part) => part.length > 0).join('\n');
  }
  if (!isRecord(value)) {
    return '';
  }
  if (typeof value.text === 'string') {
    return value.text;
  }
  if (typeof value.value === 'string') {
    return value.value;
  }
  const children = Array.isArray(value.nodes)
    ? value.nodes
    : Array.isArray(value.children)
      ? value.children
      : Array.isArray(value.content)
        ? value.content
        : undefined;
  if (children !== undefined) {
    return children.map(collectPlainText).filter((part) => part.length > 0).join('\n');
  }
  return '';
}

function escapeTableCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

function escapeImageAlt(value: string): string {
  return value.replace(/]/g, '\\]');
}

function escapeLinkText(value: string): string {
  return value.replace(/[\\[\]]/g, '\\$&');
}

function makeCodeFence(code: string): string {
  let fence = '```';
  while (code.includes(fence)) {
    fence += '`';
  }
  return fence;
}

function readRecord(value: unknown, key: string): Record<string, unknown> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const candidate = value[key];
  return isRecord(candidate) ? candidate : undefined;
}

function readString(value: unknown, key: string): string | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const candidate = value[key];
  return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined;
}

function readNumber(value: unknown, key: string): number | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const candidate = value[key];
  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function resolveAssetMarkdownPath(currentMarkdownPath: string, assetPath: string): string {
  const current = toPosixPath(currentMarkdownPath);
  const asset = toPosixPath(assetPath);
  return toMarkdownRelativePath(current, path.posix.normalize(asset));
}
