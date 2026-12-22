import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { resolveVeaselBackendUrl } from './veasel-focus';
import type {
  AuthRotationResponse,
  EnterpriseSecretRecord,
  OrgInviteAcceptResponse,
  OrgSecretResponse,
  OrgSecretsListResponse,
} from '../lib/api/contracts';

export type OrgRole = 'owner' | 'admin' | 'member' | 'viewer' | 'guest';
export type OrgSsoMode = 'token' | 'proxy_header' | 'oidc';
export type FleetHandoffMode = 'leader' | 'direct';
export type FleetVisibility = 'private' | 'team' | 'org';
export type ProjectVisibility = 'private' | 'team' | 'org' | 'public';
export type RunnerNodeStatus = 'online' | 'busy' | 'draining' | 'offline';

export interface AuthSessionState {
  ok?: boolean;
  authenticated: boolean;
  self_hosted?: boolean;
  actor_id?: string;
  user_id?: string;
  org_id?: string;
  org_slug?: string;
  org_name?: string;
  org_role?: OrgRole;
  role?: OrgRole;
  is_instance_admin?: boolean;
  auth_kind?: string;
  auth_method?: string;
}

export interface OrganizationRecord {
  id: string;
  slug: string;
  name: string;
  sso_mode: OrgSsoMode;
  oidc_issuer?: string;
  oidc_client_id?: string;
  allow_member_fleet_create?: boolean;
  created_by?: string;
  created_at?: string;
  updated_at?: string;
}

export interface OrgMemberRecord {
  org_id: string;
  user_id: string;
  email: string;
  display_name: string;
  role: OrgRole;
  status: 'active' | 'disabled';
  token_prefix?: string;
  created_at?: string;
  updated_at?: string;
}

export interface OrgTeamRecord {
  id: string;
  org_id: string;
  slug: string;
  name: string;
  description?: string;
  member_ids?: string[];
  created_at?: string;
}

export interface OrgInviteRecord {
  id: string;
  org_id: string;
  email: string;
  role: OrgRole;
  team_ids?: string[];
  expires_at: number;
  accepted_at?: number;
  revoked_at?: number;
  created_at?: string;
  invite_code?: string;
}

export interface FleetMemberSpec {
  preset_id?: string;
  name: string;
  role: string;
  specialty?: string;
  system_prompt?: string;
  harness?: string;
  provider?: string;
  model?: string;
  skills?: string[];
  mcp_servers?: string[];
  execution_policy?: string;
  max_tokens?: number;
}

export interface SharedFleetRecord {
  id: string;
  org_id: string;
  slug: string;
  name: string;
  description: string;
  leader_preset_id?: string;
  handoff_mode: FleetHandoffMode;
  max_handoff_rounds: number;
  execution_policy: string;
  members: FleetMemberSpec[];
  workflow_template?: string;
  visibility: FleetVisibility;
  shared_team_ids: string[];
  version: number;
  created_by?: string;
  updated_at?: string;
}

export interface PortableFleetBundle {
  schema: 'veasel.fleet.json' | string;
  version: number;
  fleet: {
    slug: string;
    name: string;
    description?: string;
    handoff_mode: FleetHandoffMode;
    max_handoff_rounds?: number;
    execution_policy?: string;
    workflow_template?: string;
    members: FleetMemberSpec[];
  };
}

export interface ProjectSharingPolicy {
  project_id: string;
  org_id: string;
  visibility: ProjectVisibility;
  shared_team_ids: string[];
  shared_user_ids: string[];
  default_fleet_id?: string;
  owner_user_id?: string;
  updated_at?: string;
}

export interface RunnerNodeRecord {
  id: string;
  org_id: string;
  name: string;
  hostname: string;
  os: string;
  arch: string;
  labels: string[];
  capabilities?: string[];
  providers?: string[];
  status: RunnerNodeStatus;
  active_runs: number;
  max_concurrent_runs: number;
  last_heartbeat_at: number;
  created_at?: string;
}

