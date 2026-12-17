import { useEffect, useRef, useState } from 'react';
import type { DioramaSceneId } from './dioramaConfig';
import styles from './worldDiorama.module.css';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  life: number;
  maxLife: number;
  kind: 'ember' | 'smoke' | 'firefly';
  phase: number;
}

export function isReducedMotionActive(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return true;
  }
  if (document.documentElement?.getAttribute('data-motion') === 'reduced') return true;
  if (document.body?.getAttribute('data-motion') === 'reduced') return true;
  return false;
}

function spawnParticle(scene: DioramaSceneId, width: number, height: number): Particle {
  if (scene === 'forge') {
    const fromAnvil = Math.random() < 0.35;
    const originX = (fromAnvil ? 0.5 : 0.43) * width + (Math.random() - 0.5) * width * 0.06;
    const originY = (fromAnvil ? 0.55 : 0.39) * height + (Math.random() - 0.5) * height * 0.03;
    return {
      x: originX,
      y: originY,
      vx: (Math.random() - 0.5) * 0.35,
      vy: -(0.35 + Math.random() * 0.75),
      radius: 1.1 + Math.random() * 1.8,
      alpha: 0.75 + Math.random() * 0.25,
      life: 0,
      maxLife: 80 + Math.random() * 110,
      kind: 'ember',
      phase: Math.random() * Math.PI * 2,
    };
  }

  if (scene === 'creative-studio') {
    const roll = Math.random();
    if (roll < 0.45) {
      // Soft studio key-light bokeh motes near the Video & Color Bay and Broadcast Deck
      return {
        x: (0.28 + Math.random() * 0.44) * width,
        y: (0.26 + Math.random() * 0.5) * height,
        vx: (Math.random() - 0.5) * 0.16,
        vy: -(0.12 + Math.random() * 0.2),
        radius: 1.4 + Math.random() * 1.8,
        alpha: 0.45 + Math.random() * 0.3,
        life: 0,
        maxLife: 130 + Math.random() * 120,
        kind: 'firefly',
        phase: Math.random() * Math.PI * 2,
      };
    }
    return {
      x: (0.32 + Math.random() * 0.36) * width,
      y: (0.3 + Math.random() * 0.46) * height,
      vx: (Math.random() - 0.5) * 0.14,
      vy: (Math.random() - 0.5) * 0.12,
      radius: 1.1 + Math.random() * 1.4,
      alpha: 0.4 + Math.random() * 0.3,
      life: 0,
      maxLife: 150 + Math.random() * 130,
      kind: 'firefly',
      phase: Math.random() * Math.PI * 2,
    };
  }

  if (scene === 'studio') {
    const isHearth = Math.random() < 0.65;
    if (isHearth) {
      return {
        x: 0.6 * width + (Math.random() - 0.5) * width * 0.045,
        y: 0.4 * height + (Math.random() - 0.5) * height * 0.02,
        vx: (Math.random() - 0.5) * 0.2,
        vy: -(0.22 + Math.random() * 0.45),
        radius: 1 + Math.random() * 1.4,
        alpha: 0.65 + Math.random() * 0.25,
        life: 0,
        maxLife: 75 + Math.random() * 95,
        kind: 'ember',
        phase: Math.random() * Math.PI * 2,
      };
    }
    return {
      x: (0.22 + Math.random() * 0.56) * width,
      y: (0.3 + Math.random() * 0.48) * height,
      vx: (Math.random() - 0.5) * 0.14,
      vy: (Math.random() - 0.5) * 0.12,
      radius: 1.2 + Math.random() * 1.3,
      alpha: 0.4 + Math.random() * 0.3,
      life: 0,
      maxLife: 160 + Math.random() * 140,
      kind: 'firefly',
      phase: Math.random() * Math.PI * 2,
    };
  }

  if (scene === 'open-world') {
    const roll = Math.random();
    if (roll < 0.25) {
      // Forge waterwheel embers in SW quadrant
      return {
        x: 0.27 * width + (Math.random() - 0.5) * width * 0.06,
        y: 0.67 * height + (Math.random() - 0.5) * height * 0.04,
        vx: (Math.random() - 0.5) * 0.22,
        vy: -(0.2 + Math.random() * 0.35),
        radius: 1.0 + Math.random() * 1.4,
        alpha: 0.7 + Math.random() * 0.25,
        life: 0,
        maxLife: 70 + Math.random() * 80,
        kind: 'ember',
        phase: Math.random() * Math.PI * 2,
      };
    }
    // Floating island fireflies & lantern motes across all 4 districts
    return {
      x: (0.12 + Math.random() * 0.76) * width,
      y: (0.18 + Math.random() * 0.66) * height,
      vx: (Math.random() - 0.5) * 0.2,
      vy: (Math.random() - 0.5) * 0.14,
      radius: 1.2 + Math.random() * 1.5,
      alpha: 0.55 + Math.random() * 0.35,
      life: 0,
      maxLife: 160 + Math.random() * 160,
      kind: 'firefly',
      phase: Math.random() * Math.PI * 2,
    };
  }

  // Village scene: chimney smoke + forge embers + drifting valley fireflies
  const roll = Math.random();
  if (roll < 0.32) {
    return {
      x: 0.345 * width + (Math.random() - 0.5) * width * 0.018,
      y: 0.33 * height,
      vx: 0.14 + Math.random() * 0.18,
      vy: -(0.18 + Math.random() * 0.22),
      radius: 4 + Math.random() * 6,
      alpha: 0.16 + Math.random() * 0.1,
      life: 0,
      maxLife: 140 + Math.random() * 120,
      kind: 'smoke',
      phase: Math.random() * Math.PI * 2,
    };
  }
  if (roll < 0.56) {
    return {
      x: 0.35 * width + (Math.random() - 0.5) * width * 0.03,
      y: 0.545 * height,
      vx: (Math.random() - 0.5) * 0.2,
      vy: -(0.22 + Math.random() * 0.35),
      radius: 1 + Math.random() * 1.3,
      alpha: 0.7 + Math.random() * 0.25,
      life: 0,
      maxLife: 65 + Math.random() * 75,
      kind: 'ember',
      phase: Math.random() * Math.PI * 2,
    };
  }
  return {
    x: (0.1 + Math.random() * 0.8) * width,
    y: (0.42 + Math.random() * 0.45) * height,
    vx: (Math.random() - 0.5) * 0.22,
    vy: (Math.random() - 0.5) * 0.16,
    radius: 1.3 + Math.random() * 1.4,
    alpha: 0.55 + Math.random() * 0.35,
    life: 0,
    maxLife: 170 + Math.random() * 160,
    kind: 'firefly',
    phase: Math.random() * Math.PI * 2,
  };
}

