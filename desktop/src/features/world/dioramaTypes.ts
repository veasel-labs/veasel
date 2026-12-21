import type { FocusThread } from '../../types/focus';
import type { Person } from '../../lib/api/contracts';
import type { ResolvedPersonNpcAppearance } from '../people/avatar';
import type {
  BackendHealthSummary,
  DirectProviderModelStatus,
  GoalSummary,
  PendingApprovalItem,
  TeamworkEntry,
  WorktreeEntry,
} from '../mission-control/missionControlApi';
import type { FleetAttentionSummary } from '../focus/attentionState';
import type { CliProviderStatus } from '../../data/workspace-capabilities';
import type {
  CreativeWorkstation,
  DioramaSceneId,
  ForgeStation,
  HeroArchetype,
  HeroArchetypeId,
  OpenWorldDistrict,
  VillageHotspot,
} from './dioramaConfig';

export type CozyAmbienceMode = 'twilight' | 'golden-hour' | 'midnight';

export type WorldLabelMode = 'smart' | 'minimal' | 'all';

/**
 * Formats a concise harness / provider / model label without duplicating identical tokens
 * (e.g. "claude-code · claude-code" -> "claude-code", "agy" + "gemini-4-neon" -> "agy · gemini-4-neon").
 */
export function formatNpcHarnessLabel(opts: {
  readonly harness?: string | null;
  readonly provider?: string | null;
  readonly model?: string | null;
}): string {
  const harness = (opts.harness ?? '').trim();
  const providerRaw = (opts.provider ?? '').trim();
  const modelRaw = (opts.model ?? '').trim();

  const provider = providerRaw.toLowerCase() === 'default' ? '' : providerRaw;
  const model = modelRaw.toLowerCase() === 'default' ? '' : modelRaw;

  const base = provider || harness;
  if (model) {
    if (!base) return model;
    if (base.toLowerCase() === model.toLowerCase()) return base;
    return `${base} · ${model}`;
  }

  if (harness && provider) {
    if (harness.toLowerCase() === provider.toLowerCase()) return provider;
    return `${harness} · ${provider}`;
  }

  return provider || harness || 'default';
}

export interface LiveAgentSeat {
  readonly id: string;
  readonly thread: FocusThread;
  readonly title: string;
  readonly projectName: string;
  readonly status: string;
  readonly attention: FleetAttentionSummary;
  readonly operationCount: number;
  readonly activeOperationStatus?: string;
  readonly archetype: HeroArchetype;
  readonly approvals: readonly PendingApprovalItem[];
  readonly teamwork?: TeamworkEntry;
  readonly worktree?: WorktreeEntry;
  readonly persistent?: boolean;
  readonly personId?: string;
  readonly person?: Person;
  readonly appearance?: ResolvedPersonNpcAppearance;
  readonly forgeStationId?: ForgeStation['id'];
}

export interface WorldDioramaSnapshot {
  readonly health: BackendHealthSummary | null;
  readonly goals: readonly GoalSummary[];
  readonly approvals: readonly PendingApprovalItem[];
  readonly teamwork: readonly TeamworkEntry[];
  readonly worktrees: readonly WorktreeEntry[];
  readonly cliProviders: readonly CliProviderStatus[];
  readonly directProviders: readonly DirectProviderModelStatus[];
}

export interface CreativePresenceSeat {
  readonly id: string;
  readonly kind: 'person-session' | 'teamwork-member';
  readonly name: string;
  readonly role: string;
  readonly runner: string;
  readonly status: string;
  readonly workstationId: CreativeWorkstation['id'];
  readonly portrait: string;
  readonly accent: string;
  readonly projectRef?: string;
  readonly projectId?: string;
  readonly threadId?: string;
  readonly persistent?: boolean;
  readonly personId?: string;
  readonly person?: Person;
  readonly appearance?: ResolvedPersonNpcAppearance;
}

export interface StandbyNpcSeat {
  readonly id: string;
  readonly person: Person;
  readonly name: string;
  readonly role: string;
  readonly harness: string;
  readonly provider: string;
  readonly model: string;
  readonly scenes: readonly DioramaSceneId[];
  readonly appearance: ResolvedPersonNpcAppearance;
  readonly projectId?: string;
}

export type DioramaSelection =
  | { readonly kind: 'agent'; readonly sessionId: string }
  | { readonly kind: 'archetype'; readonly archetypeId: HeroArchetype['id'] }
  | { readonly kind: 'building'; readonly buildingId: VillageHotspot['id'] }
  | { readonly kind: 'open-world-district'; readonly districtId: OpenWorldDistrict['id'] }
  | { readonly kind: 'forge-station'; readonly stationId: ForgeStation['id'] }
  | { readonly kind: 'creative-seat'; readonly seatId: string }
  | { readonly kind: 'creative-workstation'; readonly workstationId: CreativeWorkstation['id'] }
  | { readonly kind: 'standby-npc'; readonly personId: string; readonly scene: DioramaSceneId };

export function appearanceFromArchetype(archetypeId: HeroArchetypeId, accent?: string): ResolvedPersonNpcAppearance {
  switch (archetypeId) {
    case 'architect':
      return {
        character: 'scholar',
        accent: accent || '#6CC4F0',
        sprite: 'architect',
        outfit: 'hearth-robe',
        hat: 'hood',
        accessory: 'crystal',
      };
    case 'reviewer':
      return {
        character: 'scout',
        accent: accent || '#57D19A',
        sprite: 'reviewer',
        outfit: 'studio-jacket',
        hat: 'beret',
        accessory: 'lantern',
      };
    case 'security':
      return {
        character: 'keeper',
        accent: accent || '#E3B06B',
        sprite: 'security',
        outfit: 'sentinel-plate',
        hat: 'helm',
        accessory: 'quill',
      };
    case 'implementer':
    default:
      return {
        character: 'maker',
        accent: accent || '#F2A949',
        sprite: 'implementer',
        outfit: 'tinker-apron',
        hat: 'goggles',
        accessory: 'wrench',
      };
  }
}

export function toneForAgentStatus(status: string, attentionState?: string): 'urgent' | 'working' | 'review' | 'idle' {
  if (
    attentionState === 'needs_you' ||
    status === 'awaiting-approval' ||
    status === 'awaiting-input' ||
    status === 'error' ||
    status === 'failed'
  ) {
    return 'urgent';
  }
  if (attentionState === 'working' || status === 'running') {
    return 'working';
  }
  if (attentionState === 'in_review' || status === 'in-review') {
    return 'review';
  }
  return 'idle';
}

export function statusLabelForAgent(status: string, attentionState?: string): string {
  if (attentionState === 'needs_you') return 'Needs you';
  if (status === 'awaiting-approval') return 'Approval';
  if (status === 'awaiting-input') return 'Input needed';
  if (status === 'error' || status === 'failed') return 'Error';
  if (status === 'running' || attentionState === 'working') return 'Running';
  if (status === 'in-review' || attentionState === 'in_review') return 'In review';
  if (status === 'interrupted') return 'Interrupted';
  return 'Idle';
}

export interface DioramaSceneContext {
  readonly scene: DioramaSceneId;
  readonly focusProject: string | null;
  readonly workspaceLabel: string;
  readonly workspacePath: string;
}
