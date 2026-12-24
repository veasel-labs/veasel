import type { Person } from '../../lib/api';

export const PERSON_CHARACTERS = ['scout', 'maker', 'scholar', 'keeper'] as const;
export type PersonCharacter = (typeof PERSON_CHARACTERS)[number];
export type PersonCharacterSprite = `char-${PersonCharacter}`;

export const PERSON_SPRITES = ['architect', 'implementer', 'reviewer', 'security', 'director', 'custom'] as const;
export type PersonSpriteKind = (typeof PERSON_SPRITES)[number];

export const PERSON_OUTFITS = ['hearth-robe', 'tinker-apron', 'sentinel-plate', 'studio-jacket'] as const;
export type PersonOutfitKind = (typeof PERSON_OUTFITS)[number];

export const PERSON_HATS = ['none', 'goggles', 'hood', 'beret', 'helm'] as const;
export type PersonHatKind = (typeof PERSON_HATS)[number];

export const PERSON_ACCESSORIES = ['crystal', 'wrench', 'lantern', 'quill', 'mic', 'none'] as const;
export type PersonAccessoryKind = (typeof PERSON_ACCESSORIES)[number];

export interface ResolvedPersonNpcAppearance {
  character: PersonCharacter;
  accent: string;
  sprite: PersonSpriteKind;
  outfit: PersonOutfitKind;
  hat: PersonHatKind;
  accessory: PersonAccessoryKind;
}

/** The same durable choice is used in the roster portrait and the live world character. */
export function personCharacter(person: Person): PersonCharacter {
  const configured = person.avatar?.character;
  if (PERSON_CHARACTERS.some((choice) => choice === configured)) return configured as PersonCharacter;
  let hash = 2166136261;
  for (const letter of person.id) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  return PERSON_CHARACTERS[(hash >>> 0) % PERSON_CHARACTERS.length]!;
}

export function personCharacterSprite(person: Person): PersonCharacterSprite {
  return `char-${personCharacter(person)}`;
}

function defaultSpriteForRole(role: string): PersonSpriteKind {
  const lower = role.toLowerCase();
  if (lower.includes('architect') || lower.includes('planner')) return 'architect';
  if (lower.includes('review') || lower.includes('qa')) return 'reviewer';
  if (lower.includes('sec') || lower.includes('audit')) return 'security';
  if (lower.includes('director') || lower.includes('community') || lower.includes('social')) return 'director';
  return 'implementer';
}

export function personNpcAppearance(person: Person): ResolvedPersonNpcAppearance {
  const character = personCharacter(person);
  const sprite = PERSON_SPRITES.includes(person.avatar?.sprite as PersonSpriteKind)
    ? (person.avatar?.sprite as PersonSpriteKind)
    : defaultSpriteForRole(person.role);
  const outfit = PERSON_OUTFITS.includes(person.avatar?.outfit as PersonOutfitKind)
    ? (person.avatar?.outfit as PersonOutfitKind)
    : sprite === 'director'
      ? 'studio-jacket'
      : sprite === 'security'
        ? 'sentinel-plate'
        : sprite === 'architect'
          ? 'hearth-robe'
          : 'tinker-apron';
  const hat = PERSON_HATS.includes(person.avatar?.hat as PersonHatKind)
    ? (person.avatar?.hat as PersonHatKind)
    : sprite === 'security'
      ? 'helm'
      : sprite === 'director'
        ? 'beret'
        : 'none';
  const accessory = PERSON_ACCESSORIES.includes(person.avatar?.accessory as PersonAccessoryKind)
    ? (person.avatar?.accessory as PersonAccessoryKind)
    : sprite === 'architect'
      ? 'crystal'
      : sprite === 'reviewer'
        ? 'lantern'
        : sprite === 'director'
          ? 'mic'
          : 'wrench';
  return {
    character,
    accent: person.avatar?.accent || '#56a6a0',
    sprite,
    outfit,
    hat,
    accessory,
  };
}

const PORTRAIT_BASE = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : './';

/** Resolves a BASE_URL-safe HD-2D portrait asset (works in Vite dev and embedded Veasel builds). */
export function personPortraitUrl(person: Person): string {
  const prefix = PORTRAIT_BASE.endsWith('/') ? PORTRAIT_BASE : `${PORTRAIT_BASE}/`;
  const appearance = personNpcAppearance(person);
  const role = `${person.id} ${person.role} ${person.name}`.toLowerCase();
  let file = 'portrait-implementer.webp';
  if (
    role.includes('curator') ||
    role.includes('community') ||
    role.includes('social') ||
    role.includes('audio') ||
    role.includes('chronicler')
  ) {
    file = 'portrait-curator.webp';
  } else if (
    appearance.sprite === 'director' ||
    role.includes('director') ||
    role.includes('creative') ||
    role.includes('motion') ||
    role.includes('video') ||
    role.includes('visual')
  ) {
    file = 'portrait-director.webp';
  } else if (appearance.sprite === 'architect' || role.includes('architect') || role.includes('plan')) {
    file = 'portrait-architect.webp';
  } else if (appearance.sprite === 'reviewer' || role.includes('review') || role.includes('qa')) {
    file = 'portrait-reviewer.webp';
  } else if (
    appearance.sprite === 'security' ||
    role.includes('sec') ||
    role.includes('sentinel') ||
    role.includes('guard')
  ) {
    file = 'portrait-security.webp';
  }
  return `${prefix}world-art/${file}`;
}

/** Resolves the paired workshop critter sprite for a Person roster card or profile. */
export function personCritterUrl(person: Person): string {
  const prefix = PORTRAIT_BASE.endsWith('/') ? PORTRAIT_BASE : `${PORTRAIT_BASE}/`;
  const appearance = personNpcAppearance(person);
  const role = `${person.id} ${person.role} ${person.name}`.toLowerCase();
  let file = 'critter-cat.webp';
  if (
    appearance.sprite === 'architect' ||
    appearance.sprite === 'director' ||
    role.includes('architect') ||
    role.includes('director') ||
    role.includes('plan')
  ) {
    file = 'critter-owl.webp';
  } else if (
    appearance.sprite === 'reviewer' ||
    role.includes('review') ||
    role.includes('qa') ||
    role.includes('curator') ||
    role.includes('community') ||
    role.includes('social')
  ) {
    file = 'critter-hedgehog.webp';
  }
  return `${prefix}world-art/${file}`;
}