export function DioramaParticles({ scene }: { scene: DioramaSceneId }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => isReducedMotionActive());

  useEffect(() => {
    const sync = () => setReducedMotion(isReducedMotionActive());
    sync();

    const mql = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    mql?.addEventListener?.('change', sync);

    const observer = typeof MutationObserver === 'function' ? new MutationObserver(sync) : null;
    if (observer && document.documentElement) {
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
    }
    if (observer && document.body) {
      observer.observe(document.body, { attributes: true, attributeFilter: ['data-motion'] });
    }

    return () => {
      mql?.removeEventListener?.('change', sync);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    let width = canvas.clientWidth || 960;
    let height = canvas.clientHeight || 540;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      if (!canvas) return;
      width = canvas.clientWidth || 960;
      height = canvas.clientHeight || 540;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const count = scene === 'forge' ? 36 : scene === 'studio' ? 24 : 32;
    const particles: Particle[] = Array.from({ length: count }, () => {
      const p = spawnParticle(scene, width, height);
      p.life = Math.random() * p.maxLife;
      return p;
    });

    let rafId = 0;
    const tick = () => {
      if (document.visibilityState === 'hidden') {
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i]!;
        p.life += 1;
        if (p.life >= p.maxLife) {
          particles[i] = spawnParticle(scene, width, height);
          continue;
        }
        const progress = p.life / p.maxLife;
        const fade = progress < 0.2 ? progress / 0.2 : 1 - (progress - 0.2) / 0.8;

        if (p.kind === 'firefly') {
          p.x += p.vx + Math.sin(p.life * 0.04 + p.phase) * 0.18;
          p.y += p.vy + Math.cos(p.life * 0.03 + p.phase) * 0.12;
          const pulse = 0.55 + 0.45 * Math.sin(p.life * 0.09 + p.phase);
          const a = Math.max(0, p.alpha * fade * pulse);
          ctx.beginPath();
          ctx.fillStyle = `rgba(255, 224, 130, ${a.toFixed(3)})`;
          ctx.shadowColor = 'rgba(255, 198, 92, 0.75)';
          ctx.shadowBlur = 8;
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.kind === 'smoke') {
          p.x += p.vx + Math.sin(p.life * 0.03 + p.phase) * 0.12;
          p.y += p.vy;
          const r = p.radius * (1 + progress * 1.4);
          const a = Math.max(0, p.alpha * fade);
          ctx.beginPath();
          ctx.shadowBlur = 0;
          ctx.fillStyle = `rgba(210, 218, 232, ${a.toFixed(3)})`;
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
        } else {
          p.x += p.vx + Math.sin(p.life * 0.07 + p.phase) * 0.16;
          p.y += p.vy;
          const a = Math.max(0, p.alpha * fade);
          ctx.beginPath();
          ctx.fillStyle = `rgba(255, 174, 72, ${a.toFixed(3)})`;
          ctx.shadowColor = 'rgba(249, 115, 22, 0.8)';
          ctx.shadowBlur = 6;
          ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.shadowBlur = 0;
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [reducedMotion, scene]);

  if (reducedMotion) {
    return null;
  }

  return (
    <canvas ref={canvasRef} className={styles.particlesCanvas} aria-hidden="true" data-testid="diorama-particles" />
  );
}
