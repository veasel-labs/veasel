import { resolveVeaselBackendUrl } from '../../data/veasel-focus';

export interface EditorCapabilities {
  editor: boolean;
  lsp: boolean;
  extensionsHost?: boolean;
  checked: boolean;
}

export interface ExtensionHostActivatedInfo {
  id: string;
  version: string;
  code_loading_ms: number;
  activate_ms: number;
  failed: boolean;
  error?: string;
}

export interface ExtensionHostCommandInfo {
  command: string;
  extension_id?: string;
  title?: string;
  registered: boolean;
}

export interface ExtensionHostNotice {
  severity: string;
  message: string;
  created_at: string;
}

export interface ExtensionHostStatus {
  available: boolean;
  runtime: string;
  runtime_mode: string;
  runtime_path?: string;
  state: string;
  pid: number;
  last_error?: string;
  loaded_count: number;
  activated: ExtensionHostActivatedInfo[];
  activated_ids: string[];
  commands: ExtensionHostCommandInfo[];
  diagnostics_count: number;
  notices: ExtensionHostNotice[];
}

export interface ExtensionCatalogEntry {
  id: string;
  name: string;
  publisher: string;
  display_name: string;
  description: string;
  version: string;
  compatibility: string;
  activation_events: string[];
  source: string;
}

export interface ExtensionCatalogResponse {
  extensions: ExtensionCatalogEntry[];
  host_status?: ExtensionHostStatus;
  activated_ids: string[];
}

export interface ExtensionCommandResult {
  command: string;
  executed: boolean;
  result_json?: string;
  runtime: string;
}

export interface ExtensionActivationResult {
  event?: string;
  extension_id?: string;
  activated: string[];
  activated_ids: string[];
  deduplicated: boolean;
  runtime: string;
  state: string;
}

export interface WorkspaceFileList {
  files: string[];
  truncated: boolean;
}

export interface WorkspaceFileRead {
  path: string;
  content: string;
  bufferId?: string;
  byteLen?: number;
  version?: number;
}

export interface GitChangeEntry {
  path: string;
  status?: string;
  staged?: boolean;
  unstaged?: boolean;
  index?: string;
  worktree?: string;
  untracked?: boolean;
}

export function normalizeGitChangeEntry(change: GitChangeEntry): GitChangeEntry {
  const index = typeof change.index === 'string' ? change.index : '';
  const worktree = typeof change.worktree === 'string' ? change.worktree : '';
  const untracked = Boolean(change.untracked);
  const derivedStatus =
    typeof change.status === 'string'
      ? change.status
      : untracked
        ? '??'
        : [index, worktree].filter((v) => v && v.trim()).join('') || 'M';
  const staged = typeof change.staged === 'boolean' ? change.staged : index.trim().length > 0 && !untracked;
  const unstaged = typeof change.unstaged === 'boolean' ? change.unstaged : untracked || worktree.trim().length > 0;
  return {
    ...change,
    status: derivedStatus,
    staged,
    unstaged,
  };
}

export interface GitChangesResponse {
  branch: string;
  changes: GitChangeEntry[];
  truncated: boolean;
}

export interface GitDiffResponse {
  path: string;
  staged: boolean;
  diff: string;
  truncated: boolean;
}

export type LspDiagnosticSeverity = 'error' | 'warning' | 'info' | 'hint';

export interface LspDiagnosticItem {
  path: string;
  line: number;
  col: number;
  endLine?: number;
  endCol?: number;
  severity: LspDiagnosticSeverity;
  code?: string;
  message: string;
  source?: string;
}

export interface LspDiagnosticsResponse {
  available: boolean;
  note?: string;
  items: LspDiagnosticItem[];
}

export interface SaveFileResult {
  path: string;
  mode: 'editor' | 'workspace-edit';
  editId?: string;
  bufferId?: string;
  byteLen?: number;
  version?: number;
}

export interface EditorBufferMeta {
  bufferId?: string;
  byteLen?: number;
  version?: number;
}

