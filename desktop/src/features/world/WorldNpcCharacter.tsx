import type { CSSProperties } from 'react';
import type { ResolvedPersonNpcAppearance } from '../people/avatar';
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

const CHARACTER_PALETTES: Record<string, { skin: string; skinShade: string; hair: string; boots: string }> = {
  scout: { skin: '#f3c6a5', skinShade: '#d89b74', hair: '#5b3a29', boots: '#3f2e26' },
  maker: { skin: '#eab690', skinShade: '#c88c65', hair: '#b8532a', boots: '#2f292b' },
  scholar: { skin: '#f5d2b8', skinShade: '#d8a684', hair: '#2e3a59', boots: '#352d42' },
  keeper: { skin: '#d89e76', skinShade: '#b2754e', hair: '#1e2430', boots: '#242936' },
};

const OUTFIT_PALETTES: Record<string, { primary: string; secondary: string; trim: string }> = {
  'hearth-robe': { primary: '#2d4568', secondary: '#1c2b44', trim: '#e5a94c' },
  'tinker-apron': { primary: '#445063', secondary: '#7a4b2a', trim: '#f2a949' },
  'sentinel-plate': { primary: '#475569', secondary: '#263244', trim: '#e3b06b' },
  'studio-jacket': { primary: '#3b3559', secondary: '#231f3a', trim: '#f472b6' },
};

function renderHat(hat: string, accent: string) {
  switch (hat) {
    case 'goggles':
      return (
        <g className={styles.npcHat}>
          <rect x="9" y="5" width="14" height="3" fill="#6b4423" />
          <rect x="10" y="5" width="5" height="3" fill="#b47b38" />
          <rect x="17" y="5" width="5" height="3" fill="#b47b38" />
          <rect x="11" y="6" width="3" height="1" fill="#7dd3fc" />
          <rect x="18" y="6" width="3" height="1" fill="#7dd3fc" />
        </g>
      );
    case 'hood':
      return (
        <g className={styles.npcHat}>
          <rect x="9" y="3" width="14" height="4" fill="#233754" />
          <rect x="8" y="5" width="3" height="8" fill="#1c2b44" />
          <rect x="21" y="5" width="3" height="8" fill="#1c2b44" />
          <rect x="11" y="2" width="10" height="2" fill={accent} />
        </g>
      );
    case 'beret':
      return (
        <g className={styles.npcHat}>
          <rect x="8" y="3" width="15" height="3" fill={accent} />
          <rect x="10" y="2" width="11" height="2" fill={accent} />
          <rect x="15" y="1" width="2" height="1" fill="#f6ca78" />
        </g>
      );
    case 'helm':
      return (
        <g className={styles.npcHat}>
          <rect x="9" y="3" width="14" height="5" fill="#64748b" />
          <rect x="10" y="2" width="12" height="2" fill="#94a3b8" />
          <rect x="15" y="1" width="2" height="3" fill={accent} />
          <rect x="9" y="7" width="3" height="4" fill="#475569" />
          <rect x="20" y="7" width="3" height="4" fill="#475569" />
        </g>
      );
    default:
      return null;
  }
}

function renderHair(character: string, hairColor: string, hat: string) {
  if (hat === 'helm' || hat === 'hood') return null;
  if (character === 'maker') {
    return (
      <g>
        <rect x="10" y="4" width="12" height="3" fill={hairColor} />
        <rect x="9" y="6" width="2" height="4" fill={hairColor} />
        <rect x="12" y="3" width="3" height="2" fill={hairColor} />
        <rect x="17" y="3" width="3" height="2" fill={hairColor} />
      </g>
    );
  }
  if (character === 'scholar') {
    return (
      <g>
        <rect x="10" y="4" width="12" height="3" fill={hairColor} />
        <rect x="9" y="6" width="2" height="6" fill={hairColor} />
        <rect x="21" y="6" width="2" height="6" fill={hairColor} />
      </g>
    );
  }
  return (
    <g>
      <rect x="10" y="4" width="12" height="3" fill={hairColor} />
      <rect x="9" y="6" width="2" height="4" fill={hairColor} />
      <rect x="21" y="6" width="2" height="3" fill={hairColor} />
    </g>
  );
}

