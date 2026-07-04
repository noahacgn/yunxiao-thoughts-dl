import { describe, expect, it } from 'vitest';
import { collectSectionAssets, renderSectionsToMarkdown } from '../../src/parse/markdown.js';
import type { ThoughtsSection } from '../../src/types/thoughts.js';

describe('renderSectionsToMarkdown', () => {
  it('renders common Thoughts blocks', () => {
    const sections: ThoughtsSection[] = [
      { _id: 'h1', pos: 1, content: { type: 'header-one', text: '标题' } },
      {
        _id: 'p1',
        pos: 2,
        content: {
          type: 'paragraph',
          text: 'hello link',
          entities: [{ type: 'LINK', offset: 6, length: 4, url: 'https://example.com' }]
        }
      },
      {
        _id: 'ul1',
        pos: 3,
        content: {
          type: 'unordered-list-wrapper',
          raw: {
            children: [
              { type: 'unordered-list-item', depth: 0, children: [{ text: '一级' }] },
              { type: 'unordered-list-item', depth: 1, children: [{ text: '二级' }] }
            ]
          }
        }
      },
      { _id: 'quote', pos: 4, content: { type: 'blockquote-wrapper', text: '引用' } },
      { _id: 'code', pos: 5, content: { type: 'code-wrapper', text: 'const a = 1;', language: 'ts' } },
      {
        _id: 'table',
        pos: 6,
        content: {
          type: 'table',
          raw: {
            rows: [
              { type: 'table-row', children: [{ text: 'A' }, { text: 'B' }] },
              { type: 'table-row', children: [{ text: '1|2' }, { children: [{ text: 'x' }, { text: 'y' }] }] }
            ]
          }
        }
      },
      { _id: 'hr', pos: 7, content: { type: 'hr' } }
    ];

    const result = renderSectionsToMarkdown(sections, { currentMarkdownPath: '目录\\文档.md' });

    expect(result.markdown).toContain('# 标题');
    expect(result.markdown).toContain('hello [link](https://example.com)');
    expect(result.markdown).toContain('- 一级\n  - 二级');
    expect(result.markdown).toContain('> 引用');
    expect(result.markdown).toContain('```ts\nconst a = 1;\n```');
    expect(result.markdown).toContain('| A | B |');
    expect(result.markdown).toContain('| 1\\|2 | x<br>y |');
    expect(result.markdown).toContain('---');
  });

  it('renders local asset references and never writes signed source URLs', () => {
    const sections: ThoughtsSection[] = [
      {
        _id: 'image-1',
        content: {
          type: 'image',
          raw: {
            downloadUrl: 'https://cdn.example.com/a.png?Signature=secret',
            fileName: 'a.png',
            mimeType: 'image/png'
          }
        }
      },
      {
        _id: 'file-1',
        content: {
          type: 'attachment',
          raw: {
            downloadUrl: 'https://cdn.example.com/a.pdf?token=secret',
            fileName: 'a.pdf',
            mimeType: 'application/pdf'
          }
        }
      }
    ];
    const assetMap = new Map([
      ['image-1', '文档\\assets\\doc\\0001-a.png'],
      ['file-1', '文档\\assets\\doc\\0002-a.pdf']
    ]);

    const result = renderSectionsToMarkdown(sections, {
      currentMarkdownPath: '文档\\index.md',
      assetPathById: assetMap
    });

    expect(result.markdown).toContain('![a.png](./assets/doc/0001-a.png)');
    expect(result.markdown).toContain('[a.pdf](./assets/doc/0002-a.pdf)');
    expect(result.markdown).not.toContain('Signature=');
    expect(result.markdown).not.toContain('token=secret');
  });

  it('extracts real Thoughts assets from raw.data', () => {
    const sections: ThoughtsSection[] = [
      {
        _id: 'image-real',
        content: {
          type: 'image',
          raw: JSON.stringify({
            data: {
              downloadUrl: 'https://cdn.example.com/path/real-image.png',
              width: 1440
            }
          })
        }
      }
    ];
    const assets = collectSectionAssets(sections);
    const result = renderSectionsToMarkdown(sections, {
      currentMarkdownPath: '文档.md',
      assetPathById: new Map([['image-real', 'assets\\doc\\0001-real-image.png']])
    });

    expect(assets).toEqual([
      expect.objectContaining({
        assetId: 'image-real',
        sourceUrl: 'https://cdn.example.com/path/real-image.png',
        title: 'real-image.png'
      })
    ]);
    expect(result.markdown).toContain('![real-image.png](./assets/doc/0001-real-image.png)');
  });

  it('renders real Thoughts list and code text from raw.nodes', () => {
    const sections: ThoughtsSection[] = [
      {
        _id: 'list-real',
        content: {
          type: 'unordered-list-wrapper',
          raw: JSON.stringify({
            nodes: [
              { type: 'unordered-list-item', data: { depth: 0 }, text: '一级项目' },
              { type: 'unordered-list-item', data: { depth: 1 }, text: '二级项目' }
            ]
          })
        }
      },
      {
        _id: 'code-real',
        content: {
          type: 'code-wrapper',
          raw: JSON.stringify({
            data: { language: 'python' },
            nodes: [
              { type: 'code-block', text: 'print("hello")' },
              { type: 'code-block', text: 'print("world")' }
            ]
          })
        }
      }
    ];

    const result = renderSectionsToMarkdown(sections, { currentMarkdownPath: '文档.md' });

    expect(result.markdown).toContain('- 一级项目\n  - 二级项目');
    expect(result.markdown).toContain('```python\nprint("hello")\nprint("world")\n```');
  });

  it('skips empty Thoughts list items instead of rendering bare bullets', () => {
    const sections: ThoughtsSection[] = [
      {
        _id: 'list-empty',
        content: {
          type: 'unordered-list-wrapper',
          raw: JSON.stringify({
            nodes: [
              { type: 'unordered-list-item', data: { depth: 0 }, text: '有效项目' },
              { type: 'unordered-list-item', data: { depth: 0 }, text: '' }
            ]
          })
        }
      }
    ];

    const result = renderSectionsToMarkdown(sections, { currentMarkdownPath: '文档.md' });

    expect(result.markdown).toBe('- 有效项目\n');
  });

  it('renders relation links and unknown block warnings', () => {
    const result = renderSectionsToMarkdown(
      [
        { _id: 'r1', content: { type: 'relation', raw: { documentId: 'target', title: '目标文档' } } },
        { _id: 'u1', content: { type: 'custom-block' } }
      ],
      {
        currentMarkdownPath: 'A\\index.md',
        relationPathById: new Map([['target', 'B\\目标.md']])
      }
    );

    expect(result.markdown).toContain('[目标文档](../B/目标.md)');
    expect(result.markdown).toContain('<!-- unsupported thoughts block: custom-block -->');
    expect(result.warnings).toHaveLength(1);
  });

  it('keeps resource-missing text when assets are ignored', () => {
    const sections: ThoughtsSection[] = [
      { _id: 'image-1', content: { type: 'image', raw: { downloadUrl: 'https://cdn.example.com/a.png', fileName: 'a.png' } } }
    ];

    const result = renderSectionsToMarkdown(sections, {
      currentMarkdownPath: 'a.md',
      ignoreAssets: true
    });

    expect(result.markdown).toBe('> 资源未下载：a.png\n');
    expect(collectSectionAssets(sections)).toHaveLength(1);
  });
});
