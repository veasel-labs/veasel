import type { GitChangeEntry } from './codeApi';

export interface FileTreeNode {
  name: string;
  path: string;
  kind: 'dir' | 'file';
  gitStatus?: string;
  hasDirtyChild?: boolean;
  children: FileTreeNode[];
}

export function gitStatusBadge(change: GitChangeEntry | undefined): string | undefined {
  if (!change) return undefined;
  const rawStatus =
    typeof change.status === 'string'
      ? change.status
      : change.untracked
        ? '?'
        : [change.index, change.worktree].filter((v) => v && v.trim()).join('') || 'M';
  const raw = rawStatus.trim();
  if (!raw) return 'M';
  if (raw.includes('?')) return '?';
  if (raw.includes('A')) return 'A';
  if (raw.includes('D')) return 'D';
  if (raw.includes('R')) return 'R';
  if (raw.includes('U')) return 'U';
  return 'M';
}

export function buildFileTree(
  files: readonly string[],
  changesByPath: ReadonlyMap<string, GitChangeEntry>,
): FileTreeNode[] {
  const root: FileTreeNode = { name: '', path: '', kind: 'dir', children: [] };
  const dirIndex = new Map<string, FileTreeNode>([['', root]]);

  for (const rawPath of files) {
    const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized) continue;
    const segments = normalized.split('/').filter(Boolean);
    if (segments.length === 0) continue;

    let parent = root;
    let currentPath = '';
    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i] ?? '';
      if (!seg) continue;
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      let dir = dirIndex.get(currentPath);
      if (!dir) {
        dir = { name: seg, path: currentPath, kind: 'dir', children: [] };
        dirIndex.set(currentPath, dir);
        parent.children.push(dir);
      }
      parent = dir;
    }

    const fileName = segments[segments.length - 1] ?? normalized;
    const badge = gitStatusBadge(changesByPath.get(normalized));
    parent.children.push({
      name: fileName,
      path: normalized,
      kind: 'file',
      gitStatus: badge,
      children: [],
    });
  }

  function finalize(node: FileTreeNode): boolean {
    let dirty = Boolean(node.gitStatus);
    node.children.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const child of node.children) {
      if (finalize(child)) dirty = true;
    }
    if (node.kind === 'dir' && dirty) {
      node.hasDirtyChild = true;
    }
    return dirty;
  }

  finalize(root);
  return root.children;
}

export interface ScoredFileMatch {
  path: string;
  name: string;
  dir: string;
  score: number;
}

/**
 * Lightweight fuzzy path matcher for `Ctrl+P` Go-to-File.
 * Prioritizes exact basename prefix, basename substring, then subsequence match.
 */
export function filterQuickOpenFiles(files: readonly string[], query: string, limit = 60): ScoredFileMatch[] {
  const needle = query.trim().toLowerCase();
  const scored: ScoredFileMatch[] = [];

  for (const filePath of files) {
    const slash = filePath.lastIndexOf('/');
    const name = slash >= 0 ? filePath.slice(slash + 1) : filePath;
    const dir = slash >= 0 ? filePath.slice(0, slash) : '';

    if (!needle) {
      scored.push({ path: filePath, name, dir, score: 0 });
      if (scored.length >= limit) break;
      continue;
    }

    const lowerPath = filePath.toLowerCase();
    const lowerName = name.toLowerCase();
    let score = -1;

    if (lowerName === needle) {
      score = 1000;
    } else if (lowerName.startsWith(needle)) {
      score = 800 - (lowerName.length - needle.length);
    } else if (lowerName.includes(needle)) {
      score = 600 - lowerName.indexOf(needle);
    } else if (lowerPath.includes(needle)) {
      score = 400 - lowerPath.indexOf(needle);
    } else {
      let qi = 0;
      let gaps = 0;
      for (let pi = 0; pi < lowerPath.length && qi < needle.length; pi += 1) {
        if (lowerPath[pi] === needle[qi]) qi += 1;
        else if (qi > 0) gaps += 1;
      }
      if (qi === needle.length) {
        score = Math.max(1, 200 - gaps);
      }
    }

    if (score > 0) {
      scored.push({ path: filePath, name, dir, score });
    }
  }

  if (needle) {
    scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  }
  return scored.slice(0, limit);
}

export function detectLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  switch (ext) {
    case 'v':
      return 'V';
    case 'ts':
      return 'TypeScript';
    case 'tsx':
      return 'TSX';
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'JavaScript';
    case 'jsx':
      return 'JSX';
    case 'json':
      return 'JSON';
    case 'css':
    case 'scss':
      return 'CSS';
    case 'md':
    case 'mdx':
      return 'Markdown';
    case 'sh':
    case 'bash':
    case 'zsh':
      return 'Shell';
    case 'py':
      return 'Python';
    case 'yml':
    case 'yaml':
      return 'YAML';
    case 'rs':
      return 'Rust';
    case 'go':
      return 'Go';
    case 'c':
    case 'h':
    case 'cpp':
    case 'hpp':
      return 'C/C++';
    case 'html':
      return 'HTML';
    case 'sql':
      return 'SQL';
    case 'toml':
      return 'TOML';
    default:
      return 'Plain Text';
  }
}
