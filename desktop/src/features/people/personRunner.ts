import type { ModelInfo, Person, ProviderInfo } from '../../lib/api';
import type { PtyCreateOptions } from '../../types/desktop-bridge';

export type InitialPromptMode =
  'positional' | 'opencode-mini' | 'copilot-interactive' | 'agy-interactive' | 'unsupported';

const INTERACTIVE_CLI_RUNNERS = new Set([
  'claude',
  'claude-code',
  'codex',
  'opencode',
  'agy',
  'copilot',
  'copilot-cli',
  'cursor-agent',
  'muse',
  'pi',
  'goose',
  'aider',
  'qwen-code',
]);

/** Whether a runner ID maps to a local interactive CLI binary rather than `custom` or an HTTP AI provider. */
export function isInteractiveCliRunner(runnerId: string, harness?: string): boolean {
  if (harness === 'custom') return false;
  return INTERACTIVE_CLI_RUNNERS.has(runnerId);
}

/** Runner prompt support is explicit: unknown CLIs open normally and never receive guessed flags. */
export function initialPromptMode(providerId: string): InitialPromptMode {
  switch (providerId) {
    case 'claude':
    case 'claude-code':
    case 'codex':
    case 'cursor-agent':
    case 'muse':
      return 'positional';
    case 'opencode':
      return 'opencode-mini';
    case 'copilot':
    case 'copilot-cli':
      return 'copilot-interactive';
    case 'agy':
      return 'agy-interactive';
    default:
      return 'unsupported';
  }
}

export function personInitialPrompt(person: Person, task: string): string | null {
  if (!task.trim()) return null;
  return `Role: ${person.role}\nConfigured goal: ${person.goal}\n\nTask for this session:\n${task.trim()}`;
}

/** Build an argv-only PTY launch from real Toolkit runner discovery. */
export function personSessionOptions(
  person: Person,
  provider: ProviderInfo,
  model: ModelInfo | undefined,
  cwd: string,
  projectId: string,
  task = '',
): PtyCreateOptions | null {
  if (!provider.available || provider.id === 'skeleton' || !provider.bin || !cwd) return null;
  if (person.harness === 'custom' || provider.id === 'custom' || provider.id === 'veasel') return null;
  const args = model?.model && model.model !== 'default' ? ['--model', model.model] : [];
  const prompt = personInitialPrompt(person, task);
  switch (initialPromptMode(provider.id)) {
    case 'positional':
      if (prompt) args.push(prompt);
      break;
    case 'opencode-mini':
      if (prompt) args.unshift('mini');
      if (prompt) args.push('--prompt', prompt);
      break;
    case 'copilot-interactive':
      if (prompt) args.push('--interactive', prompt);
      break;
    case 'agy-interactive':
      if (prompt) args.push('--prompt-interactive', prompt);
      break;
    case 'unsupported':
      break;
  }
  return {
    agent: person.name,
    personId: person.id,
    projectId,
    provider: provider.id,
    model: model?.model,
    cmd: provider.bin,
    args,
    cwd,
    ...(person.budget?.max_seconds ? { maxSeconds: person.budget.max_seconds } : {}),
  };
}