export interface EnterpriseAuditEntry {
  id: number;
  org_id: string;
  actor_id: string;
  actor_role: string;
  action: string;
  target_kind: string;
  target_id: string;
  detail_json?: string;
  created_at: string;
}

export class EnterpriseApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'EnterpriseApiError';
  }
}

async function enterpriseRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const base = (await resolveVeaselBackendUrl()) ?? '';
  const cleanBase = base.replace(/\/$/, '');
  const response = await fetch(`${cleanBase}${path}`, {
    ...init,
    credentials: init?.credentials ?? 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const msg = payload && typeof payload.error === 'string' ? payload.error : `HTTP ${response.status}`;
    throw new EnterpriseApiError(msg, response.status);
  }
  return payload as T;
}

// --- Auth Session ---

export async function getAuthSession(): Promise<AuthSessionState> {
  return enterpriseRequest<AuthSessionState>('/v1/auth/session');
}

export async function createAuthSession(token: string): Promise<AuthSessionState> {
  return enterpriseRequest<AuthSessionState>('/v1/auth/session', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ token }),
  });
}

export async function deleteAuthSession(): Promise<{ ok: boolean }> {
  return enterpriseRequest<{ ok: boolean }>('/v1/auth/session', {
    method: 'DELETE',
  });
}

export interface PkceApproveResponse {
  ok: boolean;
  status?: string;
  user_code?: string;
}

export async function approvePkceChallenge(userCode: string): Promise<PkceApproveResponse> {
  return enterpriseRequest<PkceApproveResponse>('/v1/auth/pkce/approve', {
    method: 'POST',
    body: JSON.stringify({ user_code: userCode.trim() }),
  });
}

export interface MagicCodeRequestResponse {
  ok: boolean;
  email?: string;
  expires_in_sec?: number;
  detail?: string;
}

const PKCE_VERIFIER_STORAGE_KEY = 'veasel.auth.pkce_verifier';

function randomBase64Url(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i] ?? 0);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createPkceChallenge(verifier: string): Promise<string | undefined> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
  const encoded = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i] ?? 0);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function requestMagicCode(email: string): Promise<MagicCodeRequestResponse> {
  const verifier = randomBase64Url(32);
  try {
    window.sessionStorage.setItem(PKCE_VERIFIER_STORAGE_KEY, verifier);
  } catch {
    // ignore storage errors
  }
  const codeChallenge = await createPkceChallenge(verifier);
  return enterpriseRequest<MagicCodeRequestResponse>('/v1/auth/magic-code/request', {
    method: 'POST',
    body: JSON.stringify({
      email: email.trim(),
      ...(codeChallenge ? { code_challenge: codeChallenge, code_challenge_method: 'S256' } : {}),
    }),
  });
}

