export interface DiffLineEntry {
  readonly kind: 'header' | 'hunk' | 'added' | 'removed' | 'context';
  readonly text: string;
  readonly oldLine: number | null;
  readonly newLine: number | null;
}

export interface DiffHunk {
  readonly index: number;
  readonly header: string;
  readonly lines: readonly DiffLineEntry[];
  readonly patchText: string;
}

export interface SplitDiffRow {
  readonly kind: 'hunk' | 'pair';
  readonly header?: string;
  readonly left?: DiffLineEntry | null;
  readonly right?: DiffLineEntry | null;
}

function isWindowsPath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith('\\\\');
}

function normalizedRelativeSegments(relativePath: string): string[] | null {
  const trimmed = relativePath.trim();
  if (!trimmed || trimmed.startsWith('/') || isWindowsPath(trimmed) || /^[a-zA-Z]:/.test(trimmed)) {
    return null;
  }
  const parts = trimmed.split(/[\\/]/);
  if (parts.includes('..')) return null;
  const clean = parts.filter((segment) => segment.length > 0 && segment !== '.');
  return clean.length > 0 ? clean : null;
}

export function resolveSessionFilePath(cwd: string | undefined, relativePath: string): string | null {
  if (!cwd || !cwd.trim()) return null;
  const segments = normalizedRelativeSegments(relativePath);
  if (!segments) return null;
  const windows = isWindowsPath(cwd);
  const sep = windows ? '\\' : '/';
  const base = cwd.replace(/[\\/]+$/, '');
  return `${base}${sep}${segments.join(sep)}`;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

export function parseDiffHunks(diff: string): DiffHunk[] {
  const lines = diff.split('\n');
  const hunks: DiffHunk[] = [];
  let currentHeader = '';
  let currentLines: DiffLineEntry[] = [];
  let rawLines: string[] = [];
  let oldLine = 0;
  let newLine = 0;

  const flush = () => {
    if (!currentHeader && currentLines.length === 0) return;
    hunks.push({
      index: hunks.length,
      header: currentHeader || 'Changes',
      lines: currentLines,
      patchText: rawLines.join('\n'),
    });
    currentHeader = '';
    currentLines = [];
    rawLines = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (i === lines.length - 1 && line === '') continue;

    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch) {
      flush();
      currentHeader = line;
      oldLine = Number.parseInt(hunkMatch[1] ?? '1', 10);
      newLine = Number.parseInt(hunkMatch[2] ?? '1', 10);
      rawLines.push(line);
      continue;
    }

    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ')
    ) {
      continue;
    }

    if (line.startsWith('+')) {
      currentLines.push({ kind: 'added', text: line, oldLine: null, newLine });
      rawLines.push(line);
      newLine += 1;
      continue;
    }
    if (line.startsWith('-')) {
      currentLines.push({ kind: 'removed', text: line, oldLine, newLine: null });
      rawLines.push(line);
      oldLine += 1;
      continue;
    }

    currentLines.push({
      kind: 'context',
      text: line,
      oldLine: currentHeader ? oldLine : null,
      newLine: currentHeader ? newLine : null,
    });
    rawLines.push(line);
    if (currentHeader) {
      oldLine += 1;
      newLine += 1;
    }
  }

  flush();
  return hunks;
}

export function buildSplitDiffRows(diff: string): SplitDiffRow[] {
  const hunks = parseDiffHunks(diff);
  const rows: SplitDiffRow[] = [];

  for (const hunk of hunks) {
    if (hunk.header !== 'Changes' || hunks.length > 1) {
      rows.push({ kind: 'hunk', header: hunk.header });
    }
    const pendingRemoved: DiffLineEntry[] = [];
    const pendingAdded: DiffLineEntry[] = [];

    const flushChanges = () => {
      const count = Math.max(pendingRemoved.length, pendingAdded.length);
      for (let i = 0; i < count; i += 1) {
        rows.push({
          kind: 'pair',
          left: pendingRemoved[i] ?? null,
          right: pendingAdded[i] ?? null,
        });
      }
      pendingRemoved.length = 0;
      pendingAdded.length = 0;
    };

    for (const entry of hunk.lines) {
      if (entry.kind === 'removed') {
        pendingRemoved.push(entry);
      } else if (entry.kind === 'added') {
        pendingAdded.push(entry);
      } else if (entry.kind === 'context') {
        flushChanges();
        rows.push({ kind: 'pair', left: entry, right: entry });
      }
    }
    flushChanges();
  }

  return rows;
}
