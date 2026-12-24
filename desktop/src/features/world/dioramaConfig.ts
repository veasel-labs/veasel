export type DioramaSceneId = 'open-world' | 'village' | 'studio' | 'forge' | 'creative-studio';

export type HeroArchetypeId = 'architect' | 'implementer' | 'reviewer' | 'security';

export interface HeroArchetype {
  readonly id: HeroArchetypeId;
  readonly name: string;
  readonly roleTitle: string;
  readonly portrait: string;
  readonly accent: string;
  readonly workstationId: string;
  readonly description: string;
  readonly critterId: 'owl' | 'cat' | 'hedgehog' | 'lantern';
  readonly critterLabel: string;
  readonly critterImage?: string;
}

export interface WorldCritterPlacement {
  readonly id: 'owl' | 'cat' | 'hedgehog';
  readonly name: string;
  readonly image: string;
  readonly scene: DioramaSceneId;
  readonly x: number;
  readonly y: number;
}

export interface OpenWorldDistrict {
  readonly id: 'citadel-observatory' | 'guild-town-square' | 'refinery-forge' | 'creative-atelier';
  readonly label: string;
  readonly subtitle: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly targetScene: DioramaSceneId;
  readonly routePath?: '/mission-control' | '/library' | '/providers' | '/focus' | '/creative' | '/social';
  readonly accent: string;
}

export interface VillageHotspot {
  readonly id: 'observatory' | 'forge' | 'guild-hall' | 'creative-studio' | 'library';
  readonly label: string;
  readonly subtitle: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly targetScene?: DioramaSceneId;
  readonly routePath?: '/mission-control' | '/library' | '/providers' | '/focus' | '/creative' | '/social';
  readonly accent: string;
}

export interface CreativeWorkstation {
  readonly id: 'director-desk' | 'edit-suite' | 'motion-sound-booth' | 'social-dispatch-desk';
  readonly label: string;
  readonly subtitle: string;
  readonly archetype: HeroArchetypeId;
  readonly x: number;
  readonly y: number;
  readonly accent: string;
}

export interface StudioWorkstation {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly archetype: HeroArchetypeId;
  readonly x: number;
  readonly y: number;
}

export interface ForgeStation {
  readonly id: 'furnace' | 'anvil' | 'smithing-bench' | 'quench-trough';
  readonly label: string;
  readonly subtitle: string;
  readonly x: number;
  readonly y: number;
  readonly accent: string;
}

export interface DioramaSceneMeta {
  readonly id: DioramaSceneId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly shortcut: string;
  readonly artUrl: string;
  readonly alt: string;
}

const BASE = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : './';

export function worldArtUrl(file: string): string {
  const prefix = BASE.endsWith('/') ? BASE : `${BASE}/`;
  return `${prefix}world-art/${file}`;
}

