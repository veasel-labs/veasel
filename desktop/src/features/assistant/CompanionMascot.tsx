import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import styles from './companionMascot.module.css';

export type CompanionMascotCategory = 'critter' | 'guild';

export interface CompanionMascotSpec {
  id: string;
  label: string;
  role: string;
  category: CompanionMascotCategory;
  src: string;
  fallback: string;
}

export const COMPANION_FALLBACK_SRC = './world-art/portrait-architect.webp';
export const COMPANION_SNOOZE_SRC = './world-art/veasel-snoozing-rug.webp';

export const COMPANION_MASCOT_STORAGE_KEY = 'veasel:companion-mascot:v1';
export const COMPANION_SNOOZED_STORAGE_KEY = 'veasel:companion-snoozed:v1';
export const COMPANION_BUBBLE_DISMISSED_STORAGE_KEY = 'veasel:companion-bubble-dismissed:v1';

export const COMPANION_MASCOT_CHANGED_EVENT = 'veasel:companion-mascot-changed';
export const COMPANION_SNOOZE_CHANGED_EVENT = 'veasel:companion-snooze-changed';

export const COMPANION_MASCOTS: readonly CompanionMascotSpec[] = [
  {
    id: 'veasel',
    label: 'Veasel',
    role: 'Studio Mascot',
    category: 'critter',
    src: './veasel-companion.png',
    fallback: COMPANION_FALLBACK_SRC,
  },
  {
    id: 'cat',
    label: 'Mochi',
    role: 'Atelier Cat',
    category: 'critter',
    src: './world-art/critter-cat.webp',
    fallback: COMPANION_FALLBACK_SRC,
  },
  {
    id: 'hedgehog',
    label: 'Bramble',
    role: 'Code Hedgehog',
    category: 'critter',
    src: './world-art/critter-hedgehog.webp',
    fallback: COMPANION_FALLBACK_SRC,
  },
  {
    id: 'owl',
    label: 'Pip',
    role: 'Night Owl',
    category: 'critter',
    src: './world-art/critter-owl.webp',
    fallback: COMPANION_FALLBACK_SRC,
  },
  {
    id: 'sora',
    label: 'Sora',
    role: 'Director',
    category: 'guild',
    src: './world-art/portrait-director.webp',
    fallback: COMPANION_FALLBACK_SRC,
  },
  {
    id: 'lyra',
    label: 'Lyra',
    role: 'Architect',
    category: 'guild',
    src: './world-art/portrait-architect.webp',
    fallback: COMPANION_FALLBACK_SRC,
  },
  {
    id: 'rowan',
    label: 'Rowan',
    role: 'Engineer',
    category: 'guild',
    src: './world-art/portrait-implementer.webp',
    fallback: COMPANION_FALLBACK_SRC,
  },
  {
    id: 'mina',
    label: 'Mina',
    role: 'Reviewer',
    category: 'guild',
    src: './world-art/portrait-reviewer.webp',
    fallback: COMPANION_FALLBACK_SRC,
  },
  {
    id: 'kael',
    label: 'Kael',
    role: 'Security',
    category: 'guild',
    src: './world-art/portrait-security.webp',
    fallback: COMPANION_FALLBACK_SRC,
  },
  {
    id: 'theo',
    label: 'Theo',
    role: 'Curator',
    category: 'guild',
    src: './world-art/portrait-curator.webp',
    fallback: COMPANION_FALLBACK_SRC,
  },
];

const DEFAULT_MASCOT = COMPANION_MASCOTS[0]!;

export function getCompanionMascotById(id: string | null | undefined): CompanionMascotSpec {
  if (!id) return DEFAULT_MASCOT;
  return COMPANION_MASCOTS.find((item) => item.id === id) ?? DEFAULT_MASCOT;
}

export function readSelectedCompanionMascotId(): string {
  try {
    if (typeof window === 'undefined') return DEFAULT_MASCOT.id;
    const raw = window.localStorage.getItem(COMPANION_MASCOT_STORAGE_KEY)?.trim();
    return getCompanionMascotById(raw).id;
  } catch {
    return DEFAULT_MASCOT.id;
  }
}

