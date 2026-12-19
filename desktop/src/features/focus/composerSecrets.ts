/**
 * Pasted-secret guard for Focus Composer 3.0.
 *
 * Scans pasted clipboard text for high-confidence API keys, personal access
 * tokens, AWS access key IDs, and PEM private keys so operators can redact
 * credentials before sending them to an LLM provider.
 */

export interface SecretMatch {
  readonly kind: string;
  readonly preview: string;
  readonly matchText: string;
}

interface SecretPattern {
  readonly kind: string;
  readonly regex: RegExp;
}

const SECRET_PATTERNS: readonly SecretPattern[] = [
  {
    kind: 'Private key block',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/,
  },
  { kind: 'Anthropic API key', regex: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/ },
  { kind: 'OpenAI / API secret key', regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/ },
  { kind: 'GitHub token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { kind: 'GitHub fine-grained token', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { kind: 'Slack token', regex: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/ },
  { kind: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: 'Bearer token', regex: /\bBearer\s+[A-Za-z0-9._-]{24,}\b/ },
];

function maskMatch(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 10) return '[REDACTED]';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

export function detectPastedSecret(text: string): SecretMatch | null {
  if (!text) return null;
  for (const { kind, regex } of SECRET_PATTERNS) {
    const match = regex.exec(text);
    if (match && match[0]) {
      return {
        kind,
        matchText: match[0],
        preview: maskMatch(match[0]),
      };
    }
  }
  return null;
}

export function redactSecretsInText(text: string): string {
  let out = text;
  for (const { regex } of SECRET_PATTERNS) {
    const globalRegex = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
    out = out.replace(globalRegex, (found) => {
      if (found.startsWith('-----BEGIN')) return '[REDACTED PRIVATE KEY]';
      if (found.startsWith('Bearer ')) return 'Bearer [REDACTED]';
      return '[REDACTED_SECRET]';
    });
  }
  return out;
}
