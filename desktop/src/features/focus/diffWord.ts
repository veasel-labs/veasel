/**
 * Intra-line word-diff helper for Unified and Split diff views.
 *
 * Computes common prefix/suffix tokens across adjacent removed/added lines so
 * changed identifiers and literals stand out with `--diff-removed-word` and
 * `--diff-added-word` highlights while preserving exact line text.
 */

export interface WordDiffSegment {
  readonly text: string;
  readonly emphasized: boolean;
}

export interface WordDiffPair {
  readonly removed: readonly WordDiffSegment[];
  readonly added: readonly WordDiffSegment[];
}

function tokenizeWords(input: string): string[] {
  return input.match(/[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_]+/g) ?? [];
}

function mergeAdjacentSegments(segments: WordDiffSegment[]): WordDiffSegment[] {
  const out: WordDiffSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.emphasized === seg.emphasized) {
      out[out.length - 1] = { text: prev.text + seg.text, emphasized: prev.emphasized };
    } else {
      out.push(seg);
    }
  }
  return out;
}

export function computeWordDiffPair(removedBody: string, addedBody: string): WordDiffPair {
  if (!removedBody && !addedBody) {
    return { removed: [], added: [] };
  }
  if (!removedBody) {
    return {
      removed: [],
      added: [{ text: addedBody, emphasized: true }],
    };
  }
  if (!addedBody) {
    return {
      removed: [{ text: removedBody, emphasized: true }],
      added: [],
    };
  }

  const a = tokenizeWords(removedBody);
  const b = tokenizeWords(addedBody);

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  // If the entire line changed with zero shared context, keep full-line tint
  // rather than noisy full-line word highlight.
  const hasSharedContext = prefix > 0 || suffix > 0;
  const removedSegs: WordDiffSegment[] = [];
  const addedSegs: WordDiffSegment[] = [];

  if (prefix > 0) {
    const prefixText = a.slice(0, prefix).join('');
    removedSegs.push({ text: prefixText, emphasized: false });
    addedSegs.push({ text: prefixText, emphasized: false });
  }
  if (aMid.length > 0) {
    removedSegs.push({ text: aMid.join(''), emphasized: hasSharedContext });
  }
  if (bMid.length > 0) {
    addedSegs.push({ text: bMid.join(''), emphasized: hasSharedContext });
  }
  if (suffix > 0) {
    const suffixText = a.slice(a.length - suffix).join('');
    removedSegs.push({ text: suffixText, emphasized: false });
    addedSegs.push({ text: suffixText, emphasized: false });
  }

  return {
    removed: mergeAdjacentSegments(removedSegs),
    added: mergeAdjacentSegments(addedSegs),
  };
}
