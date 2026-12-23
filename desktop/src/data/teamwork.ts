import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { RunnerNodeRecord } from './enterprise';
import type { FocusPermissionMode } from '../types/focus';
import { resolveVeaselBackendUrl } from './veasel-focus';

export const OPEN_TEAMWORK_EVENT = 'veasel:open-teamwork';

export interface OpenTeamworkDetail {
  initialPrompt?: string;
  skipInterview?: boolean;
}

let pendingOpenTeamwork: OpenTeamworkDetail | null | undefined;

export function requestOpenTeamwork(detail?: OpenTeamworkDetail): void {
  pendingOpenTeamwork = detail ?? {};
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<OpenTeamworkDetail | undefined>(OPEN_TEAMWORK_EVENT, { detail }));
  }
}

export function consumePendingOpenTeamwork(): OpenTeamworkDetail | null {
  if (pendingOpenTeamwork === undefined || pendingOpenTeamwork === null) {
    pendingOpenTeamwork = null;
    return null;
  }
  const value = pendingOpenTeamwork;
  pendingOpenTeamwork = null;
  return value;
}

export type TeamworkStatus =
  'interviewing' | 'planning' | 'running' | 'verifying' | 'completed' | 'failed' | 'cancelled';

export type TeamworkMemberRole = 'coordinator' | 'explorer' | 'implementer' | 'reviewer';

export type TeamworkMemberStatus =
  'queued' | 'working' | 'waiting' | 'completed' | 'failed' | 'cancelled' | 'uncertain';

export type TeamworkTaskStatus = 'queued' | 'running' | 'verifying' | 'completed' | 'failed' | 'cancelled' | 'skipped';

export type TeamworkBoardKind =
  'brief' | 'status' | 'checkpoint' | 'done' | 'review' | 'stall' | 'system' | 'interview' | 'answer';

export interface TeamworkInterviewOption {
  label: string;
  description?: string;
}

export interface TeamworkInterviewQuestion {
  id: string;
  header: string;
  question: string;
  options?: TeamworkInterviewOption[];
  allow_other?: boolean;
}

export interface TeamworkInterviewAnswer {
  question_id: string;
  answer: string;
}

export interface TeamworkInterviewState {
  generating: boolean;
  round: number;
  max_rounds: number;
  ready_to_launch: boolean;
  questions: TeamworkInterviewQuestion[];
  answers: TeamworkInterviewAnswer[];
  error?: string;
}

export interface TeamworkMember {
  id: string;
  team_id: string;
  name: string;
  role: TeamworkMemberRole | string;
  agent_id: string;
  subagent_run_id?: string;
  task_id?: string;
  status: TeamworkMemberStatus | string;
  activity?: string;
  owned_paths: string[];
  provider?: string;
  model?: string;
  person_id?: string;
  ephemeral?: boolean;
  result_summary?: string;
  error?: string;
  created_at: string;
  updated_at: string;
}

export interface TeamworkTask {
  id: string;
  team_id: string;
  seq: number;
  title: string;
  description: string;
  role: 'explorer' | 'implementer' | 'reviewer' | string;
  assigned_member?: string;
  subagent_run_id?: string;
  owned_paths: string[];
  depends_on: string[];
  status: TeamworkTaskStatus | string;
  held?: boolean;
  hold_reason?: string;
  held_by_task_id?: string;
  note?: string;
  created_at: string;
  updated_at: string;
  spec_review_status?: string;
  spec_review_summary?: string;
  quality_review_status?: string;
  quality_review_summary?: string;
  verification_stage?: string;
}

export interface TeamworkBoardPost {
  id: number;
  team_id: string;
  seq: number;
  author: string;
  kind: TeamworkBoardKind | string;
  body: string;
  refs?: string[];
  created_at: string;
}

export interface TeamworkRun {
  id: string;
  request_id: string;
  session_id: string;
  goal: string;
  refined_brief: string;
  topology?: string;
  status: TeamworkStatus | string;
  phase_label: string;
  phase_index: number;
  phase_total: number;
  skip_interview: boolean;
  execution_policy: string;
  runner_target?: string;
  target_provider?: string;
  target_model?: string;
  summary?: string;
  error?: string;
  cancel_requested: boolean;
  created_at: string;
  updated_at: string;
  spec_review_status?: string;
  spec_review_summary?: string;
  quality_review_status?: string;
  quality_review_summary?: string;
  verification_stage?: string;
}

