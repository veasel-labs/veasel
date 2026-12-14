export type TokenKind = 'plain' | 'keyword' | 'type' | 'string' | 'number' | 'comment' | 'operator';

export interface SyntaxToken {
  kind: TokenKind;
  text: string;
}

const CODE_KEYWORDS = new Set([
  // V
  'fn',
  'pub',
  'mut',
  'struct',
  'enum',
  'interface',
  'module',
  'import',
  'return',
  'if',
  'else',
  'for',
  'in',
  'match',
  'or',
  'defer',
  'go',
  'spawn',
  'shared',
  'lock',
  'rlock',
  'unsafe',
  'const',
  'type',
  'true',
  'false',
  'none',
  'nil',
  'assert',
  'select',
  'break',
  'continue',
  'as',
  'is',
  // TS / JS / Python / Rust / Go / Shell
  'export',
  'default',
  'from',
  'let',
  'var',
  'function',
  'class',
  'extends',
  'implements',
  'async',
  'await',
  'try',
  'catch',
  'finally',
  'throw',
  'new',
  'switch',
  'case',
  'while',
  'do',
  'typeof',
  'keyof',
  'readonly',
  'null',
  'undefined',
  'void',
  'def',
  'elif',
  'with',
  'yield',
  'lambda',
  'pass',
  'raise',
  'package',
  'func',
  'range',
  'chan',
  'impl',
  'trait',
  'where',
  'use',
  'mod',
  'static',
  'extern',
  'local',
  'then',
  'fi',
  'done',
  'esac',
]);

const BUILTIN_TYPES = new Set([
  'string',
  'int',
  'i8',
  'i16',
  'i32',
  'i64',
  'u8',
  'u16',
  'u32',
  'u64',
  'f32',
  'f64',
  'bool',
  'rune',
  'usize',
  'isize',
  'voidptr',
  'byte',
  'number',
  'boolean',
  'unknown',
  'never',
  'any',
  'Promise',
  'Record',
  'Array',
  'Map',
  'Set',
  'Partial',
  'Readonly',
  'ReactNode',
  'Error',
]);

const HASH_COMMENT_LANGS = new Set(['Python', 'Shell', 'YAML', 'TOML']);

/**
 * Fast line-oriented tokenizer for developer-grade syntax highlighting without
 * heavy external parser bundles or raw HTML injection.
 */
export function tokenizeLine(line: string, language: string): SyntaxToken[] {
  if (!line) return [];
  if (language === 'Plain Text') return [{ kind: 'plain', text: line }];

  if (language === 'Markdown') {
    if (/^\s*#{1,6}\s/.test(line)) return [{ kind: 'keyword', text: line }];
    if (/^\s*```/.test(line)) return [{ kind: 'comment', text: line }];
    if (/^\s*[-*+]\s/.test(line) || /^\s*\d+\.\s/.test(line)) {
      const m = /^(\s*(?:[-*+]|\d+\.)\s)(.*)$/.exec(line);
      if (m)
        return [
          { kind: 'operator', text: m[1] ?? '' },
          { kind: 'plain', text: m[2] ?? '' },
        ];
    }
    return [{ kind: 'plain', text: line }];
  }

  const tokens: SyntaxToken[] = [];
  const allowHashComment = HASH_COMMENT_LANGS.has(language);
  const len = line.length;
  let i = 0;

  const push = (kind: TokenKind, text: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) prev.text += text;
    else tokens.push({ kind, text });
  };

  while (i < len) {
    const ch = line.charAt(i);
    const next = line.charAt(i + 1);

    // Line comments
    if ((ch === '/' && next === '/') || (allowHashComment && ch === '#')) {
      push('comment', line.slice(i));
      break;
    }

    // Inline block comment on single line
    if (ch === '/' && next === '*') {
      const end = line.indexOf('*/', i + 2);
      if (end >= 0) {
        push('comment', line.slice(i, end + 2));
        i = end + 2;
        continue;
      }
      push('comment', line.slice(i));
      break;
    }

    // Strings
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (line[j] === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      push('string', line.slice(i, j));
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line.charAt(i - 1)))) {
      let j = i + 1;
      while (j < len && /[0-9a-fA-FxXoObB._]/.test(line.charAt(j))) j += 1;
      push('number', line.slice(i, j));
      i = j;
      continue;
    }

    // Identifiers / keywords / types
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_$]/.test(line.charAt(j))) j += 1;
      const word = line.slice(i, j);
      if (language === 'JSON') {
        if (word === 'true' || word === 'false' || word === 'null') push('keyword', word);
        else push('plain', word);
      } else if (CODE_KEYWORDS.has(word)) {
        push('keyword', word);
      } else if (BUILTIN_TYPES.has(word) || (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1)) {
        push('type', word);
      } else {
        push('plain', word);
      }
      i = j;
      continue;
    }

    // Operators / punctuation
    if (/[=<>!+\-*/%&|^~?:{}[\]().,;@]/.test(ch)) {
      push('operator', ch);
      i += 1;
      continue;
    }

    push('plain', ch);
    i += 1;
  }

  return tokens;
}

export interface DiffLine {
  kind: 'meta' | 'hunk' | 'add' | 'del' | 'context';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export function parseUnifiedDiff(diff: string): DiffLine[] {
  if (!diff.trim()) return [];
  const rawLines = diff.split('\n');
  const out: DiffLine[] = [];
  let oldNum = 0;
  let newNum = 0;
  let inHunk = false;

  for (const line of rawLines) {
    if (line.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        oldNum = Number.parseInt(m[1] ?? '0', 10);
        newNum = Number.parseInt(m[2] ?? '0', 10);
        inHunk = true;
      }
      out.push({ kind: 'hunk', oldLine: null, newLine: null, text: line });
      continue;
    }
    if (!inHunk) {
      out.push({ kind: 'meta', oldLine: null, newLine: null, text: line });
      continue;
    }
    if (line.startsWith('+') && !line.startsWith('+++')) {
      out.push({ kind: 'add', oldLine: null, newLine: newNum, text: line });
      newNum += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      out.push({ kind: 'del', oldLine: oldNum, newLine: null, text: line });
      oldNum += 1;
    } else if (line.startsWith('\\')) {
      out.push({ kind: 'meta', oldLine: null, newLine: null, text: line });
    } else {
      out.push({ kind: 'context', oldLine: oldNum, newLine: newNum, text: line });
      oldNum += 1;
      newNum += 1;
    }
  }
  return out;
}
