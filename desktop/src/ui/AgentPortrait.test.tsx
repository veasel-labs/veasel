import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setVisualRegister } from '../design/theme';
import { AgentPortrait, agentPortraitSrc, resolveAgentArchetype } from './AgentPortrait';

describe('resolveAgentArchetype', () => {
  it('maps explicit role keywords to the matching Veasel hero archetype', () => {
    expect(resolveAgentArchetype('System Architect')).toBe('architect');
    expect(resolveAgentArchetype('Security Audit Guard')).toBe('security');
    expect(resolveAgentArchetype('PR Code Reviewer')).toBe('reviewer');
    expect(resolveAgentArchetype('Feature Implementer')).toBe('implementer');
  });

  it('deterministically maps arbitrary session IDs to a stable archetype', () => {
    const first = resolveAgentArchetype('sess_01JABC999XYZ');
    const second = resolveAgentArchetype('sess_01JABC999XYZ');
    expect(first).toBe(second);
    expect(['architect', 'implementer', 'reviewer', 'security']).toContain(first);
  });

  it('defaults empty or missing seeds to implementer', () => {
    expect(resolveAgentArchetype('')).toBe('implementer');
    expect(resolveAgentArchetype(null)).toBe('implementer');
    expect(resolveAgentArchetype(undefined)).toBe('implementer');
  });
});

describe('AgentPortrait', () => {
  afterEach(() => {
    window.localStorage.clear();
    setVisualRegister('workshop');
  });

  it('renders geometric SVG emblem instead of portrait image in executive visual register', () => {
    setVisualRegister('executive');
    const { container } = render(
      <AgentPortrait seed="Security Sentinel" size={28} status="idle" label="Security Sentinel" />,
    );
    const frame = screen.getByRole('img', { name: 'Security Sentinel' });
    expect(frame).toHaveAttribute('data-register', 'executive');
    expect(container.querySelector('img')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toBeInTheDocument();
  });

  it('renders the expected world-art webp source and status attributes', () => {
    const { container } = render(
      <AgentPortrait seed="Security Sentinel" size={32} status="needs_you" label="Security Sentinel" />,
    );
    const frame = screen.getByRole('img', { name: 'Security Sentinel' });
    expect(frame).toHaveAttribute('data-archetype', 'security');
    expect(frame).toHaveAttribute('data-critter', 'lantern');
    expect(frame).toHaveAttribute('data-size', '32');
    expect(frame).toHaveAttribute('data-status', 'needs_you');

    const img = container.querySelector('img');
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute('src', agentPortraitSrc('security'));
  });

  it('falls back cleanly to a geometric emblem when the portrait image errors', () => {
    const { container } = render(<AgentPortrait archetype="architect" size={24} status="running" />);
    const img = container.querySelector('img');
    expect(img).toBeInTheDocument();

    fireEvent.error(img!);

    expect(container.querySelector('img')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toBeInTheDocument();
  });

  it('resets fallback state when the archetype changes to a different portrait', () => {
    const { container, rerender } = render(<AgentPortrait archetype="reviewer" size={28} />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('svg')).toBeInTheDocument();

    rerender(<AgentPortrait archetype="implementer" size={28} />);
    const img = container.querySelector('img');
    expect(img).toBeInTheDocument();
    expect(img).toHaveAttribute('src', agentPortraitSrc('implementer'));
  });
});
