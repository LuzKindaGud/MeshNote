export const WIKILINK_HREF_PREFIX = '#meshnote-wiki:';

export type MarkdownFormatAction =
  | 'h2'
  | 'bold'
  | 'italic'
  | 'checkbox'
  | 'code'
  | 'wikilink'
  | 'tag';

export interface MarkdownFormatResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface WikilinkCaretQuery {
  query: string;
  startIndex: number;
  endIndex: number;
}

const CODE_SEGMENT_REGEX = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\r\n]*`)/g;

/**
 * Strips fenced code blocks and inline code spans from Markdown text.
 */
export function stripMarkdownCodeSpans(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`\r\n]*`/g, ' ');
}

/**
 * Strips HTTP/HTTPS URLs from text so URL fragments are not misread as tags.
 */
export function stripUrls(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, ' ');
}

/**
 * Extracts deduplicated lowercase inline #tags outside code spans/blocks and URLs.
 */
export function extractInlineTags(content: string): string[] {
  const prose = stripUrls(stripMarkdownCodeSpans(content));
  const seen = new Set<string>();
  const tags: string[] = [];
  const regex = /(?:^|[\s(])#([\p{L}][\p{L}\p{N}_-]{0,63})/gu;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(prose)) !== null) {
    const normalized = match[1].toLowerCase();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      tags.push(normalized);
    }
  }

  return tags;
}

/**
 * Extracts unique [[wikilink]] target note titles outside code spans/blocks,
 * stripping optional `|alias` and `#heading` suffixes.
 */
export function extractWikilinkTargets(content: string): string[] {
  const prose = stripMarkdownCodeSpans(content);
  const seen = new Set<string>();
  const targets: string[] = [];
  const regex = /\[\[([^[\]\r\n]+?)\]\]/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(prose)) !== null) {
    const raw = match[1].split('|')[0].split('#')[0].trim();
    if (raw.length > 0) {
      const key = raw.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        targets.push(raw);
      }
    }
  }

  return targets;
}

function encodeWikilinkTarget(target: string): string {
  return encodeURIComponent(target)
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
}

/**
 * Rewrites `[[Target]]` and `[[Target|Alias]]` outside fenced/inline code blocks
 * into standard Markdown links with the internal `#meshnote-wiki:` prefix.
 */
export function preprocessWikilinksForPreview(content: string): string {
  const segments = content.split(CODE_SEGMENT_REGEX);
  const wikilinkRegex = /\[\[([^[\]\r\n]+?)\]\]/g;

  for (let i = 0; i < segments.length; i += 2) {
    segments[i] = segments[i].replace(
      wikilinkRegex,
      (fullMatch, rawInner: string) => {
        const pipeIndex = rawInner.indexOf('|');
        const rawTargetPart =
          pipeIndex === -1 ? rawInner : rawInner.slice(0, pipeIndex);
        const rawAliasPart =
          pipeIndex === -1 ? undefined : rawInner.slice(pipeIndex + 1);

        const target = rawTargetPart.split('#')[0].trim();
        if (!target) {
          return fullMatch;
        }

        const alias = (rawAliasPart ?? rawTargetPart).trim() || target;
        return `[${alias}](${WIKILINK_HREF_PREFIX}${encodeWikilinkTarget(target)})`;
      }
    );
  }

  return segments.join('');
}

function applyLinePrefix(
  value: string,
  start: number,
  end: number,
  prefix: string
): MarkdownFormatResult {
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;

  if (start === end) {
    const nextValue =
      value.slice(0, lineStart) + prefix + value.slice(lineStart);
    return {
      value: nextValue,
      selectionStart: start + prefix.length,
      selectionEnd: end + prefix.length,
    };
  }

  const lineEndIndex = value.indexOf('\n', end);
  const blockEnd = lineEndIndex === -1 ? value.length : lineEndIndex;
  const block = value.slice(lineStart, blockEnd);
  const lines = block.split('\n');
  const prefixedLines = lines.map((line) => `${prefix}${line}`);
  const replacedBlock = prefixedLines.join('\n');

  const nextValue =
    value.slice(0, lineStart) + replacedBlock + value.slice(blockEnd);

  return {
    value: nextValue,
    selectionStart: start + prefix.length,
    selectionEnd: end + prefix.length * lines.length,
  };
}

