import type { FocusThread } from '../../types/focus';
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
import type { CreativeWorkstation, DioramaSceneId, ForgeStation, HeroArchetype, VillageHotspot } from './dioramaConfig';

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
}

export type DioramaSelection =
  | { readonly kind: 'agent'; readonly sessionId: string }
  | { readonly kind: 'archetype'; readonly archetypeId: HeroArchetype['id'] }
  | { readonly kind: 'building'; readonly buildingId: VillageHotspot['id'] }
  | { readonly kind: 'forge-station'; readonly stationId: ForgeStation['id'] }
  | { readonly kind: 'creative-seat'; readonly seatId: string }
  | { readonly kind: 'creative-workstation'; readonly workstationId: CreativeWorkstation['id'] };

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
