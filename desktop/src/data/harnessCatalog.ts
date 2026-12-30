/**
 * Shared catalog of canonical reasoning effort levels and per-harness model /
 * effort defaults so every Desktop surface renders populated `<select>`
 * controls for every CLI harness and HTTP provider, even before or without live
 * API enrichment.
 */

export type CanonicalReasoningEffort = '' | 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface EffortOption {
  value: CanonicalReasoningEffort | string;
  label: string;
}

export interface HarnessModelOption {
  id: string;
  label: string;
  description?: string;
  supportedEfforts?: string[];
}

export interface RawHarnessModelEntry {
  id: string;
  label?: string;
  name?: string;
  description?: string;
  supported_efforts?: readonly string[];
  supportedEfforts?: readonly string[];
}

export const CANONICAL_EFFORT_OPTIONS: readonly EffortOption[] = [
  { value: '', label: 'Default' },
  { value: 'none', label: 'None' },
  { value: 'minimal', label: 'Minimal' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra High' },
  { value: 'max', label: 'Max' },
];

const EFFORT_LABELS: Record<string, string> = {
  '': 'Default',
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max',
};

const HARNESS_DEFAULT_EFFORTS: Record<string, readonly CanonicalReasoningEffort[]> = {
  'claude-code': ['low', 'medium', 'high', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh'],
  agy: ['none', 'low', 'medium', 'high'],
  'copilot-cli': ['low', 'medium', 'high', 'xhigh'],
  'cursor-agent': ['low', 'medium', 'high', 'xhigh'],
  opencode: ['low', 'medium', 'high', 'max'],
  muse: ['low', 'medium', 'high'],
  pi: ['low', 'medium', 'high'],
  goose: ['low', 'medium', 'high'],
  aider: ['low', 'medium', 'high'],
  'qwen-code': ['none', 'low', 'medium', 'high'],
  anthropic: ['low', 'medium', 'high', 'max'],
  openai: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
  'openai-responses': ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
  gemini: ['none', 'low', 'medium', 'high'],
  veasel: ['low', 'medium', 'high'],
};

const DEFAULT_EFFORTS: readonly CanonicalReasoningEffort[] = ['low', 'medium', 'high'];

const HARNESS_FALLBACK_MODELS: Record<string, readonly HarnessModelOption[]> = {
  'claude-code': [
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
    { id: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
    { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
    { id: 'claude-opus-4-5', label: 'Claude Opus 4.5' },
    { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
  ],
  codex: [
    { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' },
    { id: 'gpt-5.2-codex', label: 'GPT-5.2 Codex' },
    { id: 'gpt-5-codex', label: 'GPT-5 Codex' },
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'o4-mini', label: 'o4-mini' },
    { id: 'o3', label: 'o3' },
  ],
  agy: [
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { id: 'gemini-3-pro', label: 'Gemini 3 Pro' },
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
    { id: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
  ],
  'copilot-cli': [
    { id: 'claude-sonnet-4.5', label: 'Claude Sonnet 4.5' },
    { id: 'claude-opus-4.5', label: 'Claude Opus 4.5' },
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'gpt-5.2-codex', label: 'GPT-5.2 Codex' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
  'cursor-agent': [
    { id: 'auto', label: 'Auto' },
    { id: 'claude-4.5-sonnet', label: 'Claude 4.5 Sonnet' },
    { id: 'claude-4.5-opus', label: 'Claude 4.5 Opus' },
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
  opencode: [
    { id: 'anthropic/claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
    { id: 'anthropic/claude-opus-4-5', label: 'Claude Opus 4.5' },
    { id: 'openai/gpt-5', label: 'GPT-5' },
    { id: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
  muse: [
    { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
  pi: [
    { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
    { id: 'claude-opus-4-5', label: 'Claude Opus 4.5' },
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
  goose: [
    { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
  aider: [
    { id: 'sonnet', label: 'Claude Sonnet' },
    { id: 'opus', label: 'Claude Opus' },
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'o3', label: 'o3' },
    { id: 'deepseek/deepseek-reasoner', label: 'DeepSeek Reasoner' },
  ],
  'qwen-code': [
    { id: 'qwen3-coder-plus', label: 'Qwen3 Coder Plus' },
    { id: 'qwen3-coder-flash', label: 'Qwen3 Coder Flash' },
    { id: 'qwen-max', label: 'Qwen Max' },
  ],
  anthropic: [
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
    { id: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
    { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
    { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' },
  ],
  openai: [
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'gpt-5-mini', label: 'GPT-5 Mini' },
    { id: 'o3', label: 'o3' },
    { id: 'o4-mini', label: 'o4-mini' },
  ],
  'openai-responses': [
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'gpt-5-mini', label: 'GPT-5 Mini' },
    { id: 'o3', label: 'o3' },
    { id: 'o4-mini', label: 'o4-mini' },
  ],
  gemini: [
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  ],
  openrouter: [
    { id: 'anthropic/claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
    { id: 'openai/gpt-5', label: 'GPT-5' },
    { id: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
  veasel: [
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
    { id: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
};

const GENERIC_FALLBACK_MODELS: readonly HarnessModelOption[] = [
  { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' },
  { id: 'gpt-5', label: 'GPT-5' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
];

export const ALL_CLI_HARNESS_IDS = [
  'claude-code',
  'codex',
  'agy',
  'copilot-cli',
  'cursor-agent',
  'opencode',
  'muse',
  'pi',
  'goose',
  'aider',
  'qwen-code',
] as const;

export function normalizeHarnessKey(harnessOrProvider: string): string {
  const raw = harnessOrProvider.trim().toLowerCase();
  if (raw === 'claude') return 'claude-code';
  if (raw === 'gemini-cli') return 'agy';
  return raw;
}

export function effortLabel(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (normalized in EFFORT_LABELS) {
    return EFFORT_LABELS[normalized]!;
  }
  return normalized ? normalized[0]!.toUpperCase() + normalized.slice(1) : 'Default';
}

export function getSupportedEffortsForHarness(harnessOrProvider: string, fromApi?: readonly string[]): string[] {
  if (Array.isArray(fromApi) && fromApi.length > 0) {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of fromApi) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim().toLowerCase();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
    if (out.length > 0) return out;
  }
  const key = normalizeHarnessKey(harnessOrProvider);
  const defaults = HARNESS_DEFAULT_EFFORTS[key] ?? DEFAULT_EFFORTS;
  return [...defaults];
}

export function getEffortOptionsForHarness(
  harnessOrProvider: string,
  fromApi?: readonly string[],
  currentEffort?: string | null,
): EffortOption[] {
  const supported = getSupportedEffortsForHarness(harnessOrProvider, fromApi);
  const options: EffortOption[] = [{ value: '', label: 'Default' }];
  const seen = new Set<string>(['']);
  for (const effort of supported) {
    if (seen.has(effort)) continue;
    seen.add(effort);
    options.push({ value: effort, label: effortLabel(effort) });
  }
  const current = currentEffort?.trim().toLowerCase() ?? '';
  if (current && !seen.has(current)) {
    options.push({ value: current, label: effortLabel(current) });
  }
  return options;
}

export function getFallbackModelsForHarness(harnessOrProvider: string): HarnessModelOption[] {
  const key = normalizeHarnessKey(harnessOrProvider);
  const list = HARNESS_FALLBACK_MODELS[key] ?? GENERIC_FALLBACK_MODELS;
  return list.map((entry) => ({ ...entry }));
}

/**
 * Merges API-returned models (preserved first) with curated fallback models for
 * the given harness/provider, deduplicated by model ID and excluding the
 * placeholder `'default'` sentinel.
 */
export function mergeHarnessModels(
  harnessOrProvider: string,
  apiModels?: readonly RawHarnessModelEntry[],
  options?: { includeCurrentModel?: string | null },
): HarnessModelOption[] {
  const seen = new Set<string>();
  const merged: HarnessModelOption[] = [];

  const pushEntry = (entry: RawHarnessModelEntry) => {
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id || id === 'default' || seen.has(id)) return;
    seen.add(id);
    const label = (entry.label || entry.name || id).trim() || id;
    const rawEfforts = entry.supportedEfforts ?? entry.supported_efforts;
    const supportedEfforts = Array.isArray(rawEfforts)
      ? rawEfforts.filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
      : undefined;
    merged.push({
      id,
      label,
      ...(entry.description ? { description: entry.description } : {}),
      ...(supportedEfforts && supportedEfforts.length > 0 ? { supportedEfforts } : {}),
    });
  };

  if (Array.isArray(apiModels)) {
    for (const entry of apiModels) {
      if (entry && typeof entry === 'object') pushEntry(entry);
    }
  }

  for (const fallback of getFallbackModelsForHarness(harnessOrProvider)) {
    pushEntry(fallback);
  }

  const current = options?.includeCurrentModel?.trim() ?? '';
  if (current && current !== 'default' && !seen.has(current)) {
    merged.unshift({ id: current, label: current });
  }

  return merged;
}
