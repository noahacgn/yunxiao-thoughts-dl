import { describe, expect, it } from 'vitest';
import { ThoughtsApiClient, ThoughtsApiError, createCookieHeader } from '../../src/api/thoughts.js';

describe('createCookieHeader', () => {
  it('builds the minimal login_aliyunid_ticket cookie', () => {
    expect(createCookieHeader({ ticket: 'ticket-value' })).toBe('login_aliyunid_ticket=ticket-value');
  });

  it('uses raw cookie only as an explicit fallback', () => {
    expect(createCookieHeader({ cookie: 'a=1; b=2' })).toBe('a=1; b=2');
  });

  it('rejects missing or conflicting credentials', () => {
    expect(() => createCookieHeader({})).toThrow('必须提供');
    expect(() => createCookieHeader({ ticket: 'ticket', cookie: 'a=1' })).toThrow('只能提供一个');
  });
});

describe('ThoughtsApiClient', () => {
  it('loops through paginated sections and sorts by pos', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('pageToken=next')) {
        return new Response(JSON.stringify({ result: [{ _id: 's2', pos: 1, content: { type: 'paragraph', text: 'b' } }] }));
      }
      return new Response(JSON.stringify({ nextPageToken: 'next', result: [{ _id: 's1', pos: 2, content: { type: 'paragraph', text: 'a' } }] }));
    };
    const client = new ThoughtsApiClient({ ticket: 'ticket', baseUrl: 'https://thoughts.aliyun.com', fetchImpl });

    const sections = await client.getDocumentSections('ws', 'doc');

    expect(requestedUrls).toHaveLength(2);
    expect(sections.map((section) => section._id)).toEqual(['s2', 's1']);
  });

  it('maps 401 to an actionable auth error without echoing credentials', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ code: 401, errorCode: 401000, message: 'secret upstream' }), { status: 401 });
    const client = new ThoughtsApiClient({ ticket: 'secret-ticket', fetchImpl });

    await expect(client.getWorkspace('ws')).rejects.toMatchObject({
      status: 401,
      operation: 'workspace'
    });
    await client.getWorkspace('ws').catch((error: unknown) => {
      expect(error).toBeInstanceOf(ThoughtsApiError);
      expect(error instanceof Error ? error.message : String(error)).not.toContain('secret-ticket');
    });
  });

  it('reads file versions and surfaces 404 as an API error', async () => {
    const okClient = new ThoughtsApiClient({
      ticket: 'ticket',
      fetchImpl: async () => new Response(JSON.stringify({ result: [{ id: 'v1', fileName: 'demo.pdf' }] }))
    });
    await expect(okClient.getFileVersions('ws', 'file')).resolves.toEqual([{ id: 'v1', fileName: 'demo.pdf' }]);

    const emptyClient = new ThoughtsApiClient({
      ticket: 'ticket',
      fetchImpl: async () => new Response(JSON.stringify({ result: [] }))
    });
    await expect(emptyClient.getFileVersions('ws', 'file')).resolves.toEqual([]);

    const missingClient = new ThoughtsApiClient({
      ticket: 'ticket',
      fetchImpl: async () => new Response(JSON.stringify({ errorCode: 404014, message: 'missing' }), { status: 404 })
    });
    await expect(missingClient.getFileVersions('ws', 'file')).rejects.toBeInstanceOf(ThoughtsApiError);
  });
});
