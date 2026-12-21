import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BRAND_META, BrandMark, resolveBrandKey, type BrandKey } from './BrandMark';

describe('resolveBrandKey', () => {
  it('resolves AI provider and harness aliases to canonical keys', () => {
    expect(resolveBrandKey('claude')).toBe('claude');
    expect(resolveBrandKey('claude-code')).toBe('claude');
    expect(resolveBrandKey('anthropic')).toBe('claude');
    expect(resolveBrandKey('openai')).toBe('openai');
    expect(resolveBrandKey('codex')).toBe('openai');
    expect(resolveBrandKey('gpt')).toBe('openai');
    expect(resolveBrandKey('meta')).toBe('meta');
    expect(resolveBrandKey('muse')).toBe('meta');
    expect(resolveBrandKey('cursor')).toBe('cursor');
    expect(resolveBrandKey('cursor-agent')).toBe('cursor');
    expect(resolveBrandKey('gemini')).toBe('gemini');
    expect(resolveBrandKey('agy')).toBe('gemini');
    expect(resolveBrandKey('antigravity')).toBe('gemini');
    expect(resolveBrandKey('google')).toBe('gemini');
    expect(resolveBrandKey('opencode')).toBe('opencode');
    expect(resolveBrandKey('copilot')).toBe('copilot');
    expect(resolveBrandKey('copilot-cli')).toBe('copilot');
    expect(resolveBrandKey('llama')).toBe('llama');
    expect(resolveBrandKey('llama-v')).toBe('llama');
    expect(resolveBrandKey('ollama')).toBe('llama');
    expect(resolveBrandKey('veasel')).toBe('veasel');
  });

  it('resolves social platform aliases to canonical keys', () => {
    expect(resolveBrandKey('x')).toBe('x');
    expect(resolveBrandKey('twitter')).toBe('x');
    expect(resolveBrandKey('X (Twitter)')).toBe('x');
    expect(resolveBrandKey('youtube')).toBe('youtube');
    expect(resolveBrandKey('YouTube (Data API v3)')).toBe('youtube');
    expect(resolveBrandKey('linkedin')).toBe('linkedin');
    expect(resolveBrandKey('discord')).toBe('discord');
    expect(resolveBrandKey('github')).toBe('github');
    expect(resolveBrandKey('github-discussions')).toBe('github');
    expect(resolveBrandKey('bluesky')).toBe('bluesky');
    expect(resolveBrandKey('mastodon')).toBe('mastodon');
    expect(resolveBrandKey('reddit')).toBe('reddit');
    expect(resolveBrandKey('instagram')).toBe('instagram');
  });

  it('resolves creative studio tool aliases and mcp prefixes to canonical keys', () => {
    expect(resolveBrandKey('kdenlive')).toBe('kdenlive');
    expect(resolveBrandKey('kdenlive-mcp')).toBe('kdenlive');
    expect(resolveBrandKey('mcp:kdenlive-mcp')).toBe('kdenlive');
    expect(resolveBrandKey('blender')).toBe('blender');
    expect(resolveBrandKey('blender-mcp')).toBe('blender');
    expect(resolveBrandKey('obs')).toBe('obs');
    expect(resolveBrandKey('obs-studio')).toBe('obs');
    expect(resolveBrandKey('reaper')).toBe('reaper');
    expect(resolveBrandKey('inkscape')).toBe('inkscape');
    expect(resolveBrandKey('gimp')).toBe('gimp');
    expect(resolveBrandKey('krita')).toBe('krita');
    expect(resolveBrandKey('ffmpeg')).toBe('ffmpeg');
    expect(resolveBrandKey('ffmpeg-mcp')).toBe('ffmpeg');
  });

  it('normalizes whitespace/case and returns null for unknown or empty inputs', () => {
    expect(resolveBrandKey('  Claude Code  ')).toBe('claude');
    expect(resolveBrandKey('CURSOR_AGENT')).toBe('cursor');
    expect(resolveBrandKey('')).toBeNull();
    expect(resolveBrandKey(null)).toBeNull();
    expect(resolveBrandKey(undefined)).toBeNull();
    expect(resolveBrandKey('unknown-custom-tool')).toBeNull();
  });
});

describe('BrandMark', () => {
  it('renders crisp inline 24x24 SVG without external URLs for every registered brand', () => {
    const allBrands = Object.keys(BRAND_META) as BrandKey[];
    expect(allBrands.length).toBeGreaterThanOrEqual(26);

    for (const key of allBrands) {
      const { container, unmount } = render(<BrandMark brand={key} size={18} tinted />);
      const svg = container.querySelector('svg');
      expect(svg).toBeInTheDocument();
      expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
      expect(svg).toHaveAttribute('width', '18');
      expect(svg).toHaveAttribute('height', '18');
      expect(svg).toHaveAttribute('data-brand', key);
      expect(svg).toHaveAttribute('data-tinted', 'true');
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg).not.toHaveAttribute('role');
      expect(container.querySelector('img')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('supports standalone accessible role="img" and aria-label when label prop is provided', () => {
    const { container } = render(<BrandMark brand="claude-code" size={20} label="Claude Code" />);
    const img = screen.getByRole('img', { name: 'Claude Code' });
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute('data-brand', 'claude');
    expect(img).not.toHaveAttribute('aria-hidden');
    expect(img).not.toHaveAttribute('data-tinted');
    expect(container.querySelector('svg')).toBe(img);
  });

  it('renders nothing for unrecognized brands without throwing', () => {
    const { container } = render(<BrandMark brand="nonexistent-provider" />);
    expect(container.querySelector('svg')).not.toBeInTheDocument();
  });
});
