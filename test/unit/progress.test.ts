import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createEmptyProgressState,
  loadProgress,
  markDocumentCompleted,
  markDocumentFailed,
  sanitizeProgressError,
  saveProgress
} from '../../src/state/progress.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  tempDirs.length = 0;
});

describe('progress state', () => {
  it('only marks successful documents as completed', () => {
    const state = createEmptyProgressState();
    markDocumentFailed(state, 'doc', {
      markdownPath: 'doc.md',
      error: 'HTTP 500'
    });
    expect(state.completed.doc).toBeUndefined();
    expect(state.failures.doc?.error).toBe('HTTP 500');

    markDocumentCompleted(state, 'doc', {
      markdownPath: 'doc.md',
      assetCount: 1,
      warningCount: 0
    });
    expect(state.completed.doc).toBeDefined();
    expect(state.failures.doc).toBeUndefined();
  });

  it('redacts credentials and signed URLs from persisted failures', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'thoughts-progress-'));
    tempDirs.push(tempDir);
    const state = createEmptyProgressState();
    markDocumentFailed(state, 'doc', {
      markdownPath: 'doc.md',
      error: 'login_aliyunid_ticket=ticket https://cdn.example.com/a.png?Signature=abc&token=def'
    });
    const progressPath = path.join(tempDir, 'progress.json');

    await saveProgress(progressPath, state);
    const text = await readFile(progressPath, 'utf8');
    const loaded = await loadProgress(progressPath);

    expect(text).not.toContain('=ticket');
    expect(text).not.toContain('Signature=abc');
    expect(text).not.toContain('token=def');
    expect(loaded.failures.doc?.error).toContain('[redacted');
  });

  it('sanitizes standalone error strings', () => {
    expect(sanitizeProgressError('GET https://example.com/a?token=abc failed')).toBe('GET [redacted-url] failed');
  });
});
