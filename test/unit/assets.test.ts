import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { downloadAssetPlans, makeAssetFileName, planAssetDownloads } from '../../src/download/assets.js';
import type { NormalizedThoughtsAsset } from '../../src/types/thoughts.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe('asset naming', () => {
  it('uses fileName, URL basename and MIME type to infer safe names', () => {
    expect(
      makeAssetFileName({
        assetId: 'a1',
        kind: 'image',
        sourceUrl: 'https://cdn.example.com/path/source',
        fileName: '原图.png',
        title: '原图'
      },
        1
      )
    ).toBe('0001-原图.png');

    expect(
      makeAssetFileName(
        {
          assetId: 'a2',
          kind: 'attachment',
          sourceUrl: 'https://cdn.example.com/path/report',
          mimeType: 'application/pdf',
          title: '报告'
        },
        2
      )
    ).toBe('0002-report.pdf');
  });

  it('deduplicates planned local file names without exposing source URLs', () => {
    const assets: NormalizedThoughtsAsset[] = [
      { assetId: 'a1', kind: 'image', sourceUrl: 'https://cdn.example.com/a.png?Signature=abc', fileName: 'a.png', title: 'a.png' },
      { assetId: 'a2', kind: 'image', sourceUrl: 'https://cdn.example.com/a.png?Signature=def', fileName: 'a.png', title: 'a.png' }
    ];
    const plans = planAssetDownloads(assets, 'assets\\doc', 'D:\\out');

    expect(plans.map((plan) => plan.relativePath)).toEqual(['assets\\doc\\0001-a.png', 'assets\\doc\\0002-a.png']);
    expect(plans.map((plan) => plan.relativePath).join('\n')).not.toContain('Signature=');
  });
});

describe('downloadAssetPlans', () => {
  it('streams assets to disk and retries transient failures', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'thoughts-assets-'));
    tempDirs.push(tempDir);
    let calls = 0;
    const assets: NormalizedThoughtsAsset[] = [
      { assetId: 'a1', kind: 'attachment', sourceUrl: 'https://assets.example.com/a.txt', fileName: 'a.txt', title: 'a.txt' }
    ];
    const plans = planAssetDownloads(assets, 'assets\\doc', tempDir);
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('fail', { status: 500 });
      }
      return new Response('ok');
    };

    const failures = await downloadAssetPlans(plans, { fetchImpl, retry: 1 });

    expect(failures).toEqual([]);
    expect(calls).toBe(2);
    await expect(readFile(plans[0]?.absolutePath ?? '', 'utf8')).resolves.toBe('ok');
  });

  it('returns sanitized failure summaries', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'thoughts-assets-'));
    tempDirs.push(tempDir);
    const assets: NormalizedThoughtsAsset[] = [
      {
        assetId: 'a1',
        kind: 'image',
        sourceUrl: 'https://assets.example.com/a.png?Signature=abc',
        fileName: 'a.png',
        title: 'a.png'
      }
    ];
    const failures = await downloadAssetPlans(planAssetDownloads(assets, 'assets\\doc', tempDir), {
      fetchImpl: async () => new Response('fail', { status: 500 }),
      retry: 0
    });

    expect(failures).toHaveLength(1);
    expect(failures[0]?.message).toContain('HTTP 500');
    expect(failures[0]?.message).not.toContain('Signature=');
  });
});
