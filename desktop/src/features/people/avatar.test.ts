import { describe, expect, it } from 'vitest';
import type { Person } from '../../lib/api';
import { personCharacter, personCharacterSprite, personCritterUrl, personPortraitUrl } from './avatar';

const lina: Person = {
  spec: 'agent-toolkit/person@1',
  id: 'lina',
  name: 'Lina',
  role: 'reviewer',
  goal: 'Review changes',
  archived: false,
};

describe('Person character identity', () => {
  it('uses a configured appearance and keeps the default deterministic', () => {
    expect(personCharacter({ ...lina, avatar: { character: 'keeper' } })).toBe('keeper');
    expect(personCharacter(lina)).toBe(personCharacter(lina));
    expect(personCharacterSprite(lina)).toBe(`char-${personCharacter(lina)}`);
  });

  it('maps extended director and curator roles to distinct portraits and critters', () => {
    const director: Person = { ...lina, id: 'dir', name: 'Director', role: 'creative-director' };
    const curator: Person = { ...lina, id: 'cur', name: 'Community Manager', role: 'community-manager' };
    const builder: Person = { ...lina, id: 'imp', name: 'Builder', role: 'implementer' };

    expect(personPortraitUrl(director)).toContain('portrait-director.webp');
    expect(personPortraitUrl(curator)).toContain('portrait-curator.webp');
    expect(personPortraitUrl(lina)).toContain('portrait-reviewer.webp');
    expect(personPortraitUrl(builder)).toContain('portrait-implementer.webp');

    expect(personCritterUrl(director)).toContain('critter-owl.webp');
    expect(personCritterUrl(lina)).toContain('critter-hedgehog.webp');
    expect(personCritterUrl(builder)).toContain('critter-cat.webp');
  });
});