export function writeSelectedCompanionMascotId(id: string): void {
  const validId = getCompanionMascotById(id).id;
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(COMPANION_MASCOT_STORAGE_KEY, validId);
    window.dispatchEvent(new CustomEvent<{ id: string }>(COMPANION_MASCOT_CHANGED_EVENT, { detail: { id: validId } }));
  } catch {
    // localStorage unavailable
  }
}

function subscribeSelectedMascot(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onChange = () => onStoreChange();
  window.addEventListener(COMPANION_MASCOT_CHANGED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(COMPANION_MASCOT_CHANGED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export function useSelectedCompanionMascot(): {
  mascotId: string;
  mascot: CompanionMascotSpec;
  setMascotId: (id: string) => void;
} {
  const mascotId = useSyncExternalStore(
    subscribeSelectedMascot,
    readSelectedCompanionMascotId,
    () => DEFAULT_MASCOT.id,
  );
  const mascot = useMemo(() => getCompanionMascotById(mascotId), [mascotId]);
  const setMascotId = useCallback((id: string) => {
    writeSelectedCompanionMascotId(id);
  }, []);
  return { mascotId, mascot, setMascotId };
}

function readCompanionSnoozed(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(COMPANION_SNOOZED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeCompanionSnoozed(snoozed: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (snoozed) {
      window.localStorage.setItem(COMPANION_SNOOZED_STORAGE_KEY, 'true');
    } else {
      window.localStorage.removeItem(COMPANION_SNOOZED_STORAGE_KEY);
    }
    window.dispatchEvent(new Event(COMPANION_SNOOZE_CHANGED_EVENT));
  } catch {
    // localStorage unavailable
  }
}

function subscribeCompanionSnoozed(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onChange = () => onStoreChange();
  window.addEventListener(COMPANION_SNOOZE_CHANGED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(COMPANION_SNOOZE_CHANGED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

function readDismissedBubbleKeys(): string[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.sessionStorage.getItem(COMPANION_BUBBLE_DISMISSED_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function writeDismissedBubbleKeys(keys: readonly string[]): void {
  try {
    if (typeof window === 'undefined') return;
    window.sessionStorage.setItem(COMPANION_BUBBLE_DISMISSED_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    // sessionStorage unavailable
  }
}

export interface CompanionTipInput {
  pathname: string;
  needsYouCount: number;
  projectCount?: number;
  modelReady?: boolean;
}

export interface CompanionTip {
  key: string;
  message: string;
  actionLabel: string;
  actionKind: 'prompt' | 'setup';
  prompt?: string;
}

export function computeCompanionTip({ pathname, needsYouCount, modelReady }: CompanionTipInput): CompanionTip {
  if (needsYouCount > 0) {
    return {
      key: 'needs-you',
      message: `You have ${needsYouCount} pending approval${needsYouCount === 1 ? '' : 's'}. Want me to summarize them?`,
      actionLabel: 'Ask now',
      actionKind: 'prompt',
      prompt: 'Summarize my pending approvals and attention items so I can act on them quickly.',
    };
  }

  if (modelReady === false) {
    return {
      key: 'setup-provider',
      message: 'Want a 1-minute guided setup for your AI provider?',
      actionLabel: 'Open setup',
      actionKind: 'setup',
    };
  }

  if (pathname === '/providers') {
    return {
      key: 'route:/providers',
      message: 'Need help connecting a provider or MCP server?',
      actionLabel: 'Ask now',
      actionKind: 'prompt',
      prompt: 'Help me connect a provider or configure an MCP server in Veasel.',
    };
  }

  if (pathname === '/social') {
    return {
      key: 'route:/social',
      message: 'Want me to check Buffer slots or draft a campaign?',
      actionLabel: 'Ask now',
      actionKind: 'prompt',
      prompt: 'Help me check Buffer slots or draft a campaign in Social Studio.',
    };
  }

  if (pathname === '/mission-control') {
    return {
      key: 'route:/mission-control',
      message: 'Want to inspect recent autopilot runs or add a schedule?',
      actionLabel: 'Ask now',
      actionKind: 'prompt',
      prompt: 'Inspect my recent autopilot runs and help me add or tune a schedule in Mission Control.',
    };
  }

  if (pathname === '/projects' || pathname.startsWith('/projects/')) {
    return {
      key: 'route:/projects',
      message: 'Want me to discover local repos or sync your manifest?',
      actionLabel: 'Ask now',
      actionKind: 'prompt',
      prompt: 'Discover local git repositories or sync my Veasel manifest.',
    };
  }

  if (pathname === '/people') {
    return {
      key: 'route:/people',
      message: 'Want help designing your agent team or picking models?',
      actionLabel: 'Ask now',
      actionKind: 'prompt',
      prompt: 'Help me design my agent team and pick the best models for each role.',
    };
  }

  if (pathname === '/library') {
    return {
      key: 'route:/library',
      message: 'Looking for plugins or skills for this workspace?',
      actionLabel: 'Ask now',
      actionKind: 'prompt',
      prompt: 'Recommend useful plugins and skills for this workspace.',
    };
  }

  if (pathname === '/studios') {
    return {
      key: 'route:/studios',
      message: 'Need help configuring Creative or Social Studio?',
      actionLabel: 'Ask now',
      actionKind: 'prompt',
      prompt: 'Help me configure Creative Studio or Social Studio profiles and toolchains.',
    };
  }

  return {
    key: 'route:default',
    message: 'Need a hand? Ask me anything about your Veasel workspace.',
    actionLabel: 'Ask now',
    actionKind: 'prompt',
    prompt: 'Give me a quick overview of my Veasel workspace and suggest next steps.',
  };
}

function MascotImage({ src, fallback, className }: { src: string; fallback: string; className?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const resolvedSrc = failedSrc === src ? fallback : src;

  return (
    <img
      src={resolvedSrc}
      alt=""
      aria-hidden="true"
      decoding="async"
      className={className}
      onError={() => {
        if (resolvedSrc !== fallback) {
          setFailedSrc(src);
        }
      }}
    />
  );
}

function SwitchMascotIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M11 2.5 13.5 5 11 7.5" />
      <path d="M2.5 5h11" />
      <path d="M5 8.5 2.5 11 5 13.5" />
      <path d="M13.5 11h-11" />
    </svg>
  );
}

function SnoozeIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12.5 9.8A5.25 5.25 0 0 1 6.2 3.5a5.5 5.5 0 1 0 6.3 6.3Z" />
    </svg>
  );
}

function WakeIcon() {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 2v1.5M8 12.5V14M2 8h1.5M12.5 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1" />
    </svg>
  );
}

export interface CompanionMascotProps {
  pathname: string;
  needsYouCount: number;
  projectCount?: number;
  modelReady?: boolean;
  onOpenAssistant: (prompt?: string) => void;
  onOpenGuidedSetup: () => void;
}

export function CompanionMascot({
  pathname,
  needsYouCount,
  projectCount,
  modelReady,
  onOpenAssistant,
  onOpenGuidedSetup,
}: CompanionMascotProps) {
  const { mascotId, mascot, setMascotId } = useSelectedCompanionMascot();
  const snoozed = useSyncExternalStore(subscribeCompanionSnoozed, readCompanionSnoozed, () => false);
  const [dismissedKeys, setDismissedKeys] = useState<string[]>(() => readDismissedBubbleKeys());
  const [pickerOpen, setPickerOpen] = useState(false);

  const dockRef = useRef<HTMLElement>(null);
  const pickerTriggerRef = useRef<HTMLButtonElement>(null);

  const critterMascots = useMemo(() => COMPANION_MASCOTS.filter((item) => item.category === 'critter'), []);
  const guildMascots = useMemo(() => COMPANION_MASCOTS.filter((item) => item.category === 'guild'), []);

  const tip = useMemo(
    () => computeCompanionTip({ pathname, needsYouCount, projectCount, modelReady }),
    [modelReady, needsYouCount, pathname, projectCount],
  );

  const isTipDismissed = dismissedKeys.includes(tip.key);
  const showSpeechBubble = !snoozed && !pickerOpen && !isTipDismissed;

  useEffect(() => {
    if (!pickerOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPickerOpen(false);
        pickerTriggerRef.current?.focus();
      }
    };

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && dockRef.current && !dockRef.current.contains(target)) {
        setPickerOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [pickerOpen]);

  const handleDismissTip = () => {
    setDismissedKeys((prev) => {
      if (prev.includes(tip.key)) return prev;
      const next = [...prev, tip.key];
      writeDismissedBubbleKeys(next);
      return next;
    });
  };

  const handleTipAction = () => {
    if (tip.actionKind === 'setup') {
      onOpenGuidedSetup();
      return;
    }
    onOpenAssistant(tip.prompt);
  };

  const handleSnooze = () => {
    setPickerOpen(false);
    writeCompanionSnoozed(true);
  };

  const handleWakeOnly = () => {
    writeCompanionSnoozed(false);
  };

  const handleWakeAndOpen = () => {
    writeCompanionSnoozed(false);
    onOpenAssistant();
  };

  const handleSelectMascot = (id: string) => {
    setMascotId(id);
    setPickerOpen(false);
    pickerTriggerRef.current?.focus();
  };

  if (snoozed) {
    return (
      <aside
        ref={dockRef}
        className={styles.dock}
        data-testid="companion-mascot-dock"
        data-snoozed="true"
        aria-label="Veasel Companion"
      >
        <div className={styles.snoozedRow}>
          <button
            type="button"
            className={styles.wakeBtn}
            data-testid="companion-wake-btn"
            aria-label="Wake companion mascot"
            title="Wake companion mascot"
            onClick={handleWakeOnly}
          >
            <WakeIcon />
          </button>
          <button
            type="button"
            className={styles.snoozedPill}
            data-testid="floating-assistant-launcher"
            data-snoozed="true"
            aria-label="Wake Veasel Companion and open Assistant (Ctrl+Shift+A)"
            title="Wake Veasel Companion (Ctrl+Shift+A)"
            onClick={handleWakeAndOpen}
          >
            <span className={styles.snoozedAvatarWrap} aria-hidden="true">
              <MascotImage
                src={COMPANION_SNOOZE_SRC}
                fallback={COMPANION_FALLBACK_SRC}
                className={styles.snoozedAvatarImg}
              />
              <span className={styles.statusDot} data-tone={needsYouCount > 0 ? 'warn' : 'ok'} />
            </span>
            <span className={styles.snoozedText}>Zzz</span>
            {needsYouCount > 0 ? (
              <span className={styles.pendingBadge} aria-label={`${needsYouCount} pending`}>
                {needsYouCount > 9 ? '9+' : needsYouCount}
              </span>
            ) : null}
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside ref={dockRef} className={styles.dock} data-testid="companion-mascot-dock" aria-label="Veasel Companion">
      {pickerOpen ? (
        <div
          className={styles.pickerPopover}
          data-testid="companion-mascot-picker"
          role="group"
          aria-label="Choose companion mascot"
        >
          <div className={styles.pickerHeader}>
            <div>
              <p className={styles.pickerTitle}>Choose Companion</p>
              <p className={styles.pickerSubtitle}>Synced across launcher and drawer</p>
            </div>
            <button
              type="button"
              className={styles.closeIconBtn}
              aria-label="Close mascot picker"
              onClick={() => {
                setPickerOpen(false);
                pickerTriggerRef.current?.focus();
              }}
            >
              ×
            </button>
          </div>

          <div className={styles.pickerBody} role="radiogroup" aria-label="Companion mascots">
            <p className={styles.pickerSectionLabel}>Critters &amp; Mascots</p>
            <div className={styles.pickerGrid}>
              {critterMascots.map((item) => {
                const selected = item.id === mascotId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={styles.pickerOption}
                    data-selected={selected ? 'true' : undefined}
                    data-testid={`companion-option-${item.id}`}
                    onClick={() => handleSelectMascot(item.id)}
                  >
                    <span className={styles.pickerThumbWrap} aria-hidden="true">
                      <MascotImage src={item.src} fallback={item.fallback} className={styles.pickerThumbImg} />
                    </span>
                    <span className={styles.pickerOptionMeta}>
                      <span className={styles.pickerOptionName}>{item.label}</span>
                      <span className={styles.pickerOptionRole}>{item.role}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <p className={styles.pickerSectionLabel}>Guild Companions</p>
            <div className={styles.pickerGrid}>
              {guildMascots.map((item) => {
                const selected = item.id === mascotId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={styles.pickerOption}
                    data-selected={selected ? 'true' : undefined}
                    data-testid={`companion-option-${item.id}`}
                    onClick={() => handleSelectMascot(item.id)}
                  >
                    <span className={styles.pickerThumbWrap} aria-hidden="true">
                      <MascotImage src={item.src} fallback={item.fallback} className={styles.pickerThumbImg} />
                    </span>
                    <span className={styles.pickerOptionMeta}>
                      <span className={styles.pickerOptionName}>{item.label}</span>
                      <span className={styles.pickerOptionRole}>{item.role}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {showSpeechBubble ? (
        <div className={styles.speechBubble} data-testid="companion-speech-bubble" data-tip-key={tip.key}>
          <div className={styles.speechHeader}>
            <span className={styles.speechSpeaker}>
              {mascot.label} · {mascot.role}
            </span>
            <button
              type="button"
              className={styles.closeIconBtn}
              data-testid="companion-dismiss-tip-btn"
              aria-label="Dismiss companion tip"
              title="Dismiss tip for this session"
              onClick={handleDismissTip}
            >
              ×
            </button>
          </div>
          <p className={styles.speechMessage}>{tip.message}</p>
          <div className={styles.speechFooter}>
            <button
              type="button"
              className={styles.speechActionBtn}
              data-testid="companion-tip-action-btn"
              onClick={handleTipAction}
            >
              {tip.actionLabel}
            </button>
          </div>
        </div>
      ) : null}

      <div className={styles.controlsRow}>
        <div className={styles.miniActions}>
          <button
            ref={pickerTriggerRef}
            type="button"
            className={styles.actionBtn}
            data-testid="companion-mascot-picker-trigger"
            data-active={pickerOpen ? 'true' : undefined}
            aria-label="Switch companion mascot"
            aria-expanded={pickerOpen}
            aria-haspopup="true"
            title="Switch companion mascot"
            onClick={() => setPickerOpen((open) => !open)}
          >
            <SwitchMascotIcon />
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            data-testid="companion-snooze-btn"
            aria-label="Snooze companion mascot"
            title="Snooze companion mascot"
            onClick={handleSnooze}
          >
            <SnoozeIcon />
          </button>
        </div>

        <button
          type="button"
          className={styles.launcherCard}
          data-testid="floating-assistant-launcher"
          data-mascot-id={mascot.id}
          title={`Ask Veasel Assistant with ${mascot.label} (Ctrl+Shift+A)`}
          onClick={() => onOpenAssistant()}
        >
          <span className={styles.medallion} aria-hidden="true">
            <MascotImage src={mascot.src} fallback={mascot.fallback} className={styles.medallionImg} />
            <span className={styles.statusDot} data-tone={needsYouCount > 0 ? 'warn' : 'ok'} />
          </span>
          <span className={styles.launcherText}>
            <span className={styles.launcherLabel}>Ask Veasel</span>
            {mascot.id !== 'veasel' ? <span className={styles.launcherSublabel}>{mascot.label}</span> : null}
          </span>
          {needsYouCount > 0 ? (
            <span className={styles.pendingBadge} aria-label={`${needsYouCount} pending`}>
              {needsYouCount > 9 ? '9+' : needsYouCount}
            </span>
          ) : null}
          <kbd className={styles.kbdHint}>Ctrl+Shift+A</kbd>
        </button>
      </div>
    </aside>
  );
}
