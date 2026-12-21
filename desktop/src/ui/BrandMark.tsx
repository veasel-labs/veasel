import type { ReactNode } from 'react';
import styles from './ui.module.css';

export type BrandCategory = 'provider' | 'social' | 'creative';

export type BrandKey =
  | 'claude'
  | 'openai'
  | 'meta'
  | 'cursor'
  | 'gemini'
  | 'opencode'
  | 'copilot'
  | 'llama'
  | 'veasel'
  | 'x'
  | 'youtube'
  | 'linkedin'
  | 'discord'
  | 'github'
  | 'bluesky'
  | 'mastodon'
  | 'reddit'
  | 'instagram'
  | 'kdenlive'
  | 'blender'
  | 'obs'
  | 'reaper'
  | 'inkscape'
  | 'gimp'
  | 'krita'
  | 'ffmpeg';

export interface BrandMeta {
  readonly key: BrandKey;
  readonly label: string;
  readonly category: BrandCategory;
}

export const BRAND_META: Record<BrandKey, BrandMeta> = {
  claude: { key: 'claude', label: 'Claude', category: 'provider' },
  openai: { key: 'openai', label: 'OpenAI', category: 'provider' },
  meta: { key: 'meta', label: 'Meta', category: 'provider' },
  cursor: { key: 'cursor', label: 'Cursor', category: 'provider' },
  gemini: { key: 'gemini', label: 'Gemini', category: 'provider' },
  opencode: { key: 'opencode', label: 'OpenCode', category: 'provider' },
  copilot: { key: 'copilot', label: 'GitHub Copilot', category: 'provider' },
  llama: { key: 'llama', label: 'Llama', category: 'provider' },
  veasel: { key: 'veasel', label: 'Veasel', category: 'provider' },
  x: { key: 'x', label: 'X', category: 'social' },
  youtube: { key: 'youtube', label: 'YouTube', category: 'social' },
  linkedin: { key: 'linkedin', label: 'LinkedIn', category: 'social' },
  discord: { key: 'discord', label: 'Discord', category: 'social' },
  github: { key: 'github', label: 'GitHub', category: 'social' },
  bluesky: { key: 'bluesky', label: 'Bluesky', category: 'social' },
  mastodon: { key: 'mastodon', label: 'Mastodon', category: 'social' },
  reddit: { key: 'reddit', label: 'Reddit', category: 'social' },
  instagram: { key: 'instagram', label: 'Instagram', category: 'social' },
  kdenlive: { key: 'kdenlive', label: 'Kdenlive', category: 'creative' },
  blender: { key: 'blender', label: 'Blender', category: 'creative' },
  obs: { key: 'obs', label: 'OBS Studio', category: 'creative' },
  reaper: { key: 'reaper', label: 'REAPER', category: 'creative' },
  inkscape: { key: 'inkscape', label: 'Inkscape', category: 'creative' },
  gimp: { key: 'gimp', label: 'GIMP', category: 'creative' },
  krita: { key: 'krita', label: 'Krita', category: 'creative' },
  ffmpeg: { key: 'ffmpeg', label: 'FFmpeg', category: 'creative' },
};