interface RawEditorBufferSummary {
  buffer_id?: string;
  path?: string;
  version?: number;
  line_count?: number;
  byte_len?: number;
}

interface RawEditorBufferSnapshot {
  buffer_id?: string;
  path?: string;
  version?: number;
  line_count?: number;
  byte_len?: number;
  lines?: string[];
}

interface RawEditorEditResult {
  buffer_id?: string;
  version?: number;
  byte_len?: number;
}

interface RawLspDiagnosticItem {
  path?: string;
  line?: number;
  col?: number;
  column?: number;
  end_line?: number;
  end_col?: number;
  severity?: string;
  code?: string;
  source?: string;
  message?: string;
}

const DEFAULT_CAPABILITIES: EditorCapabilities = {
  editor: false,
  lsp: false,
  checked: false,
};

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function normalizeLspSeverity(raw: unknown): LspDiagnosticSeverity {
  if (typeof raw !== 'string') return 'info';
  switch (raw.trim().toLowerCase()) {
    case 'error':
      return 'error';
    case 'warning':
    case 'warn':
      return 'warning';
    case 'hint':
      return 'hint';
    case 'information':
    case 'info':
    default:
      return 'info';
  }
}

export class VeaselHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'VeaselHttpError';
  }
}

async function veaselRequest<T>(path: string, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<T> {
  const base = await resolveVeaselBackendUrl();
  if (!base) throw new Error('Veasel backend is not connected.');
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetcher(`${base.replace(/\/$/, '')}${path}`, {
    ...init,
    credentials: init.credentials ?? 'same-origin',
    headers,
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    const errObj = parsed && typeof parsed === 'object' ? (parsed as { error?: unknown; message?: unknown }) : null;
    const detail =
      typeof errObj?.error === 'string'
        ? errObj.error
        : typeof errObj?.message === 'string'
          ? errObj.message
          : `HTTP ${response.status}`;
    throw new VeaselHttpError(response.status, detail);
  }
  return parsed as T;
}

/**
 * Inspects `/v1/capabilities` to detect optional `/v1/editor/*` and `/v1/lsp/*`
 * support without issuing speculative 404 requests.
 * Backend `api_metadata.v` returns `features: string[]` (e.g. `['editor', 'lsp', ...]`).
 */
export async function probeEditorCapabilities(fetcher: typeof fetch = fetch): Promise<EditorCapabilities> {
  try {
    const raw = await veaselRequest<Record<string, unknown>>('/v1/capabilities', {}, fetcher);
    const featureList = Array.isArray(raw?.features) ? raw.features : null;
    const featureObj =
      !featureList && raw && typeof raw === 'object' && raw.features && typeof raw.features === 'object'
        ? (raw.features as Record<string, unknown>)
        : null;
    const endpoints = Array.isArray(raw?.endpoints) ? raw.endpoints : null;

    const hasEditor = Boolean(
      featureList?.includes('editor') ||
      featureObj?.editor === true ||
      (typeof featureObj?.editor === 'object' && featureObj.editor !== null) ||
      endpoints?.some((e) => typeof e === 'string' && e.startsWith('/v1/editor')),
    );
    const hasLsp = Boolean(
      featureList?.includes('lsp') ||
      featureObj?.lsp === true ||
      (typeof featureObj?.lsp === 'object' && featureObj.lsp !== null) ||
      endpoints?.some((e) => typeof e === 'string' && e.startsWith('/v1/lsp')),
    );
    const hasExtensionsHost = Boolean(
      featureList?.includes('extensions.host') ||
      featureObj?.['extensions.host'] === true ||
      endpoints?.some((e) => typeof e === 'string' && e.startsWith('/v1/extensions/host')),
    );
    return {
      editor: hasEditor,
      lsp: hasLsp,
      ...(hasExtensionsHost ? { extensionsHost: true } : {}),
      checked: true,
    };
  } catch {
    return { ...DEFAULT_CAPABILITIES, checked: true };
  }
}

export async function listSessionWorkspaceFiles(
  sessionId: string,
  _capabilities: EditorCapabilities = DEFAULT_CAPABILITIES,
  fetcher: typeof fetch = fetch,
): Promise<WorkspaceFileList> {
  const encodedId = encodeURIComponent(sessionId);
  const raw = await veaselRequest<Partial<WorkspaceFileList>>(`/v1/sessions/${encodedId}/workspace/files`, {}, fetcher);
  return {
    files: Array.isArray(raw?.files) ? raw.files : [],
    truncated: Boolean(raw?.truncated),
  };
}

export async function readSessionWorkspaceFile(
  sessionId: string,
  filePath: string,
  capabilities: EditorCapabilities = DEFAULT_CAPABILITIES,
  fetcher: typeof fetch = fetch,
): Promise<WorkspaceFileRead> {
  const encodedId = encodeURIComponent(sessionId);
  if (capabilities.editor) {
    try {
      const opened = await veaselRequest<RawEditorBufferSummary>(
        '/v1/editor/open',
        {
          method: 'POST',
          body: JSON.stringify({ session_id: sessionId, path: filePath }),
        },
        fetcher,
      );
      if (opened?.buffer_id) {
        const endLine = Math.max(1, Number(opened.line_count ?? 1));
        const snapshot = await veaselRequest<RawEditorBufferSnapshot>(
          `/v1/editor/buffer?buffer_id=${encodeURIComponent(opened.buffer_id)}&start_line=0&end_line=${endLine}`,
          {},
          fetcher,
        );
        if (Array.isArray(snapshot?.lines)) {
          const content = snapshot.lines.join('\n');
          return {
            path: snapshot.path ?? opened.path ?? filePath,
            content,
            bufferId: snapshot.buffer_id ?? opened.buffer_id,
            byteLen: typeof snapshot.byte_len === 'number' ? snapshot.byte_len : utf8ByteLength(content),
            version: typeof snapshot.version === 'number' ? snapshot.version : opened.version,
          };
        }
      }
    } catch {
      // Gracefully fall back to the canonical workspace endpoint.
    }
  }
  const raw = await veaselRequest<Partial<WorkspaceFileRead>>(
    `/v1/sessions/${encodedId}/workspace/file`,
    {
      method: 'POST',
      body: JSON.stringify({ path: filePath }),
    },
    fetcher,
  );
  return {
    path: raw?.path ?? filePath,
    content: typeof raw?.content === 'string' ? raw.content : '',
  };
}

/**
 * Saves file contents. When `/v1/editor/*` is advertised by `/v1/capabilities`,
 * uses the native rope buffer endpoints (`POST /v1/editor/open` if needed,
 * `POST /v1/editor/edit`, `POST /v1/editor/save`). Otherwise executes the
 * canonical Veasel workspace edit flow: propose -> review -> approve.
 */
export async function saveSessionWorkspaceFile(
  sessionId: string,
  filePath: string,
  content: string,
  capabilities: EditorCapabilities = DEFAULT_CAPABILITIES,
  fetcher: typeof fetch = fetch,
  bufferMeta?: EditorBufferMeta,
): Promise<SaveFileResult> {
  const encodedId = encodeURIComponent(sessionId);
  if (capabilities.editor) {
    try {
      let bufferId = bufferMeta?.bufferId;
      let currentByteLen = bufferMeta?.byteLen;
      let expectedVersion = bufferMeta?.version;

      if (!bufferId || currentByteLen === undefined) {
        const opened = await veaselRequest<RawEditorBufferSummary>(
          '/v1/editor/open',
          {
            method: 'POST',
            body: JSON.stringify({ session_id: sessionId, path: filePath }),
          },
          fetcher,
        );
        bufferId = opened?.buffer_id;
        currentByteLen = typeof opened?.byte_len === 'number' ? opened.byte_len : 0;
        expectedVersion = typeof opened?.version === 'number' ? opened.version : undefined;
      }

      if (bufferId) {
        const editPayload: Record<string, unknown> = {
          buffer_id: bufferId,
          edits: [{ start_byte: 0, end_byte: currentByteLen, new_text: content }],
        };
        if (expectedVersion !== undefined) editPayload.expected_version = expectedVersion;

        const edited = await veaselRequest<RawEditorEditResult>(
          '/v1/editor/edit',
          {
            method: 'POST',
            body: JSON.stringify(editPayload),
          },
          fetcher,
        );
        await veaselRequest(
          '/v1/editor/save',
          {
            method: 'POST',
            body: JSON.stringify({ buffer_id: bufferId }),
          },
          fetcher,
        );
        return {
          path: filePath,
          mode: 'editor',
          bufferId,
          byteLen: typeof edited?.byte_len === 'number' ? edited.byte_len : utf8ByteLength(content),
          version: typeof edited?.version === 'number' ? edited.version : expectedVersion,
        };
      }
    } catch {
      // Fall back to canonical workspace edit flow if editor endpoint rejects.
    }
  }

  const proposal = await veaselRequest<{ id?: string }>(
    `/v1/sessions/${encodedId}/workspace/edits`,
    {
      method: 'POST',
      body: JSON.stringify({ path: filePath, content }),
    },
    fetcher,
  );
  const editId = proposal?.id;
  if (!editId) {
    throw new Error('Backend did not return a workspace edit proposal ID.');
  }
  // Veasel enforces explicit diff review before approval.
  await veaselRequest(`/v1/sessions/${encodedId}/workspace/edits/${encodeURIComponent(editId)}`, {}, fetcher);
  await veaselRequest(
    `/v1/sessions/${encodedId}/workspace/edits/${encodeURIComponent(editId)}/approve`,
    { method: 'POST', body: '{}' },
    fetcher,
  );
  return { path: filePath, mode: 'workspace-edit', editId };
}

export async function fetchSessionGitChanges(
  sessionId: string,
  fetcher: typeof fetch = fetch,
): Promise<GitChangesResponse> {
  const raw = await veaselRequest<Partial<GitChangesResponse>>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/git/changes`,
    {},
    fetcher,
  );
  return {
    branch: typeof raw?.branch === 'string' ? raw.branch : '',
    changes: Array.isArray(raw?.changes) ? raw.changes.map(normalizeGitChangeEntry) : [],
    truncated: Boolean(raw?.truncated),
  };
}

export async function fetchSessionGitDiff(
  sessionId: string,
  filePath: string,
  staged: boolean,
  fetcher: typeof fetch = fetch,
): Promise<GitDiffResponse> {
  const raw = await veaselRequest<Partial<GitDiffResponse>>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/git/diff?path=${encodeURIComponent(filePath)}&staged=${staged}`,
    {},
    fetcher,
  );
  return {
    path: raw?.path ?? filePath,
    staged: Boolean(raw?.staged ?? staged),
    diff: typeof raw?.diff === 'string' ? raw.diff : '',
    truncated: Boolean(raw?.truncated),
  };
}

export interface GitHunkActionResult {
  readonly mode: 'git-index' | 'patch-selection';
  readonly path: string;
  readonly staged: boolean;
  readonly hunkIndex: number;
}

export async function stageSessionGitHunk(
  sessionId: string,
  payload: { path: string; staged: boolean; hunkIndex: number; patch: string },
  fetcher: typeof fetch = fetch,
): Promise<GitHunkActionResult> {
  try {
    await veaselRequest(
      `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/git/stage-hunk`,
      {
        method: 'POST',
        body: JSON.stringify({
          path: payload.path,
          staged: payload.staged,
          hunk: payload.hunkIndex,
          patch: payload.patch,
        }),
      },
      fetcher,
    );
    return {
      mode: 'git-index',
      path: payload.path,
      staged: payload.staged,
      hunkIndex: payload.hunkIndex,
    };
  } catch (err) {
    if (err instanceof VeaselHttpError && (err.status === 404 || err.status === 405 || err.status === 501)) {
      return {
        mode: 'patch-selection',
        path: payload.path,
        staged: payload.staged,
        hunkIndex: payload.hunkIndex,
      };
    }
    throw err;
  }
}

export async function discardSessionGitHunk(
  sessionId: string,
  payload: { path: string; hunkIndex: number; patch: string },
  fetcher: typeof fetch = fetch,
): Promise<{ mode: 'git-checkout' | 'unsupported'; path: string; hunkIndex: number }> {
  try {
    await veaselRequest(
      `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/git/discard-hunk`,
      {
        method: 'POST',
        body: JSON.stringify({
          path: payload.path,
          hunk: payload.hunkIndex,
          patch: payload.patch,
        }),
      },
      fetcher,
    );
    return { mode: 'git-checkout', path: payload.path, hunkIndex: payload.hunkIndex };
  } catch (err) {
    if (err instanceof VeaselHttpError && (err.status === 404 || err.status === 405 || err.status === 501)) {
      return { mode: 'unsupported', path: payload.path, hunkIndex: payload.hunkIndex };
    }
    throw err;
  }
}

export async function fetchLspDiagnostics(
  sessionId: string,
  filePath: string | null,
  capabilities: EditorCapabilities = DEFAULT_CAPABILITIES,
  fetcher: typeof fetch = fetch,
): Promise<LspDiagnosticsResponse> {
  if (!capabilities.lsp) {
    return { available: false, items: [] };
  }
  try {
    const query = new URLSearchParams({ session_id: sessionId });
    if (filePath) query.set('path', filePath);
    const raw = await veaselRequest<{
      available?: boolean;
      note?: string;
      diagnostics?: RawLspDiagnosticItem[];
      items?: RawLspDiagnosticItem[];
    }>(`/v1/lsp/diagnostics?${query.toString()}`, {}, fetcher);
    const rawItems = Array.isArray(raw?.diagnostics) ? raw.diagnostics : Array.isArray(raw?.items) ? raw.items : [];
    const items: LspDiagnosticItem[] = rawItems.map((entry) => ({
      path: typeof entry.path === 'string' ? entry.path : (filePath ?? ''),
      line: typeof entry.line === 'number' ? entry.line : 0,
      col: typeof entry.col === 'number' ? entry.col : typeof entry.column === 'number' ? entry.column : 0,
      endLine: typeof entry.end_line === 'number' ? entry.end_line : undefined,
      endCol: typeof entry.end_col === 'number' ? entry.end_col : undefined,
      severity: normalizeLspSeverity(entry.severity),
      code: typeof entry.code === 'string' ? entry.code : undefined,
      source: typeof entry.source === 'string' ? entry.source : undefined,
      message: typeof entry.message === 'string' ? entry.message : '',
    }));
    return {
      available: raw?.available !== false,
      note: typeof raw?.note === 'string' ? raw.note : undefined,
      items,
    };
  } catch {
    return { available: false, items: [] };
  }
}

export async function fetchExtensionHostStatus(
  capabilities: EditorCapabilities = DEFAULT_CAPABILITIES,
  fetcher: typeof fetch = fetch,
): Promise<ExtensionHostStatus | null> {
  if (!capabilities.extensionsHost) {
    return null;
  }
  try {
    return await veaselRequest<ExtensionHostStatus>('/v1/extensions/host', {}, fetcher);
  } catch {
    return null;
  }
}

export async function fetchExtensionsCatalog(fetcher: typeof fetch = fetch): Promise<ExtensionCatalogResponse> {
  const raw = await veaselRequest<Partial<ExtensionCatalogResponse>>('/v1/extensions', {}, fetcher);
  return {
    extensions: Array.isArray(raw?.extensions) ? raw.extensions : [],
    host_status: raw?.host_status,
    activated_ids: Array.isArray(raw?.activated_ids) ? raw.activated_ids : [],
  };
}

export async function activateExtensionHost(
  options: { event?: string; extensionId?: string; sessionId?: string | null },
  fetcher: typeof fetch = fetch,
): Promise<ExtensionActivationResult> {
  const payload: Record<string, unknown> = {};
  if (options.event) payload.event = options.event;
  if (options.extensionId) payload.extension_id = options.extensionId;
  if (options.sessionId) payload.session_id = options.sessionId;
  return await veaselRequest<ExtensionActivationResult>(
    '/v1/extensions/activate',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    fetcher,
  );
}

export async function executeExtensionCommand(
  command: string,
  args: unknown[] = [],
  sessionId: string | null = null,
  fetcher: typeof fetch = fetch,
): Promise<ExtensionCommandResult> {
  const payload: Record<string, unknown> = { command, args };
  if (sessionId) payload.session_id = sessionId;
  return await veaselRequest<ExtensionCommandResult>(
    '/v1/extensions/commands/execute',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    fetcher,
  );
}

export async function restartExtensionHost(
  sessionId: string | null = null,
  fetcher: typeof fetch = fetch,
): Promise<ExtensionHostStatus> {
  const payload = sessionId ? { session_id: sessionId } : {};
  return await veaselRequest<ExtensionHostStatus>(
    '/v1/extensions/host/restart',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    fetcher,
  );
}

export async function stopExtensionHost(fetcher: typeof fetch = fetch): Promise<ExtensionHostStatus> {
  return await veaselRequest<ExtensionHostStatus>(
    '/v1/extensions/host/stop',
    {
      method: 'POST',
      body: '{}',
    },
    fetcher,
  );
}

export interface WorkspaceSearchMatch {
  path: string;
  line: number;
  col?: number;
  preview: string;
}

export interface WorkspaceSearchResponse {
  matches: WorkspaceSearchMatch[];
  truncated?: boolean;
}

export async function searchSessionWorkspaceFiles(
  sessionId: string,
  query: string,
  options: { caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean; limit?: number } = {},
  fetcher: typeof fetch = fetch,
): Promise<WorkspaceSearchResponse> {
  const raw = await veaselRequest<{
    matches?: Array<{ path?: string; line?: number; col?: number; preview?: string; text?: string }>;
    truncated?: boolean;
  }>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/search`,
    {
      method: 'POST',
      body: JSON.stringify({
        query,
        case_sensitive: Boolean(options.caseSensitive),
        whole_word: Boolean(options.wholeWord),
        regex: Boolean(options.regex),
        limit: options.limit ?? 100,
      }),
    },
    fetcher,
  );
  const matches: WorkspaceSearchMatch[] = Array.isArray(raw?.matches)
    ? raw.matches.map((m) => ({
        path: String(m.path ?? ''),
        line: typeof m.line === 'number' ? m.line : 1,
        col: typeof m.col === 'number' ? m.col : 1,
        preview: String(m.preview ?? m.text ?? ''),
      }))
    : [];
  return { matches, truncated: Boolean(raw?.truncated) };
}

export async function createWorkspaceEntry(
  sessionId: string,
  path: string,
  kind: 'file' | 'dir',
  content = '',
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; path: string }> {
  return await veaselRequest<{ ok: boolean; path: string }>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/fs/create`,
    {
      method: 'POST',
      body: JSON.stringify({ path, kind, content }),
    },
    fetcher,
  );
}

export async function renameWorkspaceEntry(
  sessionId: string,
  fromPath: string,
  toPath: string,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; from: string; to: string }> {
  return await veaselRequest<{ ok: boolean; from: string; to: string }>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/fs/rename`,
    {
      method: 'POST',
      body: JSON.stringify({ from: fromPath, to: toPath }),
    },
    fetcher,
  );
}

export async function deleteWorkspaceEntry(
  sessionId: string,
  path: string,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; path: string }> {
  return await veaselRequest<{ ok: boolean; path: string }>(
    `/v1/sessions/${encodeURIComponent(sessionId)}/workspace/fs/delete`,
    {
      method: 'POST',
      body: JSON.stringify({ path }),
    },
    fetcher,
  );
}
