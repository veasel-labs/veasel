export const DEFAULT_BANNED_HYPE_PHRASES = [
  'delve',
  'game-changer',
  'game changer',
  'revolutionize',
  'tapestry',
  'unlock the power',
  'paradigm shift',
  'supercharge',
  'synergy',
  'elevate your',
  'unleash the',
  'reimagine',
  'next-generation ai',
] as const;

export interface LiveCopyWarning {
  rule: 'em_dash' | 'double_hyphen_dash' | 'ai_hype' | 'private_source_leak';
  message: string;
}

export function lintCopyLive(
  text: string,
  options: { banEmDashes?: boolean; extraBannedPhrases?: readonly string[] } = {},
): LiveCopyWarning[] {
  const warnings: LiveCopyWarning[] = [];
  const banEm = options.banEmDashes ?? true;
  if (banEm && text.includes('—')) {
    warnings.push({
      rule: 'em_dash',
      message: 'Em dash (—) is banned in personal social copy.',
    });
  }
  if (banEm && /(?:^|\s)--(?:\s|$)/.test(text)) {
    warnings.push({
      rule: 'double_hyphen_dash',
      message: 'Double-hyphen em-dash substitute (--) is banned in personal social copy.',
    });
  }
  const low = text.toLowerCase();
  const phrases = new Set<string>([
    ...DEFAULT_BANNED_HYPE_PHRASES,
    ...(options.extraBannedPhrases ?? []).map((p) => p.trim().toLowerCase()).filter(Boolean),
  ]);
  for (const phrase of phrases) {
    if (low.includes(phrase)) {
      warnings.push({
        rule: 'ai_hype',
        message: `Generic AI hype phrase "${phrase}" detected.`,
      });
    }
  }
  for (const forbidden of ['nanlabs', 'skypiea', '.audit-private']) {
    if (low.includes(forbidden)) {
      warnings.push({
        rule: 'private_source_leak',
        message: `Private/client identifier "${forbidden}" is strictly forbidden in social copy.`,
      });
    }
  }
  return warnings;
}