const BRAND_ALIASES: Record<string, BrandKey> = {
  claude: 'claude',
  'claude-code': 'claude',
  'claude-cli': 'claude',
  anthropic: 'claude',
  openai: 'openai',
  codex: 'openai',
  'codex-cli': 'openai',
  gpt: 'openai',
  chatgpt: 'openai',
  meta: 'meta',
  muse: 'meta',
  'meta-ai': 'meta',
  cursor: 'cursor',
  'cursor-agent': 'cursor',
  'cursor-cli': 'cursor',
  gemini: 'gemini',
  agy: 'gemini',
  antigravity: 'gemini',
  'antigravity-cli': 'gemini',
  google: 'gemini',
  'google-gemini': 'gemini',
  'gemini-cli': 'gemini',
  opencode: 'opencode',
  'open-code': 'opencode',
  copilot: 'copilot',
  'copilot-cli': 'copilot',
  'github-copilot': 'copilot',
  llama: 'llama',
  'llama-v': 'llama',
  ollama: 'llama',
  'llama.cpp': 'llama',
  llamacpp: 'llama',
  veasel: 'veasel',
  'veasel-cli': 'veasel',
  'veasel-agent': 'veasel',
  x: 'x',
  twitter: 'x',
  'x-twitter': 'x',
  xurl: 'x',
  youtube: 'youtube',
  yt: 'youtube',
  'youtube-data': 'youtube',
  'youtube-api': 'youtube',
  linkedin: 'linkedin',
  discord: 'discord',
  github: 'github',
  'github-discussions': 'github',
  gh: 'github',
  bluesky: 'bluesky',
  bsky: 'bluesky',
  mastodon: 'mastodon',
  reddit: 'reddit',
  instagram: 'instagram',
  ig: 'instagram',
  kdenlive: 'kdenlive',
  'kdenlive-mcp': 'kdenlive',
  blender: 'blender',
  'blender-mcp': 'blender',
  obs: 'obs',
  'obs-studio': 'obs',
  'obs-mcp': 'obs',
  reaper: 'reaper',
  'reaper-mcp': 'reaper',
  inkscape: 'inkscape',
  'inkscape-mcp': 'inkscape',
  gimp: 'gimp',
  'gimp-mcp': 'gimp',
  krita: 'krita',
  'krita-mcp': 'krita',
  ffmpeg: 'ffmpeg',
  'ffmpeg-mcp': 'ffmpeg',
};

/**
 * Resolves any provider ID, harness name, social platform, or creative MCP reference
 * to its canonical BrandKey, or returns null if unrecognized.
 */
export function resolveBrandKey(raw?: string | null): BrandKey | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^mcp:/, '')
    .replace(/\([^)]*\)/g, '')
    .trim()
    .replace(/[\s_]+/g, '-');

  if (!cleaned) return null;
  const direct = BRAND_ALIASES[cleaned];
  if (direct) return direct;

  if (cleaned.endsWith('-mcp')) {
    const stripped = cleaned.slice(0, -4);
    const match = BRAND_ALIASES[stripped];
    if (match) return match;
  }

  return null;
}

