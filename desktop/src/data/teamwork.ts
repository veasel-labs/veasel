import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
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
  note?: string;
  created_at: string;
  updated_at: string;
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
  status: TeamworkStatus | string;
  phase_label: string;
  phase_index: number;
  phase_total: number;
  skip_interview: boolean;
  execution_policy: string;
  target_provider?: string;
  target_model?: string;
  summary?: string;
  error?: string;
  cancel_requested: boolean;
  created_at: string;
  updated_at: string;
}

export interface TeamworkRunSnapshot {
  run: TeamworkRun;
  interview: TeamworkInterviewState;
  members: TeamworkMember[];
  tasks: TeamworkTask[];
  board: TeamworkBoardPost[];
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
  'teamwork.completed',
  'teamwork.failed',
  'teamwork.cancelled',
] as const;

export type TeamworkSseEventType = (typeof TEAMWORK_SSE_EVENT_TYPES)[number];

export type TeamworkParsedCommand =
  { kind: 'status' } | { kind: 'cancel' } | { kind: 'launch'; prompt: string; skipInterview: boolean };

const SKIP_FLAGS = new Set(['--skip-interview', '--fast', '--no-interview']);

/**
 * Shared slash-command parser matching SPEC.md Section 2.5:
 *   /teamwork [--skip-interview | --fast | --no-interview] [prompt]
 *   /teamwork status
 *   /teamwork cancel | /teamwork stop
 */
export function parseTeamworkCommand(input: string): TeamworkParsedCommand | null {
  const trimmed = input.trim();
  if (trimmed !== '/teamwork' && !/^\/teamwork\s/.test(trimmed)) return null;

  const rest = trimmed.slice('/teamwork'.length).trim();
  if (rest === 'status') return { kind: 'status' };
  if (rest === 'cancel' || rest === 'stop') return { kind: 'cancel' };

  let skipInterview = false;
  let remaining = rest;
  while (remaining.length > 0) {
    const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(remaining);
    if (!match) break;
    const token = match[1];
    if (!token || !SKIP_FLAGS.has(token)) break;
    skipInterview = true;
    remaining = (match[2] ?? '').trim();
  }

  return {
    kind: 'launch',
    prompt: remaining,
    skipInterview,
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
): 'ask' | 'auto-edit' {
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

async function requestJson<T>(path: string, init?: RequestInit, options?: TeamworkRequestOptions): Promise<T> {
  const base = await resolveBaseUrl(options?.baseUrl);
  const doFetch: TeamworkFetchLike = options?.fetch ?? ((input, reqInit) => fetch(input, reqInit));
  const response = await doFetch(`${base}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const message = payload && typeof payload.error === 'string' ? payload.error : `HTTP ${response.status}`;
    throw new Error(message);
  }
  return payload as T;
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
      if (parsed && typeof parsed === 'object') {
        const record = parsed as Record<string, unknown>;
        if (typeof record.session_id === 'string' && record.session_id.length > 0 && record.session_id !== sessionId) {
          return;
        }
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