export interface RefineryQueueEntry {
  id: string;
  team_id: string;
  member_id: string;
  branch: string;
  worktree_path: string;
  position: number;
  status: 'queued' | 'rebasing' | 'verifying' | 'merged' | 'conflict' | 'failed' | string;
  conflict_detail?: string;
  created_at: string;
  updated_at: string;
}

export interface RefineryQueueResponse {
  team_id: string;
  entries: RefineryQueueEntry[];
}

export interface RefineryProcessResponse {
  processed: boolean;
  entry?: RefineryQueueEntry;
  target_branch: string;
  head_commit?: string;
  verified: boolean;
  error?: string;
}

export interface CIRemediationRun {
  id: string;
  team_id: string;
  session_id: string;
  pr_ref: string;
  attempt: number;
  max_attempts: number;
  status: string;
  diagnostic_excerpt: string;
  created_at: string;
  updated_at: string;
}

export interface CIRemediationListResponse {
  team_id: string;
  runs: CIRemediationRun[];
}

export interface TeamworkVerifyResponse {
  team_id: string;
  verification_stage: string;
  spec_review_status: string;
  spec_review_summary: string;
  quality_review_status: string;
  quality_review_summary: string;
  passed: boolean;
  snapshot: TeamworkRunSnapshot;
}

export interface DiffComment {
  id: string;
  session_id: string;
  team_id?: string;
  worker_id?: string;
  path: string;
  line: number;
  hunk: string;
  comment: string;
  status: string;
  created_at: string;
}

export interface DiffCommentInput {
  path: string;
  line: number;
  hunk: string;
  comment: string;
  worker_id?: string;
  team_id?: string;
}

export interface DiffCommentCreateResponse extends DiffComment {
  target_session_id: string;
  dispatched: boolean;
  operation_id?: string;
  routed_to: 'teamwork_worker' | 'focus_session' | string;
}

export interface TeamworkRunSnapshot {
  run: TeamworkRun;
  interview: TeamworkInterviewState;
  members: TeamworkMember[];
  tasks: TeamworkTask[];
  board: TeamworkBoardPost[];
  merge_queue?: RefineryQueueEntry[];
  ci_remediations?: CIRemediationRun[];
}

export interface TeamworkSessionListResponse {
  session_id: string;
  active: TeamworkRunSnapshot | null;
  runs: TeamworkRun[];
}

export interface TeamworkCreateInput {
  request_id?: string;
  prompt: string;
  skip_interview?: boolean;
  execution_policy?: '' | 'ask' | 'auto-edit' | 'sandbox-auto';
  runner_target?: string;
  target?: {
    provider?: string;
    model?: string;
  };
}

export interface TeamworkInterviewInput {
  action: 'answer' | 'launch' | 'skip';
  answers?: TeamworkInterviewAnswer[];
  additional_notes?: string;
}