function renderAccessory(accessory: string, accent: string) {
  switch (accessory) {
    case 'crystal':
      return (
        <g className={styles.npcProp}>
          <rect x="24" y="13" width="4" height="6" fill="#38bdf8" />
          <rect x="25" y="11" width="2" height="2" fill="#bae6fd" />
          <rect x="25" y="19" width="2" height="2" fill="#0284c7" />
          <rect x="25" y="14" width="1" height="3" fill="#ffffff" className={styles.npcPropGlint} />
        </g>
      );
    case 'lantern':
      return (
        <g className={styles.npcProp}>
          <rect x="24" y="14" width="1" height="6" fill="#78716c" />
          <rect x="23" y="19" width="4" height="5" fill="#44403c" />
          <rect x="24" y="20" width="2" height="3" fill="#fbbf24" className={styles.npcPropGlint} />
          <rect x="23" y="24" width="4" height="1" fill="#292524" />
        </g>
      );
    case 'quill':
      return (
        <g className={styles.npcProp}>
          <rect x="24" y="11" width="2" height="7" fill="#f8fafc" />
          <rect x="26" y="10" width="2" height="4" fill={accent} />
          <rect x="23" y="18" width="2" height="3" fill="#e5a94c" />
        </g>
      );
    case 'mic':
      return (
        <g className={styles.npcProp}>
          <rect x="24" y="16" width="2" height="7" fill="#334155" />
          <rect x="23" y="12" width="4" height="4" fill="#cbd5e1" />
          <rect x="24" y="13" width="2" height="1" fill={accent} className={styles.npcPropGlint} />
        </g>
      );
    case 'none':
      return null;
    case 'wrench':
    default:
      return (
        <g className={styles.npcProp}>
          <rect x="24" y="14" width="2" height="8" fill="#cbd5e1" />
          <rect x="23" y="12" width="4" height="3" fill="#94a3b8" />
          <rect x="24" y="12" width="2" height="1" fill="#0f172a" />
          <rect x="24" y="22" width="2" height="1" fill={accent} />
        </g>
      );
  }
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
  const character = appearance.character ?? 'maker';
  const outfit = appearance.outfit ?? 'tinker-apron';
  const hat = appearance.hat ?? 'none';
  const accessory = appearance.accessory ?? 'wrench';
  const accent = appearance.accent ?? '#56a6a0';

  const charPalette = CHARACTER_PALETTES[character] ?? CHARACTER_PALETTES.maker!;
  const outfitPalette = OUTFIT_PALETTES[outfit] ?? OUTFIT_PALETTES['tinker-apron']!;
  const width = size === 'preview' ? 54 : 44;
  const height = size === 'preview' ? 68 : 56;
  const clampedJump = Math.max(0, Math.min(28, jumpZ));
  const clampedShadow = Math.max(0.5, Math.min(1.1, shadowScale));

  return (
    <span
      className={[styles.npcSpriteRoot, className].filter(Boolean).join(' ')}
      data-npc-state={state}
      data-facing={facing}
      data-standby={standby ? 'true' : undefined}
      data-jumping={clampedJump > 0.2 ? 'true' : undefined}
      data-sprite={appearance.sprite ?? 'implementer'}
      data-testid="world-npc-sprite"
      style={{ '--npc-accent': accent } as CSSProperties}
    >
      {emote ? (
        <span className={styles.npcEmoteBadge} data-testid="npc-emote-badge" aria-hidden="true">
          {EMOTE_GLYPHS[emote]}
        </span>
      ) : null}
      <svg
        width={width}
        height={height}
        viewBox="0 0 32 42"
        shapeRendering="crispEdges"
        className={styles.npcSvg}
        aria-hidden="true"
        focusable="false"
      >
        {/* Ground shadow & role aura — scales dynamically with jump height */}
        <g
          style={{
            transform: `scale(${clampedShadow.toFixed(3)})`,
            transformOrigin: '16px 38px',
          }}
        >
          <ellipse cx="16" cy="38" rx="9" ry="2.6" fill="rgba(5, 8, 14, 0.72)" className={styles.npcShadow} />
          <ellipse
            cx="16"
            cy="37.5"
            rx="10.5"
            ry="3"
            fill="none"
            stroke={accent}
            strokeWidth="1"
            className={styles.npcAuraRing}
          />
        </g>

        {/* Physics vertical hop wrapper */}
        <g transform={clampedJump > 0.05 ? `translate(0, ${(-clampedJump * 0.45).toFixed(2)})` : undefined}>
          {/* Attention pulse beacon */}
          {state === 'attention' ? (
            <g className={styles.npcAttentionBeacon}>
              <rect x="14" y="0" width="4" height="4" fill="#fbbf24" />
              <rect x="15" y="1" width="2" height="2" fill="#0b0e14" />
            </g>
          ) : null}

          {/* Working spark accents */}
          {state === 'working' ? (
            <g className={styles.npcWorkSparks}>
              <rect x="3" y="17" width="2" height="2" fill={accent} className={styles.npcSparkA} />
              <rect x="27" y="9" width="2" height="2" fill="#fde68a" className={styles.npcSparkB} />
            </g>
          ) : null}

          <g className={styles.npcBodyBob}>
            <g className={styles.npcFacingGroup}>
              {/* Left & Right Legs + Boots */}
              <g className={styles.npcLegLeft}>
                <rect x="11" y="27" width="4" height="6" fill={outfitPalette.secondary} />
                <rect x="10" y="33" width="5" height="4" fill={charPalette.boots} />
              </g>
              <g className={styles.npcLegRight}>
                <rect x="17" y="27" width="4" height="6" fill={outfitPalette.secondary} />
                <rect x="17" y="33" width="5" height="4" fill={charPalette.boots} />
              </g>

              {/* Back/Left Arm */}
              <g className={styles.npcArmLeft}>
                <rect x="7" y="16" width="3" height="8" fill={outfitPalette.primary} />
                <rect x="7" y="23" width="3" height="2" fill={charPalette.skin} />
              </g>

              {/* Torso / Outfit */}
              <g className={styles.npcTorso}>
                <rect x="10" y="15" width="12" height="12" fill={outfitPalette.primary} />
                {outfit === 'hearth-robe' ? (
                  <>
                    <rect x="10" y="25" width="12" height="4" fill={outfitPalette.secondary} />
                    <rect x="15" y="15" width="2" height="13" fill={outfitPalette.trim} />
                  </>
                ) : outfit === 'sentinel-plate' ? (
                  <>
                    <rect x="9" y="15" width="3" height="3" fill="#94a3b8" />
                    <rect x="20" y="15" width="3" height="3" fill="#94a3b8" />
                    <rect x="13" y="17" width="6" height="5" fill={outfitPalette.secondary} />
                    <rect x="15" y="18" width="2" height="3" fill={accent} />
                  </>
                ) : outfit === 'studio-jacket' ? (
                  <>
                    <rect x="12" y="15" width="8" height="3" fill={outfitPalette.secondary} />
                    <rect x="11" y="15" width="2" height="8" fill={accent} />
                    <rect x="19" y="15" width="2" height="8" fill={accent} />
                  </>
                ) : (
                  <>
                    <rect x="11" y="17" width="10" height="9" fill={outfitPalette.secondary} />
                    <rect x="14" y="15" width="4" height="2" fill={accent} />
                  </>
                )}
                {/* Belt */}
                <rect x="10" y="24" width="12" height="2" fill="#1e1b18" />
                <rect x="15" y="24" width="2" height="2" fill={outfitPalette.trim} />
              </g>

              {/* Head & Face */}
              <g className={styles.npcHead}>
                <rect x="10" y="6" width="12" height="9" fill={charPalette.skin} />
                <rect x="10" y="13" width="12" height="2" fill={charPalette.skinShade} />
                {/* Eyes */}
                <rect x="12" y="10" width="2" height="2" fill="#111827" />
                <rect x="18" y="10" width="2" height="2" fill="#111827" />
                <rect x="12" y="10" width="1" height="1" fill="#f8fafc" />
                <rect x="18" y="10" width="1" height="1" fill="#f8fafc" />
                {renderHair(character, charPalette.hair, hat)}
                {renderHat(hat, accent)}
              </g>

              {/* Front/Right Arm + Role Accessory */}
              <g className={styles.npcArmRight}>
                <rect x="22" y="16" width="3" height="8" fill={outfitPalette.primary} />
                <rect x="22" y="23" width="3" height="2" fill={charPalette.skin} />
                {renderAccessory(accessory, accent)}
              </g>
            </g>
          </g>
        </g>
      </svg>
    </span>
  );
}