export const DIORAMA_SCENES: readonly DioramaSceneMeta[] = [
  {
    id: 'open-world',
    label: 'Floating Island Open World',
    shortLabel: 'Open World',
    subtitle: 'Cozy HD-2D island connecting Citadel Keep, Guild Square, Forge & Creative Atelier',
    shortcut: '0',
    artUrl: worldArtUrl('open-world-mmo.webp'),
    alt: 'HD-2D floating island open world connecting NW Citadel Keep & Observatory, NE Guild Town Square, SW Refinery Forge & Waterwheel, and SE Creative Atelier & Broadcast Garden via the central Compass Mosaic Plaza',
  },
  {
    id: 'village',
    label: 'Engineering Village',
    shortLabel: 'Village',
    subtitle: 'Lantern-lit workspace grounds',
    shortcut: '1',
    artUrl: worldArtUrl('village.webp'),
    alt: 'Isometric HD-2D village map with Observatory Tower, Refinery Forge, Guild Studio, and Arcane Library',
  },
  {
    id: 'studio',
    label: 'Guild Studio',
    shortLabel: 'Studio',
    subtitle: 'Active project workstations & live agent sessions',
    shortcut: '2',
    artUrl: worldArtUrl('studio.webp'),
    alt: 'Isometric cutaway guild studio with Architecture Table, Alchemy Bench, Code Desk, and Tinker Bench',
  },
  {
    id: 'forge',
    label: 'Refinery Forge',
    shortLabel: 'Forge',
    subtitle: 'CI checks, merge queue & build verification',
    shortcut: '3',
    artUrl: worldArtUrl('forge.webp'),
    alt: 'Isometric cutaway stone forge with CI Furnace, Merge Anvil, Patch Bench, and Release Quench Trough',
  },
  {
    id: 'creative-studio',
    label: 'Creative Atelier',
    shortLabel: 'Creative',
    subtitle: 'Film, Color, Sound, Design & Social Broadcast workstations',
    shortcut: '4',
    artUrl: worldArtUrl('creative-atelier.webp'),
    alt: 'Isometric HD-2D Creative Atelier with Video & Color Bay, Sound & Foley Booth, Design Workbench, and Social Broadcast Deck',
  },
] as const;

export function getDioramaScene(id: DioramaSceneId): DioramaSceneMeta {
  return DIORAMA_SCENES.find((scene) => scene.id === id) ?? DIORAMA_SCENES[0]!;
}

export const HERO_ARCHETYPES: readonly HeroArchetype[] = [
  {
    id: 'architect',
    name: 'Architect',
    roleTitle: 'Systems & Planning',
    portrait: worldArtUrl('portrait-architect.webp'),
    accent: '#38BDF8',
    workstationId: 'architecture-table',
    description: 'Plans architecture, decomposes goals, and aligns worktrees before implementation.',
    critterId: 'owl',
    critterLabel: 'Lantern Owl',
    critterImage: worldArtUrl('critter-owl.webp'),
  },
  {
    id: 'implementer',
    name: 'Implementer',
    roleTitle: 'Build & Craft',
    portrait: worldArtUrl('portrait-implementer.webp'),
    accent: '#F5A623',
    workstationId: 'code-desk',
    description: 'Writes production code, refactors modules, and executes live workspace edits.',
    critterId: 'cat',
    critterLabel: 'Ember Cat',
    critterImage: worldArtUrl('critter-cat.webp'),
  },
  {
    id: 'reviewer',
    name: 'Reviewer',
    roleTitle: 'Verification & Quality',
    portrait: worldArtUrl('portrait-reviewer.webp'),
    accent: '#34D399',
    workstationId: 'alchemy-bench',
    description: 'Runs test suites, verifies diffs, and audits regressions before merge.',
    critterId: 'hedgehog',
    critterLabel: 'Mossy Hedgehog',
    critterImage: worldArtUrl('critter-hedgehog.webp'),
  },
  {
    id: 'security',
    name: 'Security',
    roleTitle: 'Guardrails & Ops',
    portrait: worldArtUrl('portrait-security.webp'),
    accent: '#FBBF49',
    workstationId: 'tinker-bench',
    description: 'Watches approvals, command policies, MCP permissions, and CI gates.',
    critterId: 'lantern',
    critterLabel: 'Ward Lantern',
  },
] as const;

