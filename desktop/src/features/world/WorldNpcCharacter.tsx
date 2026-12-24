import type { CSSProperties } from 'react';
import type { ResolvedPersonNpcAppearance } from '../people/avatar';
import { worldArtUrl } from './dioramaConfig';
import type { NpcFacing, NpcVisualState } from './npcMovement';
import type { NpcEmote } from './worldPhysicsEngine';
import styles from './worldDiorama.module.css';

export interface WorldNpcCharacterProps {
  appearance: Partial<ResolvedPersonNpcAppearance>;
  state: NpcVisualState;
  facing?: NpcFacing;
  standby?: boolean;
  size?: 'map' | 'preview';
  jumpZ?: number;
  shadowScale?: number;
  emote?: NpcEmote;
  className?: string;
}

const SPRITE_ART_MAP: Record<string, string> = {
  architect: 'hero-lyra-fullbody.webp',
  implementer: 'hero-rowan-fullbody.webp',
  reviewer: 'hero-sora-fullbody.webp',
  security: 'hero-kael-fullbody.webp',
  director: 'hero-mina-fullbody.webp',
  curator: 'hero-theo-fullbody.webp',
};

const CHARACTER_ART_FALLBACK: Record<string, string> = {
  scholar: 'hero-lyra-fullbody.webp',
  maker: 'hero-rowan-fullbody.webp',
  scout: 'hero-sora-fullbody.webp',
  keeper: 'hero-kael-fullbody.webp',
};

function resolveNpcSpriteArt(appearance: Partial<ResolvedPersonNpcAppearance>): string {
  const spriteKey = (appearance.sprite ?? '').trim().toLowerCase();
  if (spriteKey && SPRITE_ART_MAP[spriteKey]) {
    return worldArtUrl(SPRITE_ART_MAP[spriteKey]!);
  }
  if (appearance.outfit === 'studio-jacket' || appearance.hat === 'beret') {
    return worldArtUrl('hero-mina-fullbody.webp');
  }
  if (appearance.accessory === 'quill') {
    return worldArtUrl('hero-theo-fullbody.webp');
  }
  const charKey = (appearance.character ?? 'maker').trim().toLowerCase();
  return worldArtUrl(CHARACTER_ART_FALLBACK[charKey] ?? 'hero-rowan-fullbody.webp');
}

const EMOTE_GLYPHS: Record<Exclude<NpcEmote, null>, string> = {
  wave: '👋',
  spark: '✦',
  idea: '💡',
  heart: '♥',
  music: '♪',
  alert: '!',
};

export function WorldNpcCharacter({
  appearance,
  state,
  facing = 'right',
  standby = false,
  size = 'map',
  jumpZ = 0,
  shadowScale = 1,
  emote = null,
  className,
}: WorldNpcCharacterProps) {
  const accent = appearance.accent ?? '#f5a623';
  const sprite = appearance.sprite ?? 'implementer';
  const spriteSrc = resolveNpcSpriteArt(appearance);
  const width = size === 'preview' ? 68 : 54;
  const height = size === 'preview' ? 90 : 72;
  const clampedJump = Math.max(0, Math.min(28, jumpZ));
  const clampedShadow = Math.max(0.5, Math.min(1.1, shadowScale));

  return (
    <span
      className={[styles.npcSpriteRoot, className].filter(Boolean).join(' ')}
      data-npc-state={state}
      data-facing={facing}
      data-standby={standby ? 'true' : undefined}
      data-jumping={clampedJump > 0.2 ? 'true' : undefined}
      data-sprite={sprite}
      data-testid="world-npc-sprite"
      style={
        {
          '--npc-accent': accent,
          width: `${width}px`,
          height: `${height}px`,
        } as CSSProperties
      }
    >
      {emote ? (
        <span className={styles.npcEmoteBadge} data-testid="npc-emote-badge" aria-hidden="true">
          {EMOTE_GLYPHS[emote]}
        </span>
      ) : null}

      {/* Ground contact shadow and role aura ring */}
      <span
        className={styles.npcGroundShadowWrap}
        aria-hidden="true"
        style={{ transform: `scale(${clampedShadow.toFixed(3)})` }}
      >
        <span className={styles.npcGroundShadow} />
        <span className={styles.npcGroundRing} />
      </span>

      {/* Physics jump hop + animation wrapper */}
      <span
        className={styles.npcFigureHop}
        style={clampedJump > 0.05 ? { transform: `translateY(${(-clampedJump * 0.65).toFixed(2)}px)` } : undefined}
      >
        {state === 'attention' ? (
          <span className={styles.npcAttentionPill} aria-hidden="true">
            !
          </span>
        ) : null}

        {state === 'working' ? (
          <span className={styles.npcWorkSparksOverlay} aria-hidden="true">
            <span className={styles.npcSparkDotA} />
            <span className={styles.npcSparkDotB} />
          </span>
        ) : null}

        <span className={styles.npcBodyBob}>
          <img
            src={spriteSrc}
            alt=""
            aria-hidden="true"
            width={width}
            height={height}
            draggable={false}
            className={styles.npcArtImage}
          />
        </span>
      </span>
    </span>
  );
}
