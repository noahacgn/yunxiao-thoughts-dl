import { describe, expect, it } from 'vitest';
import { renderInlineText } from '../../src/parse/inline.js';

describe('renderInlineText', () => {
  it('renders supported inline entities', () => {
    expect(
      renderInlineText('hello world', [
        { type: 'BOLD', offset: 0, length: 5 },
        { type: 'LINK', offset: 6, length: 5, url: 'https://example.com/a b' }
      ])
    ).toBe('**hello** [world](https://example.com/a%20b)');
  });

  it('renders overlapping ranges by slicing into safe segments', () => {
    expect(
      renderInlineText('abcdef', [
        { type: 'BOLD', offset: 0, length: 4 },
        { type: 'ITALIC', offset: 2, length: 4 }
      ])
    ).toBe('**ab*****cd****ef*');
  });

  it('defends against out-of-bound and ignored visual ranges', () => {
    expect(
      renderInlineText('abc', [
        { type: 'COLOR_RED', offset: 0, length: 3 },
        { type: 'UNDERLINE', offset: 0, length: 3 },
        { type: 'CODE', offset: -10, end: 20 }
      ])
    ).toBe('`abc`');
  });
});