export const WORLD_CRITTERS: readonly WorldCritterPlacement[] = [
  { id: 'owl', name: 'Lantern Owl', image: worldArtUrl('critter-owl.webp'), scene: 'open-world', x: 40, y: 24 },
  { id: 'cat', name: 'Ember Cat', image: worldArtUrl('critter-cat.webp'), scene: 'open-world', x: 58, y: 42 },
  {
    id: 'hedgehog',
    name: 'Mossy Hedgehog',
    image: worldArtUrl('critter-hedgehog.webp'),
    scene: 'open-world',
    x: 64,
    y: 69,
  },
  { id: 'owl', name: 'Lantern Owl', image: worldArtUrl('critter-owl.webp'), scene: 'village', x: 52, y: 28 },
  { id: 'cat', name: 'Ember Cat', image: worldArtUrl('critter-cat.webp'), scene: 'village', x: 42, y: 63 },
  {
    id: 'hedgehog',
    name: 'Mossy Hedgehog',
    image: worldArtUrl('critter-hedgehog.webp'),
    scene: 'village',
    x: 74,
    y: 67,
  },
  { id: 'owl', name: 'Lantern Owl', image: worldArtUrl('critter-owl.webp'), scene: 'studio', x: 52, y: 37 },
  { id: 'cat', name: 'Ember Cat', image: worldArtUrl('critter-cat.webp'), scene: 'studio', x: 47, y: 76 },
  {
    id: 'hedgehog',
    name: 'Mossy Hedgehog',
    image: worldArtUrl('critter-hedgehog.webp'),
    scene: 'studio',
    x: 23,
    y: 58,
  },
  { id: 'cat', name: 'Ember Cat', image: worldArtUrl('critter-cat.webp'), scene: 'forge', x: 56, y: 59 },
  { id: 'owl', name: 'Lantern Owl', image: worldArtUrl('critter-owl.webp'), scene: 'creative-studio', x: 42, y: 64 },
  {
    id: 'hedgehog',
    name: 'Mossy Hedgehog',
    image: worldArtUrl('critter-hedgehog.webp'),
    scene: 'creative-studio',
    x: 67,
    y: 42,
  },
] as const;

export function getHeroArchetype(id: HeroArchetypeId): HeroArchetype {
  return HERO_ARCHETYPES.find((hero) => hero.id === id) ?? HERO_ARCHETYPES[1]!;
}

/**
 * Deterministically maps a live backend session to one of the 4 hero portraits
 * based on its real title/role/provider or index fallback.
 */
export function resolveSessionArchetype(
  session: { title?: string | null; provider?: string | null; id: string },
  index: number,
): HeroArchetype {
  const hay = `${session.title ?? ''} ${session.provider ?? ''}`.toLowerCase();
  if (/arch|plan|design|spec|trd|prd|goal/.test(hay)) return getHeroArchetype('architect');
  if (/review|test|qa|verify|audit|lint|check/.test(hay)) return getHeroArchetype('reviewer');
  if (/sec|guard|auth|policy|ops|infra|forge|ci|merge/.test(hay)) return getHeroArchetype('security');
  if (/impl|fix|feat|build|code|ui|refact|claude|codex|opencode/.test(hay) && index % 4 === 1) {
    return getHeroArchetype('implementer');
  }
  const order: readonly HeroArchetypeId[] = ['implementer', 'architect', 'reviewer', 'security'];
  return getHeroArchetype(order[index % order.length]!);
}

export const OPEN_WORLD_DISTRICTS: readonly OpenWorldDistrict[] = [
  {
    id: 'citadel-observatory',
    label: 'Citadel Keep & Observatory',
    subtitle: 'Mission Control, Approvals & Village Grounds',
    x: 29,
    y: 26,
    width: 22,
    height: 25,
    targetScene: 'village',
    routePath: '/mission-control',
    accent: '#76C7F0',
  },
  {
    id: 'guild-town-square',
    label: 'Guild Town Square',
    subtitle: 'Active Project Studio & Live Agent Sessions',
    x: 68,
    y: 31,
    width: 22,
    height: 25,
    targetScene: 'studio',
    accent: '#F0C060',
  },
  {
    id: 'refinery-forge',
    label: 'Refinery Forge & Waterwheel',
    subtitle: 'CI Furnace, Merge Anvil & Worktrees',
    x: 27,
    y: 67,
    width: 22,
    height: 25,
    targetScene: 'forge',
    accent: '#F59E42',
  },
  {
    id: 'creative-atelier',
    label: 'Creative Atelier & Garden',
    subtitle: 'Film, Sound, Design & Social Broadcast',
    x: 73,
    y: 66,
    width: 22,
    height: 25,
    targetScene: 'creative-studio',
    accent: '#F472B6',
  },
] as const;

