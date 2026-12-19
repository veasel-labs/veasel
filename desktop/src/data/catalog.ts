import { useQuery } from '@tanstack/react-query';
import { qk } from '../lib/query/keys';
import { requireClient, useBackend } from './backend';

/** GET /api/v1/tools probes `--version` per CLI; cache instead of refetching on every render. */
export const TOOLS_STALE_MS = 60_000;

export function usePeople(workspace: string, includeArchived = true) {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.people.list(workspace),
    queryFn: () => requireClient(client).people(workspace, includeArchived),
    enabled: client !== null && workspace.trim().length > 0,
  });
}

export function usePluginLibrary() {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.pluginLibrary(),
    queryFn: () => requireClient(client).pluginLibrary(),
    enabled: client !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useDiscoveredSkills(directory = '') {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.discoveredSkills(directory),
    queryFn: () => requireClient(client).discoveredSkills(directory || undefined),
    enabled: client !== null,
    staleTime: 60_000,
    retry: false,
  });
}

export function useConfiguredMcpServers(directory = '', options: { enabled?: boolean; staleTime?: number } = {}) {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.mcpServers(directory),
    queryFn: () => requireClient(client).configuredMcpServers(directory || undefined),
    enabled: client !== null && (options.enabled ?? true),
    staleTime: options.staleTime ?? 60_000,
    retry: false,
  });
}

export function useCliProviders() {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.cliProviders(),
    queryFn: () => requireClient(client).cliProviders(),
    enabled: client !== null,
    staleTime: TOOLS_STALE_MS,
    retry: false,
  });
}

export function useModelSettings() {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.modelSettings(),
    queryFn: () => requireClient(client).modelSettings(),
    enabled: client !== null,
    staleTime: 30_000,
    retry: false,
  });
}

export function useProviderModels(provider: string, options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const trimmed = provider.trim();
  return useQuery({
    queryKey: qk.catalog.providerModels(trimmed),
    queryFn: () => requireClient(client).providerModels(trimmed),
    enabled: client !== null && trimmed.length > 0 && (options.enabled ?? true),
    staleTime: 60_000,
    retry: false,
  });
}

export function useAgents(directory = '') {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.agents(directory),
    queryFn: () => requireClient(client).agents(directory || undefined),
    enabled: client !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useLibrarySkills(directory = '') {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.librarySkills(directory),
    queryFn: async () => {
      const catalog = await requireClient(client).librarySkills(directory || undefined);
      if (!catalog.ok) throw new Error(catalog.message || 'The Skill catalog is unavailable.');
      return catalog;
    },
    enabled: client !== null,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useTools() {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.tools(),
    queryFn: () => requireClient(client).tools(),
    enabled: client !== null,
    staleTime: TOOLS_STALE_MS,
  });
}

export function useProviders() {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.providers(),
    queryFn: () => requireClient(client).providers(),
    enabled: client !== null,
    staleTime: TOOLS_STALE_MS,
    retry: false,
  });
}

export function useModels(provider = '') {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.models(provider),
    queryFn: () => requireClient(client).models(provider || undefined),
    enabled: client !== null,
    retry: false,
  });
}

export function useMcpProviders(options: { directory?: string; enabled?: boolean; staleTime?: number } = {}) {
  const { client } = useBackend();
  const directory = options.directory ?? '';
  return useQuery({
    queryKey: qk.catalog.mcp(directory),
    queryFn: async () => {
      const catalog = await requireClient(client).mcpProviders(directory || undefined);
      if (!catalog.ok) throw new Error(catalog.message || 'The MCP provider catalog is unavailable.');
      return catalog;
    },
    enabled: client !== null && (options.enabled ?? true),
    staleTime: options.staleTime,
    retry: false,
  });
}

export function useInstallReceipts() {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.catalog.installReceipts(),
    queryFn: () => requireClient(client).installReceipts(),
    enabled: client !== null,
  });
}
