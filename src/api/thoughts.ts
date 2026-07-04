import type {
  ThoughtsFileVersion,
  ThoughtsNode,
  ThoughtsSection,
  ThoughtsSectionsPage,
  ThoughtsWorkspace
} from '../types/thoughts.js';

export interface ThoughtsAuthOptions {
  readonly ticket?: string;
  readonly cookie?: string;
}

export interface ThoughtsApiClientOptions extends ThoughtsAuthOptions {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

export class ThoughtsApiError extends Error {
  readonly status: number;
  readonly errorCode?: string | number;
  readonly operation: string;

  constructor(message: string, options: { readonly status: number; readonly errorCode?: string | number; readonly operation: string }) {
    super(message);
    this.name = 'ThoughtsApiError';
    this.status = options.status;
    this.errorCode = options.errorCode;
    this.operation = options.operation;
  }
}

export class ThoughtsApiClient {
  private readonly baseUrl: URL;
  private readonly cookieHeader: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ThoughtsApiClientOptions) {
    this.baseUrl = new URL(options.baseUrl ?? 'https://thoughts.aliyun.com');
    this.cookieHeader = createCookieHeader(options);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async getWorkspace(workspaceId: string): Promise<ThoughtsWorkspace> {
    const json = await this.fetchJson(`/api/workspaces/${encodeURIComponent(workspaceId)}`, 'workspace');
    const workspace = unwrapObject<ThoughtsWorkspace>(json);
    if (workspace === undefined) {
      throw new ThoughtsApiError('云效 workspace 响应格式无法识别。', { status: 200, operation: 'workspace' });
    }
    return workspace;
  }

  async getDocumentTree(workspaceId: string): Promise<readonly ThoughtsNode[]> {
    const json = await this.fetchJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/documentTree`, 'documentTree');
    const tree = unwrapArray<ThoughtsNode>(json);
    if (tree === undefined) {
      throw new ThoughtsApiError('云效 documentTree 响应格式无法识别。', { status: 200, operation: 'documentTree' });
    }
    return tree;
  }

  async getDocumentSections(workspaceId: string, documentId: string): Promise<readonly ThoughtsSection[]> {
    const sections: ThoughtsSection[] = [];
    let pageToken: string | undefined;
    do {
      const path = `/api/workspaces/${encodeURIComponent(workspaceId)}/documents/${encodeURIComponent(documentId)}/sections`;
      const search = pageToken === undefined ? '' : `?pageToken=${encodeURIComponent(pageToken)}`;
      const json = await this.fetchJson(`${path}${search}`, 'sections');
      const page = unwrapObject<ThoughtsSectionsPage>(json);
      if (page === undefined) {
        throw new ThoughtsApiError('云效 sections 响应格式无法识别。', { status: 200, operation: 'sections' });
      }
      const pageSections = page.result ?? page.data ?? [];
      sections.push(...pageSections);
      pageToken = page.nextPageToken ?? undefined;
    } while (pageToken !== undefined && pageToken.length > 0);

    return sections.sort((left, right) => (left.pos ?? 0) - (right.pos ?? 0));
  }

  async getNode(workspaceId: string, nodeId: string): Promise<ThoughtsNode> {
    const json = await this.fetchJson(`/api/workspaces/${encodeURIComponent(workspaceId)}/nodes/${encodeURIComponent(nodeId)}`, 'node');
    const node = unwrapObject<ThoughtsNode>(json);
    if (node === undefined) {
      throw new ThoughtsApiError('云效 node 响应格式无法识别。', { status: 200, operation: 'node' });
    }
    return node;
  }

  async getFileVersions(workspaceId: string, fileId: string): Promise<readonly ThoughtsFileVersion[]> {
    const json = await this.fetchJson(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/files/${encodeURIComponent(fileId)}/versions?pageSize=10`,
      'fileVersions'
    );
    return unwrapArray<ThoughtsFileVersion>(json) ?? [];
  }

  private async fetchJson(pathname: string, operation: string): Promise<unknown> {
    const url = new URL(pathname, this.baseUrl);
    const response = await this.fetchImpl(url, {
      headers: {
        accept: 'application/json',
        cookie: this.cookieHeader
      }
    });
    if (!response.ok) {
      throw await createApiError(response, operation);
    }
    const text = await response.text();
    if (text.length === 0) {
      return {};
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ThoughtsApiError(`云效 ${operation} 响应不是有效 JSON。`, { status: response.status, operation });
    }
  }
}

export function createCookieHeader(options: ThoughtsAuthOptions): string {
  const ticket = options.ticket?.trim();
  const cookie = options.cookie?.trim();
  if (ticket !== undefined && ticket.length > 0 && cookie !== undefined && cookie.length > 0) {
    throw new Error('--ticket 和 --cookie 只能提供一个。');
  }
  if (ticket !== undefined && ticket.length > 0) {
    return `login_aliyunid_ticket=${ticket}`;
  }
  if (cookie !== undefined && cookie.length > 0) {
    return cookie;
  }
  throw new Error('必须提供 --ticket 或 --cookie。');
}

async function createApiError(response: Response, operation: string): Promise<ThoughtsApiError> {
  const text = await response.text().catch(() => '');
  let payload: Record<string, unknown> | undefined;
  try {
    payload = text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : undefined;
  } catch {
    payload = undefined;
  }
  const errorCode = payload?.errorCode ?? payload?.code;
  const upstreamMessage = typeof payload?.message === 'string' ? payload.message : undefined;
  if (response.status === 401) {
    return new ThoughtsApiError('login_aliyunid_ticket 失效，或当前账号没有访问云效 Thoughts 的权限。', {
      status: response.status,
      errorCode: normalizeErrorCode(errorCode),
      operation
    });
  }
  if (response.status === 404 && operation === 'workspace') {
    return new ThoughtsApiError('知识库不存在，或当前账号没有访问该知识库的权限。', {
      status: response.status,
      errorCode: normalizeErrorCode(errorCode),
      operation
    });
  }
  if (response.status === 404 && operation === 'sections') {
    return new ThoughtsApiError('文档不存在，或当前账号没有访问该文档的权限。', {
      status: response.status,
      errorCode: normalizeErrorCode(errorCode),
      operation
    });
  }
  return new ThoughtsApiError(upstreamMessage ?? `云效 ${operation} 请求失败，HTTP ${response.status}。`, {
    status: response.status,
    errorCode: normalizeErrorCode(errorCode),
    operation
  });
}

function unwrapObject<T>(value: unknown): T | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  if (isRecord(value.result)) {
    return value.result as T;
  }
  if (isRecord(value.data)) {
    return value.data as T;
  }
  return value as T;
}

function unwrapArray<T>(value: unknown): readonly T[] | undefined {
  if (Array.isArray(value)) {
    return value as readonly T[];
  }
  if (!isRecord(value)) {
    return undefined;
  }
  if (Array.isArray(value.result)) {
    return value.result as readonly T[];
  }
  if (Array.isArray(value.data)) {
    return value.data as readonly T[];
  }
  if (Array.isArray(value.children)) {
    return value.children as readonly T[];
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeErrorCode(value: unknown): string | number | undefined {
  return typeof value === 'string' || typeof value === 'number' ? value : undefined;
}
