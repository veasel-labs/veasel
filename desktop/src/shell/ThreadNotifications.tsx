import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { getNotificationSound } from '../design/theme';
import { useOptionalFleetAttention } from '../features/focus/useOptionalFleetAttention';

const BASE_TITLE = 'Veasel';

export function isAttentionThreadStatus(status: string): boolean {
  return status === 'awaiting-approval' || status === 'awaiting-input' || status === 'error';
}

let sharedAudioContext: AudioContext | null = null;
let userGestureUnlocked = false;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

export function playAttentionChime(): boolean {
  if (!userGestureUnlocked) return false;
  if (getNotificationSound() !== 'on') return false;
  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) return false;
  try {
    sharedAudioContext ??= new AudioCtx();
    if (sharedAudioContext.state === 'suspended') {
      void sharedAudioContext.resume().catch(() => {});
    }
    const now = sharedAudioContext.currentTime;
    const osc = sharedAudioContext.createOscillator();
    const gain = sharedAudioContext.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.setValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.04, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    osc.connect(gain);
    gain.connect(sharedAudioContext.destination);
    osc.start(now);
    osc.stop(now + 0.23);
    return true;
  } catch {
    return false;
  }
}

export function _resetThreadNotificationsForTests(): void {
  sharedAudioContext = null;
  userGestureUnlocked = false;
}

/**
 * Keeps `document.title` synchronized with background Focus threads that need
 * attention (`(N) Veasel`), and optionally plays a subtle gesture-unlocked chime
 * when opted in via `atk.appearance.sound === 'on'`.
 */
export function ThreadNotifications() {
  const location = useLocation();
  const { items } = useOptionalFleetAttention();
  const [windowFocused, setWindowFocused] = useState<boolean>(() => {
    if (typeof document === 'undefined') return true;
    const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
    return focused && !document.hidden;
  });

  useEffect(() => {
    const onFocus = () => {
      setWindowFocused(!document.hidden);
    };
    const onBlur = () => {
      setWindowFocused(false);
    };
    const onVisibility = () => {
      const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
      setWindowFocused(focused && !document.hidden);
    };
    const unlockGesture = () => {
      userGestureUnlocked = true;
    };

    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pointerdown', unlockGesture, { passive: true });
    window.addEventListener('keydown', unlockGesture, { passive: true });
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointerdown', unlockGesture);
      window.removeEventListener('keydown', unlockGesture);
    };
  }, []);

  const attentionIds = useMemo(
    () => items.filter((entry) => isAttentionThreadStatus(entry.thread.status)).map((entry) => entry.thread.id),
    [items],
  );
  const attentionCount = attentionIds.length;
  const isOnFocus = location.pathname === '/focus';
  const shouldBadge = attentionCount > 0 && (!windowFocused || !isOnFocus);

  useEffect(() => {
    document.title = shouldBadge ? `(${attentionCount}) ${BASE_TITLE}` : BASE_TITLE;
    return () => {
      document.title = BASE_TITLE;
    };
  }, [attentionCount, shouldBadge]);

  const prevAttentionIdsRef = useRef<Set<string>>(new Set(attentionIds));
  useEffect(() => {
    const prev = prevAttentionIdsRef.current;
    const newlyNeedsAttention = attentionIds.some((id) => !prev.has(id));
    prevAttentionIdsRef.current = new Set(attentionIds);
    if (newlyNeedsAttention && shouldBadge) {
      playAttentionChime();
    }
  }, [attentionIds, shouldBadge]);

  return null;
}