export const VILLAGE_HOTSPOTS: readonly VillageHotspot[] = [
  {
    id: 'observatory',
    label: 'Observatory Tower',
    subtitle: 'Mission Control & Telemetry',
    x: 44.5,
    y: 25.5,
    width: 15,
    height: 36,
    routePath: '/mission-control',
    accent: '#76C7F0',
  },
  {
    id: 'forge',
    label: 'Refinery Forge',
    subtitle: 'CI, Merge Queue & Builds',
    x: 31,
    y: 53.5,
    width: 24,
    height: 32,
    targetScene: 'forge',
    accent: '#F59E42',
  },
  {
    id: 'guild-hall',
    label: 'Guild Studio',
    subtitle: 'Active Project & Agents',
    x: 66,
    y: 39.5,
    width: 23,
    height: 38,
    targetScene: 'studio',
    accent: '#F0C060',
  },
  {
    id: 'creative-studio',
    label: 'Creative Atelier',
    subtitle: 'Film, Sound, Design & Social Broadcast',
    x: 17,
    y: 34,
    width: 19,
    height: 28,
    targetScene: 'creative-studio',
    accent: '#F472B6',
  },
  {
    id: 'library',
    label: 'Arcane Library',
    subtitle: 'Skills, MCP & Extensions',
    x: 81,
    y: 71.5,
    width: 22,
    height: 33,
    routePath: '/library',
    accent: '#6BD4A2',
  },
] as const;

export const CREATIVE_STUDIO_WORKSTATIONS: readonly CreativeWorkstation[] = [
  {
    id: 'edit-suite',
    label: 'Video & Color Bay',
    subtitle: 'NLE editing, color grading, cinema camera & FFmpeg',
    archetype: 'implementer',
    x: 36,
    y: 34,
    accent: '#F2A949',
  },
  {
    id: 'motion-sound-booth',
    label: 'Sound & Foley Booth',
    subtitle: 'Acoustic vocal booth, mixing console & SFX craft',
    archetype: 'reviewer',
    x: 61,
    y: 38,
    accent: '#57D19A',
  },
  {
    id: 'director-desk',
    label: 'Design Workbench',
    subtitle: 'Brand, illustration, Pantone & visual assets',
    archetype: 'architect',
    x: 36,
    y: 67,
    accent: '#6CC4F0',
  },
  {
    id: 'social-dispatch-desk',
    label: 'Social Broadcast Deck',
    subtitle: 'Storyboard wall, ring light & social queue',
    archetype: 'security',
    x: 61,
    y: 73,
    accent: '#F472B6',
  },
] as const;

export function resolveCreativeWorkstationId(roleOrName: string): CreativeWorkstation['id'] {
  const hay = roleOrName.toLowerCase();
  if (/social|brand|campaign|intent|dispatch|x\.com|twitter|thread|publish|broadcast/.test(hay)) {
    return 'social-dispatch-desk';
  }
  if (/motion|sound|audio|music|voice|foley|mix|glax|audacity|sfx/.test(hay)) {
    return 'motion-sound-booth';
  }
  if (/edit|video|color|grade|cinema|camera|kdenlive|ffmpeg|render|cut|montage|clip/.test(hay)) {
    return 'edit-suite';
  }
  return 'director-desk';
}

export function resolveForgeStationId(haystack: string): ForgeStation['id'] {
  const hay = haystack.toLowerCase();
  if (/ci|test|build|lint|check|remed|furnace/.test(hay)) return 'furnace';
  if (/merge|pr|queue|anvil|review/.test(hay)) return 'anvil';
  if (/quench|release|done|deploy|ship/.test(hay)) return 'quench-trough';
  return 'smithing-bench';
}

