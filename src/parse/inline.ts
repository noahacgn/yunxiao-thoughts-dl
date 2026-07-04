import type { ThoughtsInlineEntity } from '../types/thoughts.js';

interface NormalizedEntity {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly url?: string;
}

const ignoredEntityPrefixes = ['COLOR_', 'BACKGROUND_'];
const supportedEntityTypes = new Set(['LINK', 'BOLD', 'ITALIC', 'STRIKETHROUGH', 'CODE']);

export function renderInlineText(text: string, entities: readonly ThoughtsInlineEntity[] = []): string {
  if (text.length === 0) {
    return '';
  }

  const normalized = normalizeEntities(text, entities);
  if (normalized.length === 0) {
    return escapeMarkdownText(text);
  }

  const boundaries = new Set<number>([0, text.length]);
  for (const entity of normalized) {
    boundaries.add(entity.start);
    boundaries.add(entity.end);
  }
  const points = [...boundaries].sort((left, right) => left - right);
  const segments: string[] = [];

  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index] ?? 0;
    const end = points[index + 1] ?? text.length;
    if (start >= end) {
      continue;
    }
    const segmentText = text.slice(start, end);
    const active = normalized.filter((entity) => entity.start <= start && entity.end >= end);
    segments.push(renderInlineSegment(segmentText, active));
  }

  return segments.join('');
}

function normalizeEntities(text: string, entities: readonly ThoughtsInlineEntity[]): NormalizedEntity[] {
  const normalized: NormalizedEntity[] = [];
  for (const entity of entities) {
    const rawType = entity.type?.toUpperCase();
    if (rawType === undefined) {
      continue;
    }
    if (rawType === 'UNDERLINE' || ignoredEntityPrefixes.some((prefix) => rawType.startsWith(prefix))) {
      continue;
    }
    if (!supportedEntityTypes.has(rawType)) {
      continue;
    }

    const start = entity.offset ?? entity.start;
    const end = entity.end ?? (entity.offset !== undefined && entity.length !== undefined ? entity.offset + entity.length : undefined);
    if (start === undefined || end === undefined) {
      continue;
    }
    const boundedStart = Math.max(0, Math.min(text.length, Math.trunc(start)));
    const boundedEnd = Math.max(0, Math.min(text.length, Math.trunc(end)));
    if (boundedStart >= boundedEnd) {
      continue;
    }
    const urlValue = entity.url ?? entity.href ?? readString(entity.data, 'url') ?? readString(entity.data, 'href');
    normalized.push({ type: rawType, start: boundedStart, end: boundedEnd, url: urlValue });
  }
  return normalized.sort((left, right) => left.start - right.start || right.end - left.end);
}

function renderInlineSegment(text: string, entities: readonly NormalizedEntity[]): string {
  if (entities.some((entity) => entity.type === 'CODE')) {
    return renderCodeSpan(text);
  }

  let rendered = escapeMarkdownText(text);
  const linkEntity = entities.find((entity) => entity.type === 'LINK' && entity.url !== undefined);
  if (linkEntity?.url !== undefined) {
    rendered = `[${rendered}](${escapeLinkUrl(linkEntity.url)})`;
  }
  if (entities.some((entity) => entity.type === 'BOLD')) {
    rendered = `**${rendered}**`;
  }
  if (entities.some((entity) => entity.type === 'ITALIC')) {
    rendered = `*${rendered}*`;
  }
  if (entities.some((entity) => entity.type === 'STRIKETHROUGH')) {
    rendered = `~~${rendered}~~`;
  }
  return rendered;
}

function renderCodeSpan(text: string): string {
  if (!text.includes('`')) {
    return `\`${text}\``;
  }
  let fence = '``';
  while (text.includes(fence)) {
    fence += '`';
  }
  return `${fence} ${text} ${fence}`;
}

function escapeMarkdownText(text: string): string {
  return text.replace(/[\\[\]*_~`]/g, '\\$&');
}

function escapeLinkUrl(url: string): string {
  return url.replace(/\)/g, '%29').replace(/\s/g, '%20');
}

function readString(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const candidate = record[key];
  return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined;
}
