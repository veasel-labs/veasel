import { resolveVeaselBackendUrl } from '../../data/veasel-focus';

export interface EditorCapabilities {
  editor: boolean;
  lsp: boolean;
  checked: boolean;
}

export interface WorkspaceFileList {
  files: string[];
  truncated: boolean;
}

export interface WorkspaceFileRead {
  path: string;
  content: string;
}

export interface GitChangeEntry {
  path: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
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

export interface LspDiagnosticItem {
  path: string;
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'info' | 'hint';
  message: string;
  source?: string;
}

export interface LspDiagnosticsResponse {
  available: boolean;
  items: LspDiagnosticItem[];
}

export interface SaveFileResult {
  path: string;
  mode: 'editor' | 'workspace-edit';
  editId?: string;
}

const DEFAULT_CAPABILITIES: EditorCapabilities = {
  editor: false,
  lsp: false,
  checked: false,
};

async function veaselRequest<T>(path: string, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<T> {
  const base = await resolveVeaselBackendUrl();
  if (!base) throw new Error('Veasel backend is not connected.');
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetcher(`${base.replace(/\/$/, '')}${path}`, { ...init, headers });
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
    throw new Error(detail);
  }
  return parsed as T;
}

/**
 * Inspects `/v1/capabilities` to detect optional `/v1/editor/*` and `/v1/lsp/*`
 * support without issuing speculative 404 requests.
 */
export async function probeEditorCapabilities(fetcher: typeof fetch = fetch): Promise<EditorCapabilities> {
  try {
    const raw = await veaselRequest<Record<string, unknown>>('/v1/capabilities', {}, fetcher);
    const features =
      raw && typeof raw === 'object' && raw.features && typeof raw.features === 'object'
        ? (raw.features as Record<string, unknown>)
        : raw;
    const hasEditor = Boolean(
      features?.editor === true ||
      (typeof features?.editor === 'object' && features.editor !== null) ||
      (Array.isArray(raw?.endpoints) && raw.endpoints.some((e) => typeof e === 'string' && e.startsWith('/v1/editor'))),
    );
    const hasLsp = Boolean(
      features?.lsp === true ||
      (typeof features?.lsp === 'object' && features.lsp !== null) ||
      (Array.isArray(raw?.endpoints) && raw.endpoints.some((e) => typeof e === 'string' && e.startsWith('/v1/lsp'))),
    );
    return { editor: hasEditor, lsp: hasLsp, checked: true };
  } catch {
    return { ...DEFAULT_CAPABILITIES, checked: true };
  }
}

export async function listSessionWorkspaceFiles(
  sessionId: string,
  capabilities: EditorCapabilities = DEFAULT_CAPABILITIES,
  fetcher: typeof fetch = fetch,
): Promise<WorkspaceFileList> {
  const encodedId = encodeURIComponent(sessionId);
  if (capabilities.editor) {
    try {
      const raw = await veaselRequest<Partial<WorkspaceFileList>>(
        `/v1/editor/tree?session_id=${encodedId}`,
        {},
        fetcher,
      );
      if (Array.isArray(raw?.files)) {
        return { files: raw.files, truncated: Boolean(raw.truncated) };
      }
    } catch {
      // Gracefully fall back to the canonical workspace endpoint.
    }
  }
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
      const raw = await veaselRequest<Partial<WorkspaceFileRead>>(
        `/v1/editor/file?session_id=${encodedId}&path=${encodeURIComponent(filePath)}`,
        {},
        fetcher,
      );
      if (typeof raw?.content === 'string') {
        return { path: raw.path ?? filePath, content: raw.content };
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
 * Saves file contents. Uses `/v1/editor/file` when advertised by the backend,
 * otherwise executes the canonical Veasel workspace edit flow:
 * propose -> review -> approve (atomic, confined to session workspace).
 */
export async function saveSessionWorkspaceFile(
  sessionId: string,
  filePath: string,
  content: string,
  capabilities: EditorCapabilities = DEFAULT_CAPABILITIES,
  fetcher: typeof fetch = fetch,
): Promise<SaveFileResult> {
  const encodedId = encodeURIComponent(sessionId);
  if (capabilities.editor) {
    try {
      await veaselRequest(
        `/v1/editor/file`,
        {
          method: 'PUT',
          body: JSON.stringify({ session_id: sessionId, path: filePath, content }),
        },
        fetcher,
      );
      return { path: filePath, mode: 'editor' };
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
    changes: Array.isArray(raw?.changes) ? raw.changes : [],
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
    const raw = await veaselRequest<{ diagnostics?: LspDiagnosticItem[]; items?: LspDiagnosticItem[] }>(
      `/v1/lsp/diagnostics?${query.toString()}`,
      {},
      fetcher,
    );
    const items = Array.isArray(raw?.diagnostics) ? raw.diagnostics : Array.isArray(raw?.items) ? raw.items : [];
    return { available: true, items };
  } catch {
    return { available: false, items: [] };
  }
}