export function resolvePersonStudioScenes(
  studioBindings?: readonly string[] | null,
  role?: string | null,
): DioramaSceneId[] {
  const scenes = new Set<DioramaSceneId>(['open-world']);
  let explicitCount = 0;
  for (const raw of studioBindings ?? []) {
    const token = raw.trim().toLowerCase();
    if (!token) continue;
    if (token === 'open-world' || token === 'island') {
      scenes.add('open-world');
      explicitCount += 1;
    } else if (token === 'village' || token === 'engineering-village') {
      scenes.add('village');
      explicitCount += 1;
    } else if (token === 'studio' || token === 'guild-studio' || token === 'engineering') {
      scenes.add('studio');
      explicitCount += 1;
    } else if (token === 'forge' || token === 'refinery-forge') {
      scenes.add('forge');
      explicitCount += 1;
    } else if (token === 'creative-studio' || token === 'social-studio' || token === 'creative' || token === 'social') {
      scenes.add('creative-studio');
      explicitCount += 1;
    }
  }
  if (explicitCount > 0) return [...scenes];

  // Fallback by role when explicit studio_bindings are unset: visible on open-world, village grounds + role room
  scenes.add('village');
  const lower = (role ?? '').toLowerCase();
  if (/creative|director|social|media|video|audio|brand|community|edit|motion/.test(lower)) {
    scenes.add('creative-studio');
  } else if (/forge|ci|release|sec|ops|infra|audit|merge|deploy/.test(lower)) {
    scenes.add('forge');
  } else {
    scenes.add('studio');
  }
  return [...scenes];
}

export const STUDIO_WORKSTATIONS: readonly StudioWorkstation[] = [
  {
    id: 'architecture-table',
    label: 'Architecture Table',
    subtitle: 'Blueprints & Goal Planning',
    archetype: 'architect',
    x: 47,
    y: 41,
  },
  {
    id: 'alchemy-bench',
    label: 'Alchemy & Testing Bench',
    subtitle: 'Verification & Review',
    archetype: 'reviewer',
    x: 28,
    y: 55,
  },
  {
    id: 'code-desk',
    label: 'Code Desk',
    subtitle: 'Implementation & Edits',
    archetype: 'implementer',
    x: 42,
    y: 73,
  },
  {
    id: 'tinker-bench',
    label: 'Tinker & Security Bench',
    subtitle: 'Tools, MCP & Guardrails',
    archetype: 'security',
    x: 58,
    y: 76,
  },
  // Overflow slots for >4 live sessions
  {
    id: 'hearth-dais',
    label: 'Hearthside Briefing',
    subtitle: 'Active Session Overflow',
    archetype: 'architect',
    x: 56,
    y: 47,
  },
  {
    id: 'supply-stall',
    label: 'Provision Stall',
    subtitle: 'Active Session Overflow',
    archetype: 'implementer',
    x: 74,
    y: 53,
  },
] as const;

export const FORGE_STATIONS: readonly ForgeStation[] = [
  {
    id: 'furnace',
    label: 'CI & Build Furnace',
    subtitle: 'Active CI remediation & build checks',
    x: 43,
    y: 37,
    accent: '#F97316',
  },
  {
    id: 'anvil',
    label: 'Merge Anvil',
    subtitle: 'Refinery merge queue & verification gate',
    x: 50,
    y: 56,
    accent: '#F5B041',
  },
  {
    id: 'smithing-bench',
    label: 'Patch & Worktree Bench',
    subtitle: 'Active git worktrees & staged changes',
    x: 32,
    y: 50,
    accent: '#76C7F0',
  },
  {
    id: 'quench-trough',
    label: 'Release Quench',
    subtitle: 'Completed & merged artifacts',
    x: 69,
    y: 63,
    accent: '#57D19A',
  },
] as const;