export async function verifyMagicCode(email: string, code: string): Promise<AuthSessionState> {
  let codeVerifier: string | undefined;
  try {
    codeVerifier = window.sessionStorage.getItem(PKCE_VERIFIER_STORAGE_KEY) ?? undefined;
  } catch {
    codeVerifier = undefined;
  }
  const session = await enterpriseRequest<AuthSessionState>('/v1/auth/magic-code/verify', {
    method: 'POST',
    body: JSON.stringify({
      email: email.trim(),
      code: code.trim(),
      ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
    }),
  });
  try {
    window.sessionStorage.removeItem(PKCE_VERIFIER_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  return session;
}

// --- Orgs, Teams, Members, Invites ---

export async function listOrgs(): Promise<{ orgs: OrganizationRecord[] }> {
  return enterpriseRequest<{ orgs: OrganizationRecord[] }>('/v1/orgs');
}

export async function createOrg(input: {
  name: string;
  slug: string;
  sso_mode?: OrgSsoMode;
  oidc_issuer?: string;
  oidc_client_id?: string;
}): Promise<{ org: OrganizationRecord }> {
  return enterpriseRequest<{ org: OrganizationRecord }>('/v1/orgs', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateOrg(
  orgId: string,
  patch: Partial<
    Pick<OrganizationRecord, 'name' | 'sso_mode' | 'oidc_issuer' | 'oidc_client_id' | 'allow_member_fleet_create'>
  >,
): Promise<{ org: OrganizationRecord }> {
  return enterpriseRequest<{ org: OrganizationRecord }>(`/v1/orgs/${encodeURIComponent(orgId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function listOrgMembers(orgId: string): Promise<{ members: OrgMemberRecord[] }> {
  return enterpriseRequest<{ members: OrgMemberRecord[] }>(`/v1/orgs/${encodeURIComponent(orgId)}/members`);
}

export async function addOrgMember(
  orgId: string,
  input: { email: string; display_name?: string; role: OrgRole },
): Promise<{ member: OrgMemberRecord; token?: string }> {
  return enterpriseRequest<{ member: OrgMemberRecord; token?: string }>(
    `/v1/orgs/${encodeURIComponent(orgId)}/members`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function updateOrgMember(
  orgId: string,
  userId: string,
  patch: { role?: OrgRole; status?: 'active' | 'disabled' },
): Promise<{ member: OrgMemberRecord }> {
  return enterpriseRequest<{ member: OrgMemberRecord }>(
    `/v1/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  );
}

export async function removeOrgMember(orgId: string, userId: string): Promise<{ ok: boolean }> {
  return enterpriseRequest<{ ok: boolean }>(
    `/v1/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
  );
}

export async function listOrgTeams(orgId: string): Promise<{ teams: OrgTeamRecord[] }> {
  return enterpriseRequest<{ teams: OrgTeamRecord[] }>(`/v1/orgs/${encodeURIComponent(orgId)}/teams`);
}

export async function createOrgTeam(
  orgId: string,
  input: { name: string; slug: string; description?: string },
): Promise<{ team: OrgTeamRecord }> {
  return enterpriseRequest<{ team: OrgTeamRecord }>(`/v1/orgs/${encodeURIComponent(orgId)}/teams`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function addTeamMember(
  orgId: string,
  teamId: string,
  input: { user_id: string; role?: 'lead' | 'member' },
): Promise<{ ok: boolean }> {
  return enterpriseRequest<{ ok: boolean }>(
    `/v1/orgs/${encodeURIComponent(orgId)}/teams/${encodeURIComponent(teamId)}/members`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function listOrgInvites(orgId: string): Promise<{ invites: OrgInviteRecord[] }> {
  return enterpriseRequest<{ invites: OrgInviteRecord[] }>(`/v1/orgs/${encodeURIComponent(orgId)}/invites`);
}

export async function createOrgInvite(
  orgId: string,
  input: { email: string; role: OrgRole; team_ids?: string[] },
): Promise<{ invite: OrgInviteRecord; code?: string }> {
  return enterpriseRequest<{ invite: OrgInviteRecord; code?: string }>(
    `/v1/orgs/${encodeURIComponent(orgId)}/invites`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function revokeOrgInvite(orgId: string, inviteId: string): Promise<{ ok: boolean }> {
  return enterpriseRequest<{ ok: boolean }>(
    `/v1/orgs/${encodeURIComponent(orgId)}/invites/${encodeURIComponent(inviteId)}/revoke`,
    { method: 'POST' },
  );
}

export async function acceptOrgInvite(
  code: string,
  input: { user_id?: string; display_name?: string } = {},
): Promise<OrgInviteAcceptResponse> {
  return enterpriseRequest<OrgInviteAcceptResponse>(`/v1/orgs/invites/${encodeURIComponent(code.trim())}/accept`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function listOrgSecrets(orgId: string): Promise<OrgSecretsListResponse> {
  return enterpriseRequest<OrgSecretsListResponse>(`/v1/orgs/${encodeURIComponent(orgId)}/secrets`);
}

export async function putOrgSecret(
  orgId: string,
  input: { name: string; value: string; scope_kind?: string; scope_id?: string },
): Promise<OrgSecretResponse> {
  return enterpriseRequest<OrgSecretResponse>(`/v1/orgs/${encodeURIComponent(orgId)}/secrets`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function deleteOrgSecret(orgId: string, secretId: string): Promise<{ ok: boolean; deleted: string }> {
  return enterpriseRequest<{ ok: boolean; deleted: string }>(
    `/v1/orgs/${encodeURIComponent(orgId)}/secrets/${encodeURIComponent(secretId)}`,
    { method: 'DELETE' },
  );
}

export async function rotateAuthToken(): Promise<AuthRotationResponse> {
  return enterpriseRequest<AuthRotationResponse>('/v1/auth/rotate', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

// --- Shared Fleets / Squads ---

export async function listSharedFleets(orgId?: string): Promise<{ fleets: SharedFleetRecord[] }> {
  const q = orgId ? `?org_id=${encodeURIComponent(orgId)}` : '';
  return enterpriseRequest<{ fleets: SharedFleetRecord[] }>(`/v1/fleets${q}`);
}

export async function createSharedFleet(input: {
  org_id?: string;
  slug: string;
  name: string;
  description?: string;
  handoff_mode?: FleetHandoffMode;
  max_handoff_rounds?: number;
  execution_policy?: string;
  members?: FleetMemberSpec[];
  workflow_template?: string;
  visibility?: FleetVisibility;
  shared_team_ids?: string[];
}): Promise<{ fleet: SharedFleetRecord }> {
  return enterpriseRequest<{ fleet: SharedFleetRecord }>('/v1/fleets', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function shareFleet(
  fleetId: string,
  input: { visibility: FleetVisibility; shared_team_ids?: string[] },
): Promise<{ fleet: SharedFleetRecord }> {
  return enterpriseRequest<{ fleet: SharedFleetRecord }>(`/v1/fleets/${encodeURIComponent(fleetId)}/share`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function launchSharedFleet(
  fleetId: string,
  input: { project_id?: string; prompt: string; node_id?: string; node_labels?: string[] },
): Promise<{ ok: boolean; session_id?: string; lease_id?: string; mode?: string }> {
  return enterpriseRequest<{ ok: boolean; session_id?: string; lease_id?: string; mode?: string }>(
    `/v1/fleets/${encodeURIComponent(fleetId)}/launch`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function deleteSharedFleet(fleetId: string): Promise<{ ok: boolean }> {
  return enterpriseRequest<{ ok: boolean }>(`/v1/fleets/${encodeURIComponent(fleetId)}`, {
    method: 'DELETE',
  });
}

export async function exportSharedFleet(fleetId: string): Promise<PortableFleetBundle> {
  return enterpriseRequest<PortableFleetBundle>(`/v1/fleets/${encodeURIComponent(fleetId)}/export`);
}

export async function importSharedFleet(
  bundle: PortableFleetBundle,
  orgId?: string,
): Promise<{ fleet: SharedFleetRecord }> {
  return enterpriseRequest<{ fleet: SharedFleetRecord }>('/v1/fleets/import', {
    method: 'POST',
    body: JSON.stringify({ ...bundle, ...(orgId ? { org_id: orgId } : {}) }),
  });
}

// --- Project Sharing ---

export async function getProjectSharing(projectId: string): Promise<{ sharing: ProjectSharingPolicy }> {
  return enterpriseRequest<{ sharing: ProjectSharingPolicy }>(`/v1/projects/${encodeURIComponent(projectId)}/sharing`);
}

export async function updateProjectSharing(
  projectId: string,
  input: Partial<Omit<ProjectSharingPolicy, 'project_id' | 'updated_at'>>,
): Promise<{ sharing: ProjectSharingPolicy }> {
  return enterpriseRequest<{ sharing: ProjectSharingPolicy }>(`/v1/projects/${encodeURIComponent(projectId)}/sharing`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

// --- Remote Runner Nodes ---

export async function listRunnerNodes(orgId?: string): Promise<{ nodes: RunnerNodeRecord[] }> {
  const q = orgId ? `?org_id=${encodeURIComponent(orgId)}` : '';
  return enterpriseRequest<{ nodes: RunnerNodeRecord[] }>(`/v1/nodes${q}`);
}

export async function registerRunnerNode(input: {
  org_id?: string;
  name: string;
  labels?: string[];
  max_concurrent_runs?: number;
}): Promise<{ node: RunnerNodeRecord; token: string }> {
  return enterpriseRequest<{ node: RunnerNodeRecord; token: string }>('/v1/nodes', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function drainRunnerNode(nodeId: string): Promise<{ node: RunnerNodeRecord }> {
  return enterpriseRequest<{ node: RunnerNodeRecord }>(`/v1/nodes/${encodeURIComponent(nodeId)}/drain`, {
    method: 'POST',
  });
}

export async function removeRunnerNode(nodeId: string): Promise<{ ok: boolean }> {
  return enterpriseRequest<{ ok: boolean }>(`/v1/nodes/${encodeURIComponent(nodeId)}`, {
    method: 'DELETE',
  });
}

// --- Audit Log ---

export async function listEnterpriseAudit(orgId?: string, limit = 50): Promise<{ events: EnterpriseAuditEntry[] }> {
  const params = new URLSearchParams();
  if (orgId) params.set('org_id', orgId);
  params.set('limit', String(limit));
  return enterpriseRequest<{ events: EnterpriseAuditEntry[] }>(`/v1/audit?${params.toString()}`);
}

// --- React Query Hooks ---

export function useAuthSession(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['enterprise', 'auth-session'],
    queryFn: getAuthSession,
    enabled: options?.enabled ?? true,
    retry: false,
    staleTime: 30_000,
  });
}

export function useOrganizations(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['enterprise', 'orgs'],
    queryFn: () => listOrgs().catch(() => ({ orgs: [] as OrganizationRecord[] })),
    enabled: options?.enabled ?? true,
    retry: false,
    staleTime: 15_000,
  });
}

export function useOrgMembers(orgId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['enterprise', 'orgs', orgId, 'members'],
    queryFn: () => listOrgMembers(orgId).catch(() => ({ members: [] as OrgMemberRecord[] })),
    enabled: Boolean(orgId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useOrgTeams(orgId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['enterprise', 'orgs', orgId, 'teams'],
    queryFn: () => listOrgTeams(orgId).catch(() => ({ teams: [] as OrgTeamRecord[] })),
    enabled: Boolean(orgId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useOrgInvites(orgId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['enterprise', 'orgs', orgId, 'invites'],
    queryFn: () => listOrgInvites(orgId).catch(() => ({ invites: [] as OrgInviteRecord[] })),
    enabled: Boolean(orgId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useSharedFleets(orgId?: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['enterprise', 'fleets', orgId ?? ''],
    queryFn: () => listSharedFleets(orgId).catch(() => ({ fleets: [] as SharedFleetRecord[] })),
    enabled: options?.enabled ?? true,
    retry: false,
    staleTime: 10_000,
  });
}

export function useRunnerNodes(orgId?: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['enterprise', 'nodes', orgId ?? ''],
    queryFn: () => listRunnerNodes(orgId).catch(() => ({ nodes: [] as RunnerNodeRecord[] })),
    enabled: options?.enabled ?? true,
    retry: false,
    staleTime: 10_000,
  });
}

export function useProjectSharing(projectId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['enterprise', 'project-sharing', projectId],
    queryFn: () => getProjectSharing(projectId),
    enabled: Boolean(projectId) && (options?.enabled ?? true),
    retry: false,
  });
}

export function useUpdateProjectSharing(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<Omit<ProjectSharingPolicy, 'project_id' | 'updated_at'>>) =>
      updateProjectSharing(projectId, input),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['enterprise', 'project-sharing', projectId] });
    },
  });
}

export function useEnterpriseAudit(orgId?: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['enterprise', 'audit', orgId ?? ''],
    queryFn: () => listEnterpriseAudit(orgId).catch(() => ({ events: [] as EnterpriseAuditEntry[] })),
    enabled: options?.enabled ?? true,
    retry: false,
  });
}

export function useOrgSecrets(orgId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['enterprise', 'orgs', orgId, 'secrets'],
    queryFn: () => listOrgSecrets(orgId).catch(() => ({ ok: true, secrets: [] as EnterpriseSecretRecord[] })),
    enabled: Boolean(orgId) && (options?.enabled ?? true),
    retry: false,
  });
}