export interface WorkspaceEditSummary {
  id: string;
  path: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceEditProposal {
  id: string;
  session_id: string;
  path: string;
  diff: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceEditActionResponse {
  id: string;
  status: string;
}

export interface TeamworkIntegrateConflict {
  path: string;
  reason: string;
  member?: string;
}

export interface TeamworkIntegrateResult {
  member_name?: string;
  run_id: string;
  status: string;
  proposals: WorkspaceEditProposal[];
  conflicts: TeamworkIntegrateConflict[];
}

export interface TeamworkIntegrateResponse {
  team_id: string;
  results: TeamworkIntegrateResult[];
  total_proposals: number;
  total_conflicts: number;
}

export const TEAMWORK_SSE_EVENT_TYPES = [
  'teamwork.started',
  'teamwork.interview_ready',
  'teamwork.phase_changed',
  'teamwork.member_updated',
  'teamwork.task_updated',
  'teamwork.board_posted',
  'teamwork.verification_updated',
  'teamwork.refinery_updated',
  'teamwork.ci_remediation_updated',
  'teamwork.completed',
  'teamwork.failed',
  'teamwork.cancelled',
  'teamwork.ready_to_merge',
  'teamwork.recovered',
] as const;

export type TeamworkSseEventType = (typeof TEAMWORK_SSE_EVENT_TYPES)[number];

export type TeamworkParsedCommand =
  | { kind: 'status' }
  | { kind: 'cancel' }
  | { kind: 'launch'; prompt: string; skipInterview: boolean; runnerTarget?: string };

const SKIP_FLAGS = new Set(['--skip-interview', '--fast', '--no-interview']);
const RUNNER_FLAGS = new Set(['--runner', '--node']);
const PREFERRED_RUNNER_STORAGE_KEY = 'veasel.focus.preferredRunnerTarget';

export function loadPreferredRunnerTarget(): string {
  try {
    const raw = window.localStorage.getItem(PREFERRED_RUNNER_STORAGE_KEY)?.trim();
    return raw || 'local';
  } catch {
    return 'local';
  }
}

export function savePreferredRunnerTarget(target: string): void {
  try {
    const clean = target.trim() || 'local';
    window.localStorage.setItem(PREFERRED_RUNNER_STORAGE_KEY, clean);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

/**
 * Shared slash-command parser matching SPEC.md Section 2.5:
 *   /teamwork [--skip-interview | --fast | --no-interview] [--runner <name|auto|local>] [prompt]
 *   /teamwork status
 *   /teamwork cancel | /teamwork stop
 */
export function parseTeamworkCommand(input: string): TeamworkParsedCommand | null {
  const trimmed = input.trim();
  if (!/^\/teamwork(?:\s|$)/i.test(trimmed)) return null;

  const rest = trimmed.slice('/teamwork'.length).trim();
  const restLower = rest.toLowerCase();
  if (restLower === 'status') return { kind: 'status' };
  if (restLower === 'cancel' || restLower === 'stop') return { kind: 'cancel' };

  let skipInterview = false;
  let runnerTarget: string | undefined;
  let remaining = rest;
  while (remaining.length > 0) {
    const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(remaining);
    if (!match) break;
    const token = match[1];
    if (!token) break;
    const lower = token.toLowerCase();
    if (SKIP_FLAGS.has(lower)) {
      skipInterview = true;
      remaining = (match[2] ?? '').trim();
      continue;
    }
    if (RUNNER_FLAGS.has(lower)) {
      const next = (match[2] ?? '').trim();
      const valMatch = /^(\S+)(?:\s+([\s\S]*))?$/.exec(next);
      if (!valMatch?.[1]) break;
      runnerTarget = valMatch[1];
      remaining = (valMatch[2] ?? '').trim();
      continue;
    }
    if (lower.startsWith('--runner=') || lower.startsWith('--node=')) {
      const val = token.slice(token.indexOf('=') + 1).trim();
      if (val) runnerTarget = val;
      remaining = (match[2] ?? '').trim();
      continue;
    }
    break;
  }

  return {
    kind: 'launch',
    prompt: remaining,
    skipInterview,
    ...(runnerTarget ? { runnerTarget } : {}),
  };
}

export function isTeamworkTerminal(status: string | undefined | null): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

export function isTeamworkActive(status: string | undefined | null): boolean {
  return status === 'interviewing' || status === 'planning' || status === 'running' || status === 'verifying';
}

export function mapPermissionModeToExecutionPolicy(
  mode: FocusPermissionMode | string | undefined,
  options?: { allowAutonomous?: boolean },
): 'ask' | 'auto-edit' | 'sandbox-auto' {
  if (mode === 'bypass') {
    return options?.allowAutonomous ? 'sandbox-auto' : 'auto-edit';
  }
  return mode === 'accept-edits' ? 'auto-edit' : 'ask';
}

export interface TeamworkFetchLike {
  (
    input: string,
    init?: RequestInit,
  ): Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
  }>;
}

export interface TeamworkRequestOptions {
  baseUrl?: string | null;
  fetch?: TeamworkFetchLike;
}

async function resolveBaseUrl(explicit?: string | null): Promise<string> {
  const url = explicit ?? (await resolveVeaselBackendUrl());
  if (!url) throw new Error('Veasel backend URL is unavailable.');
  return url.replace(/\/$/, '');
}

export class TeamworkApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'TeamworkApiError';
    this.status = status;
  }
}

async function requestJson<T>(path: string, init?: RequestInit, options?: TeamworkRequestOptions): Promise<T> {
  const base = await resolveBaseUrl(options?.baseUrl);
  const doFetch: TeamworkFetchLike = options?.fetch ?? ((input, reqInit) => fetch(input, reqInit));
  const method = (init?.method ?? 'GET').toUpperCase();
  const body = init?.body !== undefined ? init.body : method === 'POST' ? '{}' : undefined;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...((init?.headers as Record<string, string> | undefined) ?? {}),
  };
  const response = await doFetch(`${base}${path}`, {
    ...init,
    ...(body !== undefined ? { body } : {}),
    credentials: init?.credentials ?? 'same-origin',
    headers,
  });
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const message = payload && typeof payload.error === 'string' ? payload.error : `HTTP ${response.status}`;
    throw new TeamworkApiError(message, response.status);
  }
  return payload as T;
}

