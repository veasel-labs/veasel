export interface DiffAnnotation {
  id: string;
  filePath: string;
  lineNumber: number;
  lineContent: string;
  comment: string;
  createdAt: string;
}

export interface DiffAnnotationLineTarget {
  filePath: string;
  lineNumber: number;
  lineContent: string;
}

/**
 * Checks whether an annotation targets the exact diff line (path, line number, and line text).
 */
export function matchesDiffAnnotationLine(
  annotation: Pick<DiffAnnotation, 'filePath' | 'lineNumber' | 'lineContent'>,
  target: DiffAnnotationLineTarget,
): boolean {
  return (
    annotation.filePath === target.filePath &&
    annotation.lineNumber === target.lineNumber &&
    annotation.lineContent === target.lineContent
  );
}

/**
 * Inserts or updates an inline diff annotation for a specific diff line.
 * Passing an empty comment removes any existing annotation on that line.
 */
export function upsertDiffAnnotation(
  annotations: readonly DiffAnnotation[],
  target: DiffAnnotationLineTarget,
  rawComment: string,
  nowIso: string = new Date().toISOString(),
): DiffAnnotation[] {
  const comment = rawComment.trim();
  const existingIndex = annotations.findIndex((entry) => matchesDiffAnnotationLine(entry, target));
  if (!comment) {
    if (existingIndex === -1) return [...annotations];
    return annotations.filter((_, idx) => idx !== existingIndex);
  }
  if (existingIndex >= 0) {
    const existing = annotations[existingIndex]!;
    return annotations.map((entry, idx) =>
      idx === existingIndex
        ? {
            ...existing,
            comment,
          }
        : entry,
    );
  }
  const id = `ann_${target.filePath}:${target.lineNumber}:${annotations.length + 1}_${Date.now()}`;
  return [
    ...annotations,
    {
      id,
      filePath: target.filePath,
      lineNumber: target.lineNumber,
      lineContent: target.lineContent,
      comment,
      createdAt: nowIso,
    },
  ];
}

/**
 * Groups inline diff annotations by file and formats a crisp, line-anchored review prompt.
 */
export function formatDiffAnnotationsPrompt(annotations: readonly DiffAnnotation[]): string {
  const valid = annotations
    .map((entry) => ({
      ...entry,
      filePath: entry.filePath.trim(),
      comment: entry.comment.trim(),
    }))
    .filter((entry) => entry.filePath.length > 0 && entry.comment.length > 0);

  if (valid.length === 0) {
    return '';
  }

  const byFile = new Map<string, DiffAnnotation[]>();
  for (const entry of valid) {
    const list = byFile.get(entry.filePath);
    if (list) {
      list.push(entry);
    } else {
      byFile.set(entry.filePath, [entry]);
    }
  }

  const sections: string[] = [];
  for (const [filePath, entries] of byFile.entries()) {
    const sorted = [...entries].sort((a, b) => a.lineNumber - b.lineNumber);
    const lines = sorted.map((entry) => `- Line ${entry.lineNumber}: ${entry.comment}`);
    sections.push(`File: ${filePath}\n${lines.join('\n')}`);
  }

  return `Review notes from diff:\n\n${sections.join('\n\n')}`;
}
