import { describe, it, expect } from 'vitest';
import {
  stripMarkdownCodeSpans,
  stripUrls,
  extractInlineTags,
  extractWikilinkTargets,
  WIKILINK_HREF_PREFIX,
  preprocessWikilinksForPreview,
  applyMarkdownFormat,
  detectWikilinkQueryAtCaret,
} from '../markdownHelpers';

describe('markdownHelpers', () => {
  it('strips fenced code blocks, tilde fences, and inline code spans', () => {
    const md = [
      'Intro `inline #code` text',
      '```ts',
      'const tag = "#ignored";',
      'const link = "[[Ignored]]";',
      '```',
      '~~~',
      '#also-ignored',
      '~~~',
      'Outro #kept',
    ].join('\n');

    const stripped = stripMarkdownCodeSpans(md);
    expect(stripped).toContain('Intro');
    expect(stripped).toContain('Outro #kept');
    expect(stripped).not.toContain('#code');
    expect(stripped).not.toContain('#ignored');
    expect(stripped).not.toContain('[[Ignored]]');
    expect(stripped).not.toContain('#also-ignored');
  });

  it('strips http and https URLs including fragments', () => {
    const text = 'See https://example.com/docs#section-1 and http://test.local/a#b now';
    const stripped = stripUrls(text);
    expect(stripped).not.toContain('https://');
    expect(stripped).not.toContain('section-1');
    expect(stripped).not.toContain('http://');
    expect(stripped).toContain('See');
    expect(stripped).toContain('now');
  });

  it('extracts deduplicated lowercase inline #tags outside code blocks and URLs', () => {
    const content = [
      '# Heading Should Not Match',
      '##HeadingAlsoNotMatch',
      'Tags: #WebRTC #p2p (#Đồ_Án-2026) #webrtc',
      'URL: https://example.com/page#urlfrag',
      'Inline code: `#in-code`',
      '```',
      '#in-fence',
      '```',
      'Not a tag: word#attached #123numeric',
    ].join('\n');

    expect(extractInlineTags(content)).toEqual(['webrtc', 'p2p', 'đồ_án-2026']);
  });

  it('extracts wikilink targets outside code spans and strips aliases and headings', () => {
    const content = [
      'Link to [[Đồng bộ WebRTC P2P]] and [[Mã hóa E2EE|E2EE Alias]]',
      'Heading link [[Lưu trữ cục bộ#Bảng dữ liệu]] and [[Lưu trữ cục bộ#Khác|Alias]]',
      'Duplicate [[đồng bộ webrtc p2p]]',
      'Ignored `[[Inline Code Link]]`',
      '```md',
      '[[Fenced Link]]',
      '```',
      'Empty [[   ]] and [[|onlyAlias]]',
    ].join('\n');

    expect(extractWikilinkTargets(content)).toEqual([
      'Đồng bộ WebRTC P2P',
      'Mã hóa E2EE',
      'Lưu trữ cục bộ',
    ]);
  });

  it('preprocesses wikilinks for preview while preserving fenced and inline code', () => {
    const content = [
      'Xem [[Đồng bộ WebRTC]] và [[Mã hóa E2EE|E2EE]] hoặc [[Note (v2)#Mục 1]].',
      'Giữ nguyên `[[Trong inline code]]`.',
      '```',
      '[[Trong fenced code]]',
      '```',
    ].join('\n');

    const result = preprocessWikilinksForPreview(content);

    expect(result).toContain(
      `[Đồng bộ WebRTC](${WIKILINK_HREF_PREFIX}${encodeURIComponent('Đồng bộ WebRTC')})`
    );
    expect(result).toContain(
      `[E2EE](${WIKILINK_HREF_PREFIX}${encodeURIComponent('Mã hóa E2EE')})`
    );
    expect(result).toContain(
      `[Note (v2)#Mục 1](${WIKILINK_HREF_PREFIX}Note%20%28v2%29)`
    );
    expect(result).toContain('`[[Trong inline code]]`');
    expect(result).toContain('```\n[[Trong fenced code]]\n```');
  });

  describe('applyMarkdownFormat', () => {
    it('applies h2 and checkbox prefixes on collapsed and multi-line selections', () => {
      expect(applyMarkdownFormat('Tiêu đề', 0, 0, 'h2')).toEqual({
        value: '## Tiêu đề',
        selectionStart: 3,
        selectionEnd: 3,
      });

      expect(applyMarkdownFormat('Việc 1\nViệc 2', 0, 13, 'checkbox')).toEqual({
        value: '- [ ] Việc 1\n- [ ] Việc 2',
        selectionStart: 6,
        selectionEnd: 25,
      });
    });

    it('wraps selected text or inserts balanced delimiters at collapsed caret', () => {
      expect(applyMarkdownFormat('hello world', 6, 11, 'bold')).toEqual({
        value: 'hello **world**',
        selectionStart: 8,
        selectionEnd: 13,
      });

      expect(applyMarkdownFormat('hello ', 6, 6, 'bold')).toEqual({
        value: 'hello ****',
        selectionStart: 8,
        selectionEnd: 8,
      });

      expect(applyMarkdownFormat('word', 0, 4, 'italic')).toEqual({
        value: '*word*',
        selectionStart: 1,
        selectionEnd: 5,
      });

      expect(applyMarkdownFormat('code', 0, 4, 'code')).toEqual({
        value: '`code`',
        selectionStart: 1,
        selectionEnd: 5,
      });

      expect(applyMarkdownFormat('a\nb', 0, 3, 'code')).toEqual({
        value: '```\na\nb\n```',
        selectionStart: 4,
        selectionEnd: 7,
      });

      expect(applyMarkdownFormat('MeshNote', 0, 8, 'wikilink')).toEqual({
        value: '[[MeshNote]]',
        selectionStart: 2,
        selectionEnd: 10,
      });

      expect(applyMarkdownFormat('', 0, 0, 'wikilink')).toEqual({
        value: '[[]]',
        selectionStart: 2,
        selectionEnd: 2,
      });

      expect(applyMarkdownFormat('sync', 0, 4, 'tag')).toEqual({
        value: '#sync',
        selectionStart: 1,
        selectionEnd: 5,
      });

      expect(applyMarkdownFormat('text ', 5, 5, 'tag')).toEqual({
        value: 'text #',
        selectionStart: 6,
        selectionEnd: 6,
      });
    });
  });

  describe('detectWikilinkQueryAtCaret', () => {
    it('detects open wikilink query right before caret', () => {
      expect(detectWikilinkQueryAtCaret('Xem [[Web', 9)).toEqual({
        query: 'Web',
        startIndex: 4,
        endIndex: 9,
      });

      expect(detectWikilinkQueryAtCaret('Xem [[', 6)).toEqual({
        query: '',
        startIndex: 4,
        endIndex: 6,
      });

      expect(detectWikilinkQueryAtCaret('Xem [[]]', 6)).toEqual({
        query: '',
        startIndex: 4,
        endIndex: 6,
      });
    });

    it('returns null when closed, multiline, containing alias/heading, or inside code', () => {
      expect(detectWikilinkQueryAtCaret('Xem [[Web]] sau', 15)).toBeNull();
      expect(detectWikilinkQueryAtCaret('Xem [[Web\nmoi', 13)).toBeNull();
      expect(detectWikilinkQueryAtCaret('Xem [[Web|Alias', 15)).toBeNull();
      expect(detectWikilinkQueryAtCaret('Xem [[Web#Sec', 13)).toBeNull();
      expect(detectWikilinkQueryAtCaret('Code `[[Web`', 11)).toBeNull();
      expect(detectWikilinkQueryAtCaret('```\n[[Web', 9)).toBeNull();
      expect(detectWikilinkQueryAtCaret('No link here', 12)).toBeNull();
    });
  });
});