export async function listTeamworkRunnerNodes(
  options?: TeamworkRequestOptions,
): Promise<{ nodes: RunnerNodeRecord[] }> {
  return requestJson<{ nodes: RunnerNodeRecord[] }>('/v1/nodes', undefined, options);
}

export async function listTeamworkRuns(
  sessionId: string,
  options?: TeamworkRequestOptions,
): Promise<TeamworkSessionListResponse> {
  return requestJson<TeamworkSessionListResponse>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork`,
    undefined,
    options,
  );
}

export async function getTeamworkRun(
  sessionId: string,
  teamId: string,
  options?: TeamworkRequestOptions,
): Promise<TeamworkRunSnapshot> {
  return requestJson<TeamworkRunSnapshot>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}`,
    undefined,
    options,
  );
}

export async function createTeamworkRun(
  sessionId: string,
  input: TeamworkCreateInput,
  options?: TeamworkRequestOptions,
): Promise<TeamworkRunSnapshot> {
  return requestJson<TeamworkRunSnapshot>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    options,
  );
}

export async function submitTeamworkInterview(
  sessionId: string,
  teamId: string,
  input: TeamworkInterviewInput,
  options?: TeamworkRequestOptions,
): Promise<TeamworkRunSnapshot> {
  return requestJson<TeamworkRunSnapshot>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/interview`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    options,
  );
}

export async function cancelTeamworkRun(
  sessionId: string,
  teamId: string,
  options?: TeamworkRequestOptions,
): Promise<TeamworkRunSnapshot> {
  return requestJson<TeamworkRunSnapshot>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/cancel`,
    { method: 'POST' },
    options,
  );
}

export async function holdTeamworkTask(
  sessionId: string,
  teamId: string,
  taskId: string,
  reason?: string,
  options?: TeamworkRequestOptions,
): Promise<TeamworkRunSnapshot> {
  const trimmedReason = reason?.trim();
  return requestJson<TeamworkRunSnapshot>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/tasks/${encodeURIComponent(taskId)}/hold`,
    {
      method: 'POST',
      body: JSON.stringify(trimmedReason ? { reason: trimmedReason } : {}),
    },
    options,
  );
}

export async function releaseTeamworkTask(
  sessionId: string,
  teamId: string,
  taskId: string,
  options?: TeamworkRequestOptions,
): Promise<TeamworkRunSnapshot> {
  return requestJson<TeamworkRunSnapshot>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/tasks/${encodeURIComponent(taskId)}/release`,
    { method: 'POST' },
    options,
  );
}

export async function integrateTeamworkRun(
  sessionId: string,
  teamId: string,
  options?: TeamworkRequestOptions,
): Promise<TeamworkIntegrateResponse> {
  return requestJson<TeamworkIntegrateResponse>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/integrate`,
    { method: 'POST' },
    options,
  );
}

export async function verifyTeamworkRun(
  sessionId: string,
  teamId: string,
  input: { stage?: string; task_id?: string } = {},
  options?: TeamworkRequestOptions,
): Promise<TeamworkVerifyResponse> {
  return requestJson<TeamworkVerifyResponse>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/verify`,
    { method: 'POST', body: JSON.stringify(input) },
    options,
  );
}

export async function listRefineryQueue(
  sessionId: string,
  teamId: string,
  options?: TeamworkRequestOptions,
): Promise<RefineryQueueResponse> {
  return requestJson<RefineryQueueResponse>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/refinery/queue`,
    undefined,
    options,
  );
}

export async function processRefineryQueue(
  sessionId: string,
  teamId: string,
  input: { target_repo?: string; target_branch?: string; verify_command?: string } = {},
  options?: TeamworkRequestOptions,
): Promise<RefineryProcessResponse> {
  return requestJson<RefineryProcessResponse>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/refinery/process`,
    { method: 'POST', body: JSON.stringify(input) },
    options,
  );
}

export async function listCIRemediationRuns(
  sessionId: string,
  teamId: string,
  options?: TeamworkRequestOptions,
): Promise<CIRemediationListResponse> {
  return requestJson<CIRemediationListResponse>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/remediate-ci`,
    undefined,
    options,
  );
}

export async function listDiffComments(sessionId: string, options?: TeamworkRequestOptions): Promise<DiffComment[]> {
  const payload = await requestJson<unknown>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/diff-comments`,
    undefined,
    options,
  );
  return Array.isArray(payload) ? (payload as DiffComment[]) : [];
}