function applyInlineWrap(
  value: string,
  start: number,
  end: number,
  open: string,
  close: string
): MarkdownFormatResult {
  const before = value.slice(0, start);
  const selected = value.slice(start, end);
  const after = value.slice(end);

  const nextValue = `${before}${open}${selected}${close}${after}`;
  const nextStart = start + open.length;
  const nextEnd = nextStart + selected.length;

  return {
    value: nextValue,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
  };
}

/**
 * Applies a quick Markdown formatting action to a textarea value and selection range.
 */
export function applyMarkdownFormat(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  action: MarkdownFormatAction
): MarkdownFormatResult {
  const start = Math.max(0, Math.min(selectionStart, value.length));
  const end = Math.max(start, Math.min(selectionEnd, value.length));

  switch (action) {
    case 'h2':
      return applyLinePrefix(value, start, end, '## ');
    case 'checkbox':
      return applyLinePrefix(value, start, end, '- [ ] ');
    case 'bold':
      return applyInlineWrap(value, start, end, '**', '**');
    case 'italic':
      return applyInlineWrap(value, start, end, '*', '*');
    case 'code': {
      const selected = value.slice(start, end);
      if (selected.includes('\n')) {
        return applyInlineWrap(value, start, end, '```\n', '\n```');
      }
      return applyInlineWrap(value, start, end, '`', '`');
    }
    case 'wikilink':
      return applyInlineWrap(value, start, end, '[[', ']]');
    case 'tag': {
      const before = value.slice(0, start);
      const selected = value.slice(start, end);
      const after = value.slice(end);
      const cleaned = selected.replace(/^#+/, '');
      const nextValue = `${before}#${cleaned}${after}`;
      return {
        value: nextValue,
        selectionStart: start + 1,
        selectionEnd: start + 1 + cleaned.length,
      };
    }
  }
}

function isInsideCodeContext(textBeforeOpen: string): boolean {
  const fencedBackticks = (textBeforeOpen.match(/```/g) ?? []).length;
  if (fencedBackticks % 2 === 1) {
    return true;
  }

  const fencedTildes = (textBeforeOpen.match(/~~~/g) ?? []).length;
  if (fencedTildes % 2 === 1) {
    return true;
  }

  const withoutClosedFences = textBeforeOpen
    .replace(/```[\s\S]*?```/g, '')
    .replace(/~~~[\s\S]*?~~~/g, '');
  const lastNewline = withoutClosedFences.lastIndexOf('\n');
  const currentLine = withoutClosedFences.slice(lastNewline + 1);
  const inlineBackticks = (currentLine.match(/`/g) ?? []).length;
  return inlineBackticks % 2 === 1;
}

/**
 * Detects an unclosed `[[query` wikilink expression directly before the caret
 * (outside code blocks/inline code) for autocomplete popups.
 */
export function detectWikilinkQueryAtCaret(
  value: string,
  caretIndex: number
): WikilinkCaretQuery | null {
  const caret = Math.max(0, Math.min(caretIndex, value.length));
  const beforeCaret = value.slice(0, caret);
  const openIndex = beforeCaret.lastIndexOf('[[');

  if (openIndex === -1) {
    return null;
  }

  const between = beforeCaret.slice(openIndex + 2);
  if (
    between.includes(']') ||
    between.includes('[') ||
    between.includes('\n') ||
    between.includes('\r') ||
    between.includes('|') ||
    between.includes('#')
  ) {
    return null;
  }

  if (isInsideCodeContext(beforeCaret.slice(0, openIndex))) {
    return null;
  }

  return {
    query: between,
    startIndex: openIndex,
    endIndex: caret,
  };
}
