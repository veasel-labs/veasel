import type { ReactNode } from 'react';

export type VectorIconName =
  | 'focus'
  | 'code'
  | 'mission'
  | 'world'
  | 'providers'
  | 'library'
  | 'terminal'
  | 'search'
  | 'command'
  | 'git-branch'
  | 'check'
  | 'alert'
  | 'chevron'
  | 'settings'
  | 'play'
  | 'stop'
  | 'theme'
  | 'sun'
  | 'moon'
  | 'studios'
  | 'projects'
  | 'people'
  | 'creative'
  | 'social'
  | 'assistant';

const ICONS: Record<VectorIconName, ReactNode> = {
  focus: (
    <>
      <circle cx="8" cy="8" r="5.25" />
      <circle cx="8" cy="8" r="1.75" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2" />
    </>
  ),
  code: (
    <>
      <path d="M5.25 4.5 1.75 8l3.5 3.5" />
      <path d="M10.75 4.5 14.25 8l-3.5 3.5" />
      <path d="M9.25 3.25 6.75 12.75" />
    </>
  ),
  mission: (
    <>
      <circle cx="8" cy="8" r="6" />
      <polygon points="10.5,5.5 8.8,8.8 5.5,10.5 7.2,7.2" />
    </>
  ),
  world: (
    <>
      <circle cx="8" cy="8" r="6" />
      <ellipse cx="8" cy="8" rx="2.75" ry="6" />
      <path d="M2.25 8h11.5" />
    </>
  ),
  providers: (
    <>
      <path d="M8 2 2.25 5.25 8 8.5l5.75-3.25L8 2Z" />
      <path d="M2.25 8.25 8 11.5l5.75-3.25" />
      <path d="M2.25 11.25 8 14.5l5.75-3.25" />
    </>
  ),
  library: (
    <>
      <rect x="2.25" y="2.5" width="3.25" height="11" rx="0.75" />
      <rect x="6.5" y="2.5" width="3.25" height="11" rx="0.75" />
      <path d="M11.25 3.25 13.75 13" />
    </>
  ),
  terminal: (
    <>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.75" />
      <path d="M4.5 6.25 6.75 8.25 4.5 10.25" />
      <path d="M8.5 10.25h3" />
    </>
  ),
  search: (
    <>
      <circle cx="7.25" cy="7.25" r="4.75" />
      <path d="m11 11 3 3" />
    </>
  ),
  command: (
    <>
      <path d="M5.5 5.5h5v5h-5z" />
      <path d="M5.5 5.5V4a1.5 1.5 0 1 0-1.5 1.5h1.5Z" />
      <path d="M10.5 5.5H12A1.5 1.5 0 1 0 10.5 4v1.5Z" />
      <path d="M10.5 10.5V12a1.5 1.5 0 1 0 1.5-1.5h-1.5Z" />
      <path d="M5.5 10.5H4A1.5 1.5 0 1 0 5.5 12v-1.5Z" />
    </>
  ),
  'git-branch': (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" />
      <path d="M4.5 5v6" />
      <path d="M11.5 7a3.5 3.5 0 0 1-3.5 3.5H4.5" />
    </>
  ),
  check: <path d="m3 8.5 3.25 3.25L13 4.5" />,
  alert: (
    <>
      <path d="M8 2.25 14 13H2L8 2.25Z" />
      <path d="M8 6.5v3" />
      <path d="M8 11.25h.01" />
    </>
  ),
  chevron: <path d="m6 3.5 4.5 4.5L6 12.5" />,
  settings: (
    <>
      <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
      <circle cx="5.5" cy="4.5" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="10.5" cy="8" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="6.5" cy="11.5" r="1.25" fill="currentColor" stroke="none" />
    </>
  ),
  play: <polygon points="4.5,3 13,8 4.5,13" />,
  stop: <rect x="3.75" y="3.75" width="8.5" height="8.5" rx="1.25" />,
  theme: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 2.25a5.75 5.75 0 0 1 0 11.5Z" fill="currentColor" stroke="none" />
    </>
  ),
  sun: (
    <>
      <circle cx="8" cy="8" r="3" />
      <path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.58 3.58l1.06 1.06M11.36 11.36l1.06 1.06M12.42 3.58l-1.06 1.06M4.64 11.36l-1.06 1.06" />
    </>
  ),
  moon: <path d="M12.75 9.85A5.25 5.25 0 0 1 6.15 3.25a5.5 5.5 0 1 0 6.6 6.6Z" />,
  studios: (
    <>
      <rect x="2.25" y="2.25" width="4.75" height="4.75" rx="1" />
      <rect x="9" y="2.25" width="4.75" height="4.75" rx="1" />
      <rect x="2.25" y="9" width="4.75" height="4.75" rx="1" />
      <rect x="9" y="9" width="4.75" height="4.75" rx="1" />
    </>
  ),
  projects: (
    <>
      <path d="M2.25 4.25A1.25 1.25 0 0 1 3.5 3h3l1.35 1.5h4.65A1.25 1.25 0 0 1 13.75 5.75v6A1.25 1.25 0 0 1 12.5 13h-9a1.25 1.25 0 0 1-1.25-1.25v-7.5Z" />
      <path d="M5.25 8.5h5.5" />
    </>
  ),
  people: (
    <>
      <circle cx="6" cy="5.5" r="2.25" />
      <path d="M2.25 13.5a3.75 3.75 0 0 1 7.5 0" />
      <circle cx="11.5" cy="6.25" r="1.75" />
      <path d="M10.75 13.5a3 3 0 0 1 3-3" />
    </>
  ),
  creative: (
    <>
      <rect x="2" y="3.25" width="12" height="9.5" rx="1.5" />
      <polygon points="6.5,5.75 10.75,8 6.5,10.25" />
    </>
  ),
  social: (
    <>
      <circle cx="4" cy="8" r="1.75" />
      <circle cx="12" cy="4" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <path d="M5.6 7.2 10.4 4.8M5.6 8.8l4.8 2.4" />
    </>
  ),
  assistant: (
    <>
      <path d="M2.5 4.25A1.75 1.75 0 0 1 4.25 2.5h7.5a1.75 1.75 0 0 1 1.75 1.75v5.5a1.75 1.75 0 0 1-1.75 1.75H6.5L3.5 14v-2.5h-.25A1.75 1.75 0 0 1 2.5 9.75v-5.5Z" />
      <path d="M8 4.75 8.65 6.35 10.25 7 8.65 7.65 8 9.25 7.35 7.65 5.75 7 7.35 6.35 8 4.75Z" />
    </>
  ),
};

export function VectorIcon({
  name,
  size = 16,
  className,
}: {
  name: VectorIconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

/** Cozy Twilight Lantern + Pixel V Crest for the left rail header. */
export function VeaselMark({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="1.5"
        y="1.5"
        width="21"
        height="21"
        rx="5"
        fill="var(--surface-panel, #14192B)"
        stroke="var(--accent-amber, #F5A623)"
        strokeWidth="1.5"
      />
      <path d="M5.5 6.5h3.25L12 15.25 15.25 6.5h3.25L13.5 18.5h-3L5.5 6.5Z" fill="currentColor" />
      <path d="M5.5 6.5h1.75L10.25 14.5 9.25 15.75 5.5 6.5Z" fill="var(--accent-amber, #F5A623)" />
      <rect x="16.5" y="15.5" width="3" height="3" rx="0.75" fill="var(--status-ok-fg, #34D399)" />
      <rect x="4.75" y="16.75" width="1.5" height="1.5" fill="var(--accent-cyan, #38BDF8)" />
    </svg>
  );
}