const BRAND_GLYPHS: Record<BrandKey, ReactNode> = {
  claude: (
    <g fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
      <path d="M12 2.75v4.5M12 16.75v4.5M2.75 12h4.5M16.75 12h4.5" />
      <path d="m5.46 5.46 3.18 3.18M15.36 15.36l3.18 3.18M18.54 5.46l-3.18 3.18M8.64 15.36l-3.18 3.18" />
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
    </g>
  ),
  openai: (
    <g fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2.5a4.2 4.2 0 0 1 3.7 2.2l3.8 2.2a4.2 4.2 0 0 1 1.6 5.7 4.2 4.2 0 0 1-1.6 5.7l-3.8 2.2a4.2 4.2 0 0 1-7.4 0l-3.8-2.2a4.2 4.2 0 0 1-1.6-5.7 4.2 4.2 0 0 1 1.6-5.7l3.8-2.2A4.2 4.2 0 0 1 12 2.5Z" />
      <polygon points="12,7.2 16.15,9.6 16.15,14.4 12,16.8 7.85,14.4 7.85,9.6" />
      <path d="M12 2.5v4.7M19.5 6.9l-3.35 2.7M19.5 17.1l-3.35-2.7M12 21.5v-4.7M4.5 17.1l3.35-2.7M4.5 6.9l3.35 2.7" />
    </g>
  ),
  meta: (
    <path
      d="M6.8 7.5c-2.6 0-4.3 2.15-4.3 4.65 0 2.4 1.55 4.35 3.9 4.35 2.15 0 3.45-1.75 5.6-5.3 2.15 3.55 3.45 5.3 5.6 5.3 2.35 0 3.9-1.95 3.9-4.35 0-2.5-1.7-4.65-4.3-4.65-1.95 0-3.45 1.35-5.2 4.15C10.25 8.85 8.75 7.5 6.8 7.5Z"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  cursor: (
    <g fill="currentColor">
      <path d="M12 2.25 20.5 7.15v9.7L12 21.75l-8.5-4.9v-9.7L12 2.25Zm0 2.3L5.6 8.25v7.5L12 19.45l6.4-3.7v-7.5L12 4.55Z" />
      <path d="M12 12 20.2 7.3 12 19.4V12Z" fillOpacity="0.82" />
      <path d="M12 12 3.8 7.3 12 4.6 20.2 7.3 12 12Z" fillOpacity="0.38" />
    </g>
  ),
  gemini: (
    <path
      d="M12 2.25c.7 5.25 4.5 9.05 9.75 9.75-5.25.7-9.05 4.5-9.75 9.75-.7-5.25-4.5-9.05-9.75-9.75 5.25-.7 9.05-4.5 9.75-9.75Z"
      fill="currentColor"
    />
  ),
  opencode: (
    <g fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
      <rect x="8.25" y="8.25" width="7.5" height="7.5" fill="currentColor" stroke="none" />
    </g>
  ),
  copilot: (
    <g fill="currentColor">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 3.5c-4.3 0-7.5 2.75-8 6.5-.85.45-1.5 1.35-1.5 2.45v2.05c0 1.25.95 2.25 2.15 2.4.95 2.15 3.85 3.6 7.35 3.6s6.4-1.45 7.35-3.6c1.2-.15 2.15-1.15 2.15-2.4v-2.05c0-1.1-.65-2-1.5-2.45-.5-3.75-3.7-6.5-8-6.5Zm-3.75 7.25c-1.45 0-2.5 1.15-2.5 2.6s1.05 2.65 2.5 2.65c1.3 0 2.35-.95 2.55-2.2h2.4c.2 1.25 1.25 2.2 2.55 2.2 1.45 0 2.5-1.2 2.5-2.65s-1.05-2.6-2.5-2.6c-1.25 0-2.25.8-2.5 1.95h-2.5c-.25-1.15-1.25-1.95-2.5-1.95Zm.25 1.75a.85.85 0 1 0 0 1.7.85.85 0 0 0 0-1.7Zm7 0a.85.85 0 1 0 0 1.7.85.85 0 0 0 0-1.7Z"
      />
    </g>
  ),
  llama: (
    <path
      d="M8.5 3.25c.75 0 1.35.95 1.55 2.35l.45 2.4h3l.45-2.4c.2-1.4.8-2.35 1.55-2.35.85 0 1.45 1.25 1.3 2.9l-.35 3.6 1.55 1.15c.95.7 1.35 1.9.95 3.05-.35 1.05-1.35 1.75-2.45 1.75H16v5.05H8V15.7h-.5c-1.1 0-2.1-.7-2.45-1.75-.4-1.15 0-2.35.95-3.05l1.55-1.15-.35-3.6c-.15-1.65.45-2.9 1.3-2.9Zm1.75 8.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm3.5 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z"
      fill="currentColor"
      fillRule="evenodd"
      clipRule="evenodd"
    />
  ),
  veasel: (
    <g>
      <path d="M4 5.25 10.65 19h2.7L20 5.25h-3L12 15.8 7 5.25H4Z" fill="currentColor" />
      <rect x="10.5" y="4.75" width="3" height="3" rx="0.6" fill="currentColor" />
    </g>
  ),
  x: (
    <path
      d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231L18.244 2.25Zm-1.161 17.52h1.833L7.084 4.126H5.117l11.966 15.644Z"
      fill="currentColor"
    />
  ),
  youtube: (
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M21.58 7.19a2.75 2.75 0 0 0-1.94-1.95C17.93 4.75 12 4.75 12 4.75s-5.93 0-7.64.49A2.75 2.75 0 0 0 2.42 7.2 28.7 28.7 0 0 0 2 12a28.7 28.7 0 0 0 .42 4.81 2.75 2.75 0 0 0 1.94 1.95c1.71.49 7.64.49 7.64.49s5.93 0 7.64-.49a2.75 2.75 0 0 0 1.94-1.95A28.7 28.7 0 0 0 22 12a28.7 28.7 0 0 0-.42-4.81ZM10 15.15V8.85L15.45 12 10 15.15Z"
      fill="currentColor"
    />
  ),
  linkedin: (
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M4.5 2.75h15c.97 0 1.75.78 1.75 1.75v15c0 .97-.78 1.75-1.75 1.75h-15A1.75 1.75 0 0 1 2.75 19.5v-15c0-.97.78-1.75 1.75-1.75Zm3.85 5.65a1.35 1.35 0 1 0 0-2.7 1.35 1.35 0 0 0 0 2.7ZM7.1 10.1v8.15h2.5V10.1H7.1Zm4.5 0v8.15h2.45v-4.25c0-1.15.7-1.9 1.7-1.9.95 0 1.45.7 1.45 1.9v4.25h2.45v-4.8c0-2.25-1.2-3.55-3-3.55-1.25 0-2.1.6-2.55 1.35V10.1H11.6Z"
      fill="currentColor"
    />
  ),
  discord: (
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M19.27 5.33A16.6 16.6 0 0 0 15.1 4l-.53 1.08a15.3 15.3 0 0 0-5.14 0L8.9 4a16.6 16.6 0 0 0-4.17 1.33C2.1 9.25 1.38 13.07 1.74 16.84a16.7 16.7 0 0 0 5.05 2.56l1.08-1.76a10.7 10.7 0 0 1-1.7-.82l.41-.32a11.8 11.8 0 0 0 10.84 0l.41.32c-.54.32-1.1.6-1.7.82l1.08 1.76a16.7 16.7 0 0 0 5.05-2.56c.42-4.37-.72-8.15-2.99-11.51ZM8.95 14.55c-.97 0-1.77-.9-1.77-2s.78-2 1.77-2 1.78.9 1.77 2c0 1.1-.78 2-1.77 2Zm6.1 0c-.97 0-1.77-.9-1.77-2s.78-2 1.77-2 1.78.9 1.77 2c0 1.1-.78 2-1.77 2Z"
      fill="currentColor"
    />
  ),
  github: (
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2.25C6.6 2.25 2.25 6.6 2.25 12c0 4.32 2.8 7.98 6.68 9.27.49.09.67-.21.67-.47 0-.23-.01-1-.01-1.82-2.72.59-3.29-1.15-3.29-1.15-.44-1.13-1.08-1.43-1.08-1.43-.89-.6.07-.59.07-.59.98.07 1.5 1 1.5 1 .87 1.5 2.29 1.07 2.85.82.09-.63.34-1.07.62-1.31-2.17-.25-4.45-1.09-4.45-4.84 0-1.07.38-1.94 1.01-2.62-.1-.25-.44-1.24.1-2.59 0 0 .82-.26 2.68 1a9.35 9.35 0 0 1 4.88 0c1.86-1.26 2.68-1 2.68-1 .54 1.35.2 2.34.1 2.59.63.68 1.01 1.55 1.01 2.62 0 3.76-2.28 4.59-4.46 4.83.35.3.66.9.66 1.81 0 1.31-.01 2.36-.01 2.69 0 .26.18.57.68.47A9.76 9.76 0 0 0 21.75 12c0-5.4-4.35-9.75-9.75-9.75Z"
      fill="currentColor"
    />
  ),
  bluesky: (
    <path
      d="M5.65 4.25c2.25 1.68 4.65 5.1 6.35 7.42 1.7-2.32 4.1-5.74 6.35-7.42 1.65-1.23 4.3-2.18 4.3.85 0 .6-.35 5.08-.55 5.8-.72 2.53-3.32 3.17-5.65 2.78 4.05.68 5.08 2.95 2.85 5.22-4.22 4.3-6.06-1.08-6.53-2.46-.1-.28-.14-.42-.77-.42-.63 0-.67.14-.77.42-.47 1.38-2.31 6.76-6.53 2.46-2.23-2.27-1.2-4.54 2.85-5.22-2.33.39-4.93-.25-5.65-2.78-.2-.72-.55-5.2-.55-5.8 0-3.03 2.65-2.08 4.3-.85Z"
      fill="currentColor"
    />
  ),
  mastodon: (
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M20.65 13.7c-.28 1.44-2.5 3.01-5.05 3.31-1.33.16-2.64.31-4.04.24-2.28-.11-4.08-.55-4.08-.55 0 .22.01.44.04.64.29 2.2 2.18 2.33 3.97 2.4 1.81.06 3.42-.45 3.42-.45l.07 1.64s-1.26.68-3.51.8c-1.24.07-2.78-.03-4.57-.5-3.89-1.03-4.56-5.17-4.66-9.37-.03-1.25-.01-2.42-.01-3.41 0-4.3 2.82-5.56 2.82-5.56 1.42-.65 3.86-.93 6.39-.95h.06c2.53.02 4.97.3 6.39.95 0 0 2.82 1.26 2.82 5.56 0 0 .04 3.17-.67 5.29Zm-3.1-4.68v5.12h-2.03V9.17c0-1.03-.43-1.55-1.3-1.55-.96 0-1.44.62-1.44 1.84v2.67h-2.02V9.46c0-1.22-.48-1.84-1.44-1.84-.87 0-1.3.52-1.3 1.55v4.97H6V9.02c0-1.02.26-1.83.79-2.43.54-.6 1.25-.91 2.13-.91 1.02 0 1.79.39 2.3 1.17l.5.83.5-.83c.51-.78 1.28-1.17 2.3-1.17.88 0 1.59.31 2.13.91.53.6.79 1.41.79 2.43Z"
      fill="currentColor"
    />
  ),
  reddit: (
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M21 12.25a2.1 2.1 0 0 0-3.54-1.52 10.1 10.1 0 0 0-4.96-1.57l.84-3.95 2.74.58a1.5 1.5 0 1 0 .25-1.15l-3.36-.71a.55.55 0 0 0-.65.42l-.96 4.53a10.15 10.15 0 0 0-5.13 1.58A2.1 2.1 0 1 0 4.1 13.9a3.5 3.5 0 0 0-.05.58c0 2.97 3.56 5.38 7.95 5.38s7.95-2.41 7.95-5.38c0-.2-.02-.4-.05-.59A2.1 2.1 0 0 0 21 12.25ZM8.65 13.5a1.25 1.25 0 1 1 2.5 0 1.25 1.25 0 0 1-2.5 0Zm6.86 3.24c-.88.88-2.55.95-3.51.95s-2.63-.07-3.51-.95a.55.55 0 1 1 .78-.78c.56.56 1.73.65 2.73.65s2.17-.09 2.73-.65a.55.55 0 0 1 .78.78Zm-.16-1.99a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Z"
      fill="currentColor"
    />
  ),
  instagram: (
    <g fill="none" stroke="currentColor" strokeWidth="1.9">
      <rect x="3.25" y="3.25" width="17.5" height="17.5" rx="5" />
      <circle cx="12" cy="12" r="4.1" />
      <circle cx="17.35" cy="6.65" r="1.15" fill="currentColor" stroke="none" />
    </g>
  ),
  kdenlive: (
    <g fill="currentColor">
      <rect x="11.25" y="5.5" width="1.5" height="15.5" rx="0.75" />
      <polygon points="8.25,2.75 15.75,2.75 12,7.25" />
      <rect x="3" y="9" width="6.5" height="2.4" rx="1" />
      <rect x="4.5" y="13.2" width="5" height="2.4" rx="1" />
      <rect x="2.5" y="17.4" width="7" height="2.4" rx="1" />
      <polygon points="15.25,9.5 21.25,13.5 15.25,17.5" />
    </g>
  ),
  blender: (
    <g fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
      <circle cx="14.2" cy="13.2" r="5.3" />
      <circle cx="14.2" cy="13.2" r="2.1" fill="currentColor" stroke="none" />
      <path d="M12.2 8.2 7.2 4.2M9.2 12.1 3.4 12.1M10.4 16.4 5.4 20.1" />
    </g>
  ),
  obs: (
    <g fill="none" stroke="currentColor" strokeWidth="1.85">
      <circle cx="12" cy="12" r="9.25" />
      <path
        d="M12 6.2a4.6 4.6 0 0 1 4 6.9M17 14.9a4.6 4.6 0 0 1-8 0M7 14.9a4.6 4.6 0 0 1 4-6.9"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="1.75" fill="currentColor" stroke="none" />
    </g>
  ),
  reaper: (
    <g fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2.75 19.5 6.8c.45 6.2-2.2 11.45-7.5 14.45-5.3-3-7.95-8.25-7.5-14.45L12 2.75Z" />
      <path d="M7.5 12.2h1.8l1.2-3.7 2.2 6.8 1.5-4.3 1.3 1.2h1.5" />
    </g>
  ),
  inkscape: (
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2.5 20.75 12c.85.92.32 2.08-.85 2.38l-2.3.58c-.65.17-.82.78-.3 1.22l1.25 1.05c.85.72.3 1.88-.88 2.08l-4.25.72c-1.15.2-2.1-.32-2.48-1.12l-.42-.85c-.38-.68-1.35-.72-1.85-.12l-.92.88c-.78.7-2.02.42-2.42-.48l-.38-.85c-.28-.6-.88-.92-1.65-1.12l-1.1-.28c-1.18-.3-1.7-1.45-.85-2.38L12 2.5Zm0 2.75-3.35 3.6h2.1l1.25 1.3 1.25-1.3h2.1L12 5.25Z"
      fill="currentColor"
    />
  ),
  gimp: (
    <g fill="currentColor">
      <path d="M6.2 4.5 9.2 8.2c1.45-.65 3.6-.75 5.4-.15L17.8 4.8l1.45 4.85c.65 1.4.45 3.35-.7 4.7-1.55 1.8-4.55 2.5-7.45 1.95-2.7-.52-4.8-2.05-5.35-4.15-.38-1.45.05-3.1.95-4.35L6.2 4.5Z" />
      <path d="M4.2 18.6 18.8 11.4" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" fill="none" />
      <circle cx="10.2" cy="11.2" r="1" fill="var(--surface-panel, #101218)" />
      <circle cx="14.2" cy="11" r="1" fill="var(--surface-panel, #101218)" />
    </g>
  ),
  krita: (
    <g fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11.25" cy="13.25" r="7.5" />
      <path d="m20.5 3.5-8.4 8.4" strokeWidth="2.4" />
      <path d="M10.8 13.7c-1.85.5-2.95 1.9-2.75 3.45 1.55.2 2.95-.9 3.45-2.75" fill="currentColor" stroke="none" />
    </g>
  ),
  ffmpeg: (
    <path
      d="M3.5 4.75h6.25l-6.25 6.25h8.75l-8.75 8.25h6.25l10.75-10.75V4.75h-5.75L9.5 10"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
};

export interface BrandMarkProps {
  /** Brand ID, harness, provider, social platform, or creative tool name/alias. */
  brand?: string | null;
  /** Icon width/height in pixels (default 16). */
  size?: number;
  /** Apply semantic brand tint color with theme-aware contrast. */
  tinted?: boolean;
  /** Standalone accessible label; when omitted the mark is aria-hidden="true". */
  label?: string;
  className?: string;
}

export function BrandMark({ brand, size = 16, tinted = false, label, className }: BrandMarkProps) {
  const key = resolveBrandKey(brand);
  if (!key) return null;

  const decorative = !label;
  const classes = className ? `${styles.brandMark} ${className}` : styles.brandMark;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={classes}
      data-brand={key}
      data-tinted={tinted ? 'true' : undefined}
      aria-hidden={decorative ? 'true' : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
    >
      {BRAND_GLYPHS[key]}
    </svg>
  );
}
