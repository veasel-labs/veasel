import { resolveVeaselBackendUrl } from '../../data/veasel-focus';
import type {
  ExtensionActivationResult,
  ExtensionCatalogWithHost,
  ExtensionCommandResult,
  ExtensionHostStatus,
  PluginComponentCatalog,
  PluginComponentToggleInput,
  PluginComponentView,
} from '../../lib/api/contracts';

async function libraryJson<T>(path: string, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<T> {
  const base = await resolveVeaselBackendUrl();
  if (!base) throw new Error('Veasel backend is not connected.');
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetcher(`${base.replace(/\/$/, '')}${path}`, {
    credentials: init.credentials ?? 'same-origin',
    ...init,
    headers,
  });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const detail = body && typeof body.error === 'string' ? body.error : `HTTP ${response.status}`;
    throw new Error(detail);
  }
  return (body ?? {}) as T;
}

export function fetchPluginComponents(fetcher: typeof fetch = fetch): Promise<PluginComponentCatalog> {
  return libraryJson<PluginComponentCatalog>('/v1/plugins/components', {}, fetcher);
}

export function patchPluginComponent(
  input: PluginComponentToggleInput,
  fetcher: typeof fetch = fetch,
): Promise<PluginComponentView> {
  return libraryJson<PluginComponentView>(
    '/v1/plugins/components',
    { method: 'PATCH', body: JSON.stringify(input) },
    fetcher,
  );
}

export function fetchExtensionsCatalog(fetcher: typeof fetch = fetch): Promise<ExtensionCatalogWithHost> {
  return libraryJson<ExtensionCatalogWithHost>('/v1/extensions', {}, fetcher);
}

export function fetchExtensionHostStatus(fetcher: typeof fetch = fetch): Promise<ExtensionHostStatus> {
  return libraryJson<ExtensionHostStatus>('/v1/extensions/host', {}, fetcher);
}

export function restartExtensionHost(
  input: { session_id?: string; directory?: string } = {},
  fetcher: typeof fetch = fetch,
): Promise<ExtensionHostStatus> {
  return libraryJson<ExtensionHostStatus>(
    '/v1/extensions/host/restart',
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}

export function stopExtensionHost(fetcher: typeof fetch = fetch): Promise<ExtensionHostStatus> {
  return libraryJson<ExtensionHostStatus>('/v1/extensions/host/stop', { method: 'POST', body: '{}' }, fetcher);
}

export function activateExtension(
  input: { extension_id?: string; event?: string; session_id?: string; directory?: string },
  fetcher: typeof fetch = fetch,
): Promise<ExtensionActivationResult> {
  return libraryJson<ExtensionActivationResult>(
    '/v1/extensions/activate',
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}

export function executeExtensionCommand(
  input: { command: string; args?: unknown[]; session_id?: string; directory?: string },
  fetcher: typeof fetch = fetch,
): Promise<ExtensionCommandResult> {
  return libraryJson<ExtensionCommandResult>(
    '/v1/extensions/commands/execute',
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}
