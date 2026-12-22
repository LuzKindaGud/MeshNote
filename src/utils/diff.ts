export const MAX_DIFF_LINES = 500;

export interface DiffLine {
  type: 'same' | 'removed' | 'added';
  text: string;
}

export interface LineDiffResult {
  lines: DiffLine[];
  tooLarge: boolean;
}

function splitLines(text: string): string[] {
  if (text.length === 0) {
    return [];
  }
  return text.replace(/\r\n?/g, '\n').split('\n');
}

/**
 * Computes a pure TypeScript line-by-line diff using Longest Common Subsequence (LCS).
 * Returns `{ lines: [], tooLarge: true }` when either side exceeds `MAX_DIFF_LINES`.
 */
export function computeLineDiff(
  localText: string,
  remoteText: string
): LineDiffResult {
  const localLines = splitLines(localText);
  const remoteLines = splitLines(remoteText);

  const m = localLines.length;
  const n = remoteLines.length;

  if (m > MAX_DIFF_LINES || n > MAX_DIFF_LINES) {
    return { lines: [], tooLarge: true };
  }

  if (m === 0 && n === 0) {
    return { lines: [], tooLarge: false };
  }

  if (m === 0) {
    return {
      lines: remoteLines.map((text) => ({ type: 'added', text })),
      tooLarge: false,
    };
  }

  if (n === 0) {
    return {
      lines: localLines.map((text) => ({ type: 'removed', text })),
      tooLarge: false,
    };
  }

  const cols = n + 1;
  const dp = new Uint16Array((m + 1) * cols);

  for (let i = m - 1; i >= 0; i--) {
    const rowOffset = i * cols;
    const nextRowOffset = (i + 1) * cols;
    const localLine = localLines[i];

    for (let j = n - 1; j >= 0; j--) {
      if (localLine === remoteLines[j]) {
        dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
      } else {
        const down = dp[nextRowOffset + j];
        const right = dp[rowOffset + j + 1];
        dp[rowOffset + j] = down >= right ? down : right;
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    if (localLines[i] === remoteLines[j]) {
      lines.push({ type: 'same', text: localLines[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
      lines.push({ type: 'removed', text: localLines[i] });
      i++;
    } else {
      lines.push({ type: 'added', text: remoteLines[j] });
      j++;
    }
  }

  while (i < m) {
    lines.push({ type: 'removed', text: localLines[i] });
    i++;
  }

  while (j < n) {
    lines.push({ type: 'added', text: remoteLines[j] });
    j++;
  }

  return { lines, tooLarge: false };
}