export async function createDiffComment(
  sessionId: string,
  input: DiffCommentInput,
  options?: TeamworkRequestOptions,
): Promise<DiffCommentCreateResponse> {
  return requestJson<DiffCommentCreateResponse>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/diff-comments`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    options,
  );
}

export async function listWorkspaceEdits(
  sessionId: string,
  options?: TeamworkRequestOptions,
): Promise<WorkspaceEditSummary[]> {
  const payload = await requestJson<unknown>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/edits`,
    undefined,
    options,
  );
  if (Array.isArray(payload)) return payload as WorkspaceEditSummary[];
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.edits)) return record.edits as WorkspaceEditSummary[];
    if (Array.isArray(record.items)) return record.items as WorkspaceEditSummary[];
  }
  return [];
}

export async function getWorkspaceEdit(
  sessionId: string,
  editId: string,
  options?: TeamworkRequestOptions,
): Promise<WorkspaceEditProposal> {
  return requestJson<WorkspaceEditProposal>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/edits/${encodeURIComponent(editId)}`,
    undefined,
    options,
  );
}

export async function approveWorkspaceEdit(
  sessionId: string,
  editId: string,
  options?: TeamworkRequestOptions,
): Promise<WorkspaceEditActionResponse> {
  return requestJson<WorkspaceEditActionResponse>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/edits/${encodeURIComponent(editId)}/approve`,
    { method: 'POST' },
    options,
  );
}

export async function rejectWorkspaceEdit(
  sessionId: string,
  editId: string,
  options?: TeamworkRequestOptions,
): Promise<WorkspaceEditActionResponse> {
  return requestJson<WorkspaceEditActionResponse>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/edits/${encodeURIComponent(editId)}/reject`,
    { method: 'POST' },
    options,
  );
}

export function subscribeTeamworkEvents(
  baseUrl: string,
  sessionId: string,
  onEvent: (type: TeamworkSseEventType, payload: unknown) => void,
  EventSourceImpl?: typeof EventSource,
): () => void {
  const Ctor = EventSourceImpl ?? (globalThis as { EventSource?: typeof EventSource }).EventSource;
  if (!Ctor) return () => undefined;

  const url = `${baseUrl.replace(/\/$/, '')}/v1/events`;
  const source = new Ctor(url);
  const listeners = TEAMWORK_SSE_EVENT_TYPES.map((type) => {
    const listener = (message: Event) => {
      const raw = (message as MessageEvent).data;
      let parsed: unknown = null;
      if (typeof raw === 'string' && raw.length > 0) {
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = null;
        }
      }
      if (!parsed || typeof parsed !== 'object') return;
      const record = parsed as Record<string, unknown>;
      if (typeof record.session_id !== 'string' || record.session_id.length === 0 || record.session_id !== sessionId) {
        return;
      }
      onEvent(type, parsed);
    };
    source.addEventListener(type, listener);
    return { type, listener };
  });

  return () => {
    for (const { type, listener } of listeners) {
      source.removeEventListener(type, listener);
    }
    source.close();
  };
}

export function useResolvedVeaselBackendUrl(): string | null {
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void resolveVeaselBackendUrl().then((url) => {
      if (!cancelled) setBaseUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return baseUrl;
}

export function useTeamworkSession(sessionId: string | null) {
  const queryClient = useQueryClient();
  const baseUrl = useResolvedVeaselBackendUrl();

  useEffect(() => {
    if (!baseUrl || !sessionId) return;
    return subscribeTeamworkEvents(baseUrl, sessionId, () => {
      void queryClient.invalidateQueries({ queryKey: ['teamwork', sessionId] });
    });
  }, [baseUrl, sessionId, queryClient]);

  const query = useQuery<TeamworkRunSnapshot | null>({
    queryKey: ['teamwork', sessionId],
    queryFn: async () => {
      if (!sessionId || !baseUrl) return null;
      const listed = await listTeamworkRuns(sessionId, { baseUrl });
      if (listed.active) return listed.active;
      const latest = listed.runs[0];
      if (!latest) return null;
      return getTeamworkRun(sessionId, latest.id, { baseUrl });
    },
    enabled: Boolean(sessionId && baseUrl),
    staleTime: 0,
    retry: false,
    refetchInterval: (state) => {
      const status = state.state.data?.run.status;
      return isTeamworkActive(status) ? 2_500 : false;
    },
  });

  return {
    baseUrl,
    snapshot: query.data ?? null,
    isLoading: query.isPending,
    error: query.error instanceof Error ? query.error : null,
    refetch: query.refetch,
  };
}
