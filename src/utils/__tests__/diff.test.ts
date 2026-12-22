import { describe, it, expect } from 'vitest';
import { computeLineDiff, MAX_DIFF_LINES } from '../diff';

describe('computeLineDiff', () => {
  it('returns empty lines and tooLarge=false for two empty strings', () => {
    expect(computeLineDiff('', '')).toEqual({ lines: [], tooLarge: false });
  });

  it('marks all lines as added when localText is empty', () => {
    expect(computeLineDiff('', 'line 1\nline 2')).toEqual({
      tooLarge: false,
      lines: [
        { type: 'added', text: 'line 1' },
        { type: 'added', text: 'line 2' },
      ],
    });
  });

  it('marks all lines as removed when remoteText is empty', () => {
    expect(computeLineDiff('line 1\nline 2', '')).toEqual({
      tooLarge: false,
      lines: [
        { type: 'removed', text: 'line 1' },
        { type: 'removed', text: 'line 2' },
      ],
    });
  });

  it('returns all same lines for identical multi-line text and normalizes CRLF', () => {
    const result = computeLineDiff('alpha\r\nbeta\r\ngamma', 'alpha\nbeta\ngamma');
    expect(result).toEqual({
      tooLarge: false,
      lines: [
        { type: 'same', text: 'alpha' },
        { type: 'same', text: 'beta' },
        { type: 'same', text: 'gamma' },
      ],
    });
  });

  it('computes accurate LCS diff for mixed insertions, deletions, and edits', () => {
    const local = ['# Title', 'keep 1', 'old line', 'keep 2', 'removed tail'].join('\n');
    const remote = ['# Title', 'inserted top', 'keep 1', 'new line', 'keep 2'].join('\n');

    const result = computeLineDiff(local, remote);
    expect(result.tooLarge).toBe(false);
    expect(result.lines).toEqual([
      { type: 'same', text: '# Title' },
      { type: 'added', text: 'inserted top' },
      { type: 'same', text: 'keep 1' },
      { type: 'removed', text: 'old line' },
      { type: 'added', text: 'new line' },
      { type: 'same', text: 'keep 2' },
      { type: 'removed', text: 'removed tail' },
    ]);
  });

  it('handles exact MAX_DIFF_LINES boundary without triggering tooLarge', () => {
    const lines = Array.from({ length: MAX_DIFF_LINES }, (_, idx) => `line-${idx}`);
    const local = lines.join('\n');
    const remote = [...lines.slice(0, MAX_DIFF_LINES - 1), 'line-edited'].join('\n');

    const result = computeLineDiff(local, remote);
    expect(result.tooLarge).toBe(false);
    expect(result.lines.filter((l) => l.type === 'same')).toHaveLength(MAX_DIFF_LINES - 1);
    expect(result.lines.filter((l) => l.type === 'removed')).toEqual([
      { type: 'removed', text: `line-${MAX_DIFF_LINES - 1}` },
    ]);
    expect(result.lines.filter((l) => l.type === 'added')).toEqual([
      { type: 'added', text: 'line-edited' },
    ]);
  });

  it('returns tooLarge=true when either local or remote exceeds MAX_DIFF_LINES', () => {
    const overLimit = Array.from(
      { length: MAX_DIFF_LINES + 1 },
      (_, idx) => `row-${idx}`
    ).join('\n');

    expect(computeLineDiff(overLimit, 'short')).toEqual({
      lines: [],
      tooLarge: true,
    });
    expect(computeLineDiff('short', overLimit)).toEqual({
      lines: [],
      tooLarge: true,
    });
  });
});
