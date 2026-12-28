import { useState, type ReactNode } from 'react';
import { useAppearance } from '../design/theme';
import styles from './ui.module.css';

export type AgentArchetype = 'architect' | 'implementer' | 'reviewer' | 'security';
export type AgentPortraitSize = 24 | 28 | 32;
export type AgentPortraitStatus = 'idle' | 'running' | 'needs_you' | 'error';

const ARCHETYPES: readonly AgentArchetype[] = ['architect', 'implementer', 'reviewer', 'security'];

const ARCHETYPE_LABEL: Record<AgentArchetype, string> = {
  architect: 'Architect',
  implementer: 'Implementer',
  reviewer: 'Reviewer',
  security: 'Security',
};

export type ArchetypeCritterMotif = 'owl' | 'cat' | 'hedgehog' | 'lantern';

export const ARCHETYPE_CRITTER: Record<AgentArchetype, ArchetypeCritterMotif> = {
  architect: 'owl',
  implementer: 'cat',
  reviewer: 'hedgehog',
  security: 'lantern',
};

const FALLBACK_EMBLEMS: Record<AgentArchetype, ReactNode> = {
  architect: (
    <>
      <polygon points="8,2 13.5,5.25 13.5,10.75 8,14 2.5,10.75 2.5,5.25" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  implementer: (
    <>
      <path d="M5 4.75 2 8l3 3.25" />
      <path d="M11 4.75 14 8l-3 3.25" />
      <path d="M9.25 3.5 6.75 12.5" />
    </>
  ),
  reviewer: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="m5.5 8.25 1.75 1.75 3.5-3.75" />
    </>
  ),
  security: (
    <>
      <path d="M8 2 13 4.25v3.6c0 3.05-2.1 5.2-5 6.15-2.9-.95-5-3.1-5-6.15v-3.6L8 2Z" />
      <path d="M8 5.5v3.25" />
      <circle cx="8" cy="10.75" r="0.6" fill="currentColor" stroke="none" />
    </>
  ),
};

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Deterministically maps any agent role, session title, provider, or ID to one
 * of the four Veasel Hero Archetypes (`architect`, `implementer`, `reviewer`, `security`).
 */
export function resolveAgentArchetype(hint?: string | null): AgentArchetype {
  const normalized = (hint ?? '').trim().toLowerCase();
  if (!normalized) return 'implementer';

  if (/\b(secur\w*|guard|shield|sentinel|auth\w*|owasp|vuln\w*|threat|policy)\b/.test(normalized)) {
    return 'security';
  }
  if (/\b(review\w*|audit\w*|qa|test\w*|verif\w*|critic|lint\w*)\b/.test(normalized)) {
    return 'reviewer';
  }
  if (/\b(architect\w*|plan\w*|design\w*|spec\w*|lead|orchestrat\w*|strateg\w*)\b/.test(normalized)) {
    return 'architect';
  }
  if (/\b(implement\w*|build\w*|code|coder|fix\w*|feat\w*|dev\w*|engineer\w*|refactor\w*)\b/.test(normalized)) {
    return 'implementer';
  }

  return ARCHETYPES[hashSeed(normalized) % ARCHETYPES.length] ?? 'implementer';
}

export function agentPortraitSrc(archetype: AgentArchetype): string {
  return `./world-art/portrait-${archetype}.webp`;
}

export interface AgentPortraitProps {
  /** Role, title, provider, or session ID used to pick an archetype deterministically. */
  seed?: string | null;
  /** Explicit archetype override. */
  archetype?: AgentArchetype;
  /** Frame dimension in pixels (`24`, `28`, or `32`). */
  size?: AgentPortraitSize;
  /** Optional status ring (`running` cyan, `needs_you` amber pulse, `error` rose). */
  status?: AgentPortraitStatus;
  /** Accessible label. Omit when rendered inside a labelled button or heading. */
  label?: string;
  className?: string;
}

export function AgentPortrait({ seed, archetype, size = 28, status = 'idle', label, className }: AgentPortraitProps) {
  const { visualRegister } = useAppearance();
  const resolved = archetype ?? resolveAgentArchetype(seed);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = agentPortraitSrc(resolved);
  const showFallback = visualRegister === 'executive' || failedSrc === src;
  const decorative = !label;

  return (
    <span
      className={className ? `${styles.agentPortrait} ${className}` : styles.agentPortrait}
      data-archetype={resolved}
      data-critter={ARCHETYPE_CRITTER[resolved]}
      data-register={visualRegister}
      data-size={size}
      data-status={status}
      aria-hidden={decorative ? 'true' : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      title={label ?? `${ARCHETYPE_LABEL[resolved]} archetype`}
    >
      {showFallback ? (
        <svg
          className={styles.agentPortraitFallback}
          viewBox="0 0 16 16"
          width={Math.round(size * 0.56)}
          height={Math.round(size * 0.56)}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {FALLBACK_EMBLEMS[resolved]}
        </svg>
      ) : (
        <img
          className={styles.agentPortraitImg}
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(src)}
        />
      )}
    </span>
  );
}
