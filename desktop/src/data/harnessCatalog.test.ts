import { describe, expect, it } from 'vitest';
import {
  ALL_CLI_HARNESS_IDS,
  CANONICAL_EFFORT_OPTIONS,
  effortLabel,
  getEffortOptionsForHarness,
  getFallbackModelsForHarness,
  getSupportedEffortsForHarness,
  mergeHarnessModels,
  normalizeHarnessKey,
} from './harnessCatalog';

describe('harnessCatalog', () => {
  it('exposes canonical reasoning effort options with Default first', () => {
    expect(CANONICAL_EFFORT_OPTIONS.map((o) => o.value)).toEqual([
      '',
      'none',
      'minimal',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);
    expect(effortLabel('')).toBe('Default');
    expect(effortLabel('xhigh')).toBe('Extra High');
    expect(effortLabel('max')).toBe('Max');
    expect(effortLabel('high')).toBe('High');
  });

  it('normalizes claude and gemini-cli aliases consistently', () => {
    expect(normalizeHarnessKey('claude')).toBe('claude-code');
    expect(normalizeHarnessKey('claude-code')).toBe('claude-code');
    expect(normalizeHarnessKey('gemini-cli')).toBe('agy');
    expect(normalizeHarnessKey('AGY')).toBe('agy');
  });

  it('provides non-empty curated models and supported efforts for every CLI harness', () => {
    for (const harness of ALL_CLI_HARNESS_IDS) {
      const models = getFallbackModelsForHarness(harness);
      expect(models.length, `${harness} fallback models`).toBeGreaterThan(0);
      expect(models.every((m) => Boolean(m.id) && m.id !== 'default' && Boolean(m.label))).toBe(true);

      const efforts = getSupportedEffortsForHarness(harness);
      expect(efforts.length, `${harness} supported efforts`).toBeGreaterThan(0);

      const options = getEffortOptionsForHarness(harness);
      expect(options[0]).toEqual({ value: '', label: 'Default' });
      expect(options.length).toBeGreaterThan(1);
    }
  });

  it('prefers API-supplied supported_efforts when non-empty and falls back when empty', () => {
    expect(getSupportedEffortsForHarness('codex', ['low', 'xhigh', 'low'])).toEqual(['low', 'xhigh']);
    expect(getSupportedEffortsForHarness('codex', [])).toEqual(['minimal', 'low', 'medium', 'high', 'xhigh']);
  });

  it('merges API models first, deduplicates by id, drops default sentinel, and preserves fallbacks', () => {
    const merged = mergeHarnessModels('claude-code', [
      { id: 'default', name: 'Default' },
      { id: 'claude-custom-live', name: 'Claude Live', supported_efforts: ['low', 'high'] },
      { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6 Live' },
    ]);

    expect(merged[0]).toEqual({
      id: 'claude-custom-live',
      label: 'Claude Live',
      supportedEfforts: ['low', 'high'],
    });
    expect(merged[1]).toEqual({
      id: 'claude-sonnet-4-6',
      label: 'Claude Sonnet 4.6 Live',
    });
    expect(merged.filter((m) => m.id === 'claude-sonnet-4-6')).toHaveLength(1);
    expect(merged.some((m) => m.id === 'default')).toBe(false);
    expect(merged.some((m) => m.id === 'claude-opus-4-6')).toBe(true);
  });

  it('includes includeCurrentModel when a custom model id is saved on an active thread', () => {
    const merged = mergeHarnessModels('codex', [], { includeCurrentModel: 'my-custom-codex-v1' });
    expect(merged[0]).toEqual({ id: 'my-custom-codex-v1', label: 'my-custom-codex-v1' });
  });
});
