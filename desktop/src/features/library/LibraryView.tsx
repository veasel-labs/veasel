import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { useBackend } from '../../data/backend';
import {
  createVeaselLibraryBridge,
  type PluginLinkScope,
  type PluginLinkScopeInput,
  type PluginScopeKind,
  type VeaselLibraryBridge,
  type VeaselLibraryEntry,
  type VeaselPluginCatalogEntry,
  type VeaselPluginLink,
} from '../../data/veasel-bridge';
import { resolveVeaselBackendUrl } from '../../data/veasel-focus';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  activateExtension,
  executeExtensionCommand,
  fetchExtensionHostStatus,
  fetchExtensionsCatalog,
  fetchPluginComponents,
  patchPluginComponent,
  restartExtensionHost,
  stopExtensionHost,
} from './libraryApi';
import {
  Button,
  ButtonRow,
  ConfirmAction,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  KeyValue,
  Mono,
  PageHeader,
  Pagination,
  Panel,
  Select,
  Stack,
  StatusBadge,
  Table,
  TextInput,
  useActionReceipt,
  usePagination,
  type Tone,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './libraryView.module.css';

type CatalogFilter = 'all' | 'installable' | 'installed';

interface PermissionPart {
  key: string;
  value: string;
  elevated: boolean;
}

export function parsePermissionsSummary(summary?: string | null): PermissionPart[] {
  if (typeof summary !== 'string' || !summary.trim()) return [];
  return summary
    .trim()
    .split(/\s+/)
    .map((token) => {
      const idx = token.indexOf('=');
      if (idx < 0) return { key: token, value: 'declared', elevated: false };
      const key = token.slice(0, idx);
      const value = token.slice(idx + 1) || 'none';
      const elevated =
        (key === 'shell' && value !== 'false' && value !== 'none') ||
        (key === 'network' && value !== 'false' && value !== 'none') ||
        (key === 'dangerous_permissions' && value !== 'none' && value !== 'false');
      return { key, value, elevated };
    });
}

export function hasDangerousPermissions(summary?: string | null): boolean {
  return parsePermissionsSummary(summary).some(
    (part) => part.key === 'dangerous_permissions' && part.value !== 'none' && part.value !== 'false',
  );
}

function trustBadge(trust: string): { tone: Tone; label: string } {
  switch (trust) {
    case 'first-party':
      return { tone: 'ok', label: 'First-party' };
    case 'verified':
      return { tone: 'info', label: 'Verified' };
    case 'community':
      return { tone: 'warn', label: 'Community' };
    case 'experimental':
      return { tone: 'idle', label: 'Experimental' };
    default:
      return { tone: 'idle', label: trust || 'Unknown trust' };
  }
}

function provenanceBadge(entry: VeaselLibraryEntry): { tone: Tone; label: string } {
  if (entry.review === 'revoked') return { tone: 'err', label: 'Revoked' };
  if (entry.review_provenance_valid === false) return { tone: 'err', label: 'Provenance unverified' };
  if (entry.review_provenance_valid === true && entry.installable) {
    return { tone: 'ok', label: 'Provenance verified' };
  }
  if (!entry.installable) {
    return {
      tone: 'warn',
      label: entry.review === 'pending-initial-review' ? 'Pending review' : 'Not installable',
    };
  }
  return { tone: 'info', label: 'Approved' };
}

function parseScopeIds(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const clean = part.trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function normalizeScopeKind(raw?: string): PluginScopeKind {
  if (raw === 'group' || raw === 'project' || raw === 'social') return raw;
  return 'global';
}

function scopeBadge(scope?: PluginLinkScope): { tone: Tone; label: string } {
  const groupIds = Array.isArray(scope?.group_ids) ? scope.group_ids : [];
  const projectIds = Array.isArray(scope?.project_ids) ? scope.project_ids : [];
  if (!scope || (!scope.scope && !scope.require_social_enabled && groupIds.length === 0 && projectIds.length === 0)) {
    return { tone: 'idle', label: 'Global' };
  }
  if (
    scope.scope === 'social' ||
    (scope.require_social_enabled && scope.scope !== 'group' && scope.scope !== 'project')
  ) {
    const parts: string[] = [];
    if (groupIds.length > 0) parts.push(`group ${groupIds.join(', ')}`);
    if (projectIds.length > 0) parts.push(`project ${projectIds.join(', ')}`);
    return { tone: 'warn', label: parts.length > 0 ? `Social only (${parts.join('; ')})` : 'Social only' };
  }
  if (scope.scope === 'group') {
    const groups = groupIds.join(', ');
    return { tone: 'info', label: groups ? `Group: ${groups}` : 'Group' };
  }
  if (scope.scope === 'project') {
    const projects = projectIds.join(', ');
    return { tone: 'info', label: projects ? `Project: ${projects}` : 'Project' };
  }
  if (scope.scope === 'global') {
    return { tone: 'idle', label: 'Global' };
  }
  return { tone: 'idle', label: scope.scope };
}

function buildScopePayload(
  scope: PluginScopeKind,
  groupIdsRaw: string,
  projectIdsRaw: string,
  requireSocial: boolean,
): PluginLinkScopeInput {
  if (scope === 'global') {
    return { scope: 'global', group_ids: [], project_ids: [], require_social_enabled: false };
  }
  const groupIds = parseScopeIds(groupIdsRaw);
  const projectIds = parseScopeIds(projectIdsRaw);
  if (scope === 'social') {
    return {
      scope: 'social',
      group_ids: groupIds,
      project_ids: projectIds,
      require_social_enabled: true,
    };
  }
  if (scope === 'group') {
    return {
      scope: 'group',
      group_ids: groupIds,
      project_ids: [],
      require_social_enabled: requireSocial,
    };
  }
  return {
    scope: 'project',
    group_ids: [],
    project_ids: projectIds,
    require_social_enabled: requireSocial,
  };
}

function validateScopeForm(scope: PluginScopeKind, payload: PluginLinkScopeInput): string | null {
  if (scope === 'group' && (payload.group_ids?.length ?? 0) === 0) {
    return 'Enter at least one group ID for group scope.';
  }
  if (scope === 'project' && (payload.project_ids?.length ?? 0) === 0) {
    return 'Enter at least one project ID for project scope.';
  }
  return null;
}

function PluginSummaryCell({ name, version, description }: { name: string; version?: string; description?: string }) {
  return (
    <div className={styles.pluginCell}>
      <div className={styles.pluginHeader}>
        <span className={styles.pluginName}>{name}</span>
        {version ? <span className={styles.pluginVersion}>v{version}</span> : null}
      </div>
      {description ? <p className={styles.pluginDescription}>{description}</p> : null}
    </div>
  );
}

function useVeaselLibraryBridge(injected?: VeaselLibraryBridge): VeaselLibraryBridge | null {
  const { backendUrl } = useBackend();
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);

  useEffect(() => {
    if (injected || backendUrl) return;
    let cancelled = false;
    void resolveVeaselBackendUrl().then((url) => {
      if (!cancelled) setFallbackUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [backendUrl, injected]);

  const effectiveUrl = backendUrl ?? fallbackUrl;
  return useMemo(() => {
    if (injected) return injected;
    return effectiveUrl ? createVeaselLibraryBridge({ baseUrl: effectiveUrl }) : null;
  }, [injected, effectiveUrl]);
}

export default function LibraryView({ bridge: injectedBridge }: { bridge?: VeaselLibraryBridge } = {}) {
  const bridge = useVeaselLibraryBridge(injectedBridge);
  const { context } = useSessionContext();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawPanel = (searchParams.get('panel') ?? searchParams.get('tab') ?? '').trim().toLowerCase();
  const activePanel =
    rawPanel === 'all' ||
    rawPanel === 'catalog' ||
    rawPanel === 'links' ||
    rawPanel === 'active' ||
    rawPanel === 'extensions'
      ? rawPanel
      : 'catalog';
  const setActivePanel = useCallback(
    (next: 'all' | 'catalog' | 'links' | 'active' | 'extensions') => {
      const updated = new URLSearchParams(searchParams);
      updated.delete('tab');
      if (next === 'catalog') updated.delete('panel');
      else updated.set('panel', next);
      setSearchParams(updated, { replace: true });
    },
    [searchParams, setSearchParams],
  );
  const showAll = activePanel === 'all';
  const showPanel = (panel: 'catalog' | 'links' | 'active' | 'extensions') => showAll || activePanel === panel;

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<CatalogFilter>('all');

  // Managed links filters
  const [linksSearch, setLinksSearch] = useState('');
  const [linksScopeFilter, setLinksScopeFilter] = useState<'all' | PluginScopeKind>('all');

  // Active runtime plugins filters
  const [pluginsSearch, setPluginsSearch] = useState('');
  const [pluginsOriginFilter, setPluginsOriginFilter] = useState('all');

  // Components inspector modal state
  const [inspectPluginName, setInspectPluginName] = useState<string | null>(null);
  const [componentTab, setComponentTab] = useState<'skills' | 'mcp' | 'agents'>('skills');
  const [componentSearch, setComponentSearch] = useState('');

  // Extensions filters
  const [extSearch, setExtSearch] = useState('');
  const [extStatusFilter, setExtStatusFilter] = useState<'all' | 'activated' | 'inactive'>('all');
  const [reviewEntry, setReviewEntry] = useState<{ entry: VeaselLibraryEntry; update: boolean } | null>(null);
  const [allowCommunity, setAllowCommunity] = useState(false);
  const [acceptDangerous, setAcceptDangerous] = useState(false);

  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkPath, setLinkPath] = useState('');
  const [linkReplace, setLinkReplace] = useState(false);
  const [linkScope, setLinkScope] = useState<PluginScopeKind>('global');
  const [linkGroupIds, setLinkGroupIds] = useState('');
  const [linkProjectIds, setLinkProjectIds] = useState('');
  const [linkRequireSocial, setLinkRequireSocial] = useState(false);
  const [linkFormError, setLinkFormError] = useState<string | null>(null);

  const [editScopeLink, setEditScopeLink] = useState<VeaselPluginLink | null>(null);
  const [editScope, setEditScope] = useState<PluginScopeKind>('global');
  const [editGroupIds, setEditGroupIds] = useState('');
  const [editProjectIds, setEditProjectIds] = useState('');
  const [editRequireSocial, setEditRequireSocial] = useState(false);
  const [editScopeError, setEditScopeError] = useState<string | null>(null);

  const installReceipt = useActionReceipt('Library plugin installed');
  const removeReceipt = useActionReceipt('Plugin link removed');
  const linkReceipt = useActionReceipt('Local plugin linked');
  const scopeReceipt = useActionReceipt('Plugin scope updated');

  const libraryQuery = useQuery({
    queryKey: ['veasel', 'plugins', 'library'],
    queryFn: () => {
      if (!bridge) throw new Error('Veasel backend is not connected.');
      return bridge.listLibrary();
    },
    enabled: bridge !== null,
    retry: false,
  });

  const linksQuery = useQuery({
    queryKey: ['veasel', 'plugins', 'links'],
    queryFn: () => {
      if (!bridge) throw new Error('Veasel backend is not connected.');
      return bridge.listPluginLinks();
    },
    enabled: bridge !== null,
    retry: false,
  });

  const pluginsQuery = useQuery({
    queryKey: ['veasel', 'plugins', 'active', context.workspace],
    queryFn: () => {
      if (!bridge) throw new Error('Veasel backend is not connected.');
      return bridge.listPlugins(context.workspace);
    },
    enabled: bridge !== null,
    retry: false,
  });

  const componentsQuery = useQuery({
    queryKey: ['veasel', 'plugins', 'components'],
    queryFn: () => fetchPluginComponents(),
    enabled: bridge !== null,
    retry: false,
  });

  const extensionsQuery = useQuery({
    queryKey: ['veasel', 'extensions'],
    queryFn: () => fetchExtensionsCatalog(),
    enabled: bridge !== null,
    retry: false,
  });

  const extHostQuery = useQuery({
    queryKey: ['veasel', 'extensions', 'host'],
    queryFn: () => fetchExtensionHostStatus(),
    enabled: bridge !== null,
    retry: false,
  });

  const [extCommandInput, setExtCommandInput] = useState('');
  const [extCommandArgs, setExtCommandArgs] = useState('[]');
  const [extActionResult, setExtActionResult] = useState<string | null>(null);
  const [extActionError, setExtActionError] = useState<string | null>(null);

  const toggleComponentMutation = useMutation({
    mutationFn: (input: { plugin: string; kind: 'skill' | 'mcp' | 'agent'; name: string; enabled: boolean }) =>
      patchPluginComponent(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['veasel', 'plugins', 'components'] });
    },
  });

  const restartHostMutation = useMutation({
    mutationFn: () => restartExtensionHost(context.workspace ? { directory: context.workspace } : {}),
    onSuccess: async (status) => {
      setExtActionError(null);
      setExtActionResult(`Extension host restarted (${status.runtime || 'auto'}, state: ${status.state}).`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['veasel', 'extensions'] }),
        queryClient.invalidateQueries({ queryKey: ['veasel', 'extensions', 'host'] }),
      ]);
    },
    onError: (err) => {
      setExtActionError(err instanceof Error ? err.message : 'Unable to restart extension host.');
    },
  });

  const stopHostMutation = useMutation({
    mutationFn: () => stopExtensionHost(),
    onSuccess: async (status) => {
      setExtActionError(null);
      setExtActionResult(`Extension host stopped (state: ${status.state}).`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['veasel', 'extensions'] }),
        queryClient.invalidateQueries({ queryKey: ['veasel', 'extensions', 'host'] }),
      ]);
    },
    onError: (err) => {
      setExtActionError(err instanceof Error ? err.message : 'Unable to stop extension host.');
    },
  });

  const activateExtMutation = useMutation({
    mutationFn: (extensionId: string) =>
      activateExtension({
        extension_id: extensionId,
        ...(context.workspace ? { directory: context.workspace } : {}),
      }),
    onSuccess: async (res) => {
      setExtActionError(null);
      setExtActionResult(`Activated ${res.extension_id || res.activated.join(', ') || 'extension'} (${res.state}).`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['veasel', 'extensions'] }),
        queryClient.invalidateQueries({ queryKey: ['veasel', 'extensions', 'host'] }),
      ]);
    },
    onError: (err) => {
      setExtActionError(err instanceof Error ? err.message : 'Unable to activate extension.');
    },
  });

  const executeExtCommandMutation = useMutation({
    mutationFn: async () => {
      const parsedArgs = extCommandArgs.trim() ? (JSON.parse(extCommandArgs) as unknown[]) : [];
      if (!Array.isArray(parsedArgs)) {
        throw new Error('Command args must be a JSON array.');
      }
      return executeExtensionCommand({
        command: extCommandInput.trim(),
        args: parsedArgs,
        ...(context.workspace ? { directory: context.workspace } : {}),
      });
    },
    onSuccess: (res) => {
      setExtActionError(null);
      setExtActionResult(
        res.result_json
          ? `Executed ${res.command}: ${res.result_json}`
          : `Executed ${res.command} (executed=${String(res.executed)}).`,
      );
    },
    onError: (err) => {
      setExtActionError(err instanceof Error ? err.message : 'Unable to execute extension command.');
    },
  });

  const componentEnabledMap = useMemo(() => {
    const map = new Map<string, boolean>();
    const list = Array.isArray(componentsQuery.data?.components) ? componentsQuery.data.components : [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      map.set(`${item.plugin}:${item.kind}:${item.name}`, item.enabled !== false);
    }
    return map;
  }, [componentsQuery.data]);

  const isComponentEnabled = (pluginName: string, kind: 'skill' | 'mcp' | 'agent', name: string): boolean => {
    const key = `${pluginName}:${kind}:${name}`;
    return componentEnabledMap.has(key) ? Boolean(componentEnabledMap.get(key)) : true;
  };

  const invalidatePluginQueries = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['veasel', 'plugins', 'library'] }),
      queryClient.invalidateQueries({ queryKey: ['veasel', 'plugins', 'links'] }),
      queryClient.invalidateQueries({ queryKey: ['veasel', 'plugins', 'active'] }),
      queryClient.invalidateQueries({ queryKey: ['agents'] }),
      queryClient.invalidateQueries({ queryKey: ['skills'] }),
    ]);

  const installMutation = useMutation({
    mutationFn: ({
      id,
      allow_community,
      accept_dangerous,
      update,
    }: {
      id: string;
      allow_community: boolean;
      accept_dangerous: boolean;
      update: boolean;
    }) => {
      if (!bridge) throw new Error('Veasel backend is not connected.');
      return bridge.installLibraryEntry(id, { allow_community, accept_dangerous, update });
    },
    onSuccess: async (link) => {
      await invalidatePluginQueries();
      installReceipt.onSuccess?.({ message: `${link.display_name || link.name} (${link.skill_count} skills)` });
      setReviewEntry(null);
    },
    onError: (error) => {
      installReceipt.onError?.(error);
    },
  });

  const removeLibraryMutation = useMutation({
    mutationFn: (id: string) => {
      if (!bridge) throw new Error('Veasel backend is not connected.');
      return bridge.removeLibraryEntry(id);
    },
    onSuccess: async (res) => {
      await invalidatePluginQueries();
      removeReceipt.onSuccess?.({ message: `Removed ${res.removed}` });
    },
    onError: (error) => {
      removeReceipt.onError?.(error);
    },
  });

  const addLinkMutation = useMutation({
    mutationFn: ({ path, replace, scope }: { path: string; replace: boolean; scope?: PluginLinkScopeInput }) => {
      if (!bridge) throw new Error('Veasel backend is not connected.');
      const isDefaultGlobal =
        !scope ||
        ((!scope.scope || scope.scope === 'global') &&
          (scope.group_ids?.length ?? 0) === 0 &&
          (scope.project_ids?.length ?? 0) === 0 &&
          !scope.require_social_enabled);
      return isDefaultGlobal ? bridge.addPluginLink(path, replace) : bridge.addPluginLink(path, replace, scope);
    },
    onSuccess: async (link) => {
      await invalidatePluginQueries();
      linkReceipt.onSuccess?.({ message: `Linked ${link.display_name || link.name}` });
      setLinkDialogOpen(false);
      setLinkPath('');
      setLinkReplace(false);
      setLinkScope('global');
      setLinkGroupIds('');
      setLinkProjectIds('');
      setLinkRequireSocial(false);
      setLinkFormError(null);
    },
    onError: (error) => {
      linkReceipt.onError?.(error);
    },
  });

  const updateScopeMutation = useMutation({
    mutationFn: ({ name, scope }: { name: string; scope: PluginLinkScopeInput }) => {
      if (!bridge?.updatePluginLinkScope) {
        throw new Error('Scope editing is not supported by this bridge.');
      }
      return bridge.updatePluginLinkScope(name, scope);
    },
    onSuccess: async (link) => {
      await invalidatePluginQueries();
      scopeReceipt.onSuccess?.({ message: `${link.display_name || link.name}: ${scopeBadge(link.scope).label}` });
      setEditScopeLink(null);
      setEditScopeError(null);
    },
    onError: (error) => {
      scopeReceipt.onError?.(error);
    },
  });

  const removeLinkMutation = useMutation({
    mutationFn: (name: string) => {
      if (!bridge) throw new Error('Veasel backend is not connected.');
      return bridge.removePluginLink(name);
    },
    onSuccess: async (res) => {
      await invalidatePluginQueries();
      removeReceipt.onSuccess?.({ message: `Unlinked ${res.removed}` });
    },
    onError: (error) => {
      removeReceipt.onError?.(error);
    },
  });

  const links = useMemo(() => (Array.isArray(linksQuery.data?.links) ? linksQuery.data.links : []), [linksQuery.data]);
  const linkDiagnostics = Array.isArray(linksQuery.data?.diagnostics) ? linksQuery.data.diagnostics : [];
  const plugins = useMemo(
    () => (Array.isArray(pluginsQuery.data?.plugins) ? pluginsQuery.data.plugins : []),
    [pluginsQuery.data],
  );
  const pluginDiagnostics = Array.isArray(pluginsQuery.data?.diagnostics) ? pluginsQuery.data.diagnostics : [];

  const linksByName = useMemo(() => {
    const map = new Map<string, VeaselPluginLink>();
    for (const link of links) map.set(link.name, link);
    return map;
  }, [links]);

  const pluginsByName = useMemo(() => {
    const map = new Map<string, VeaselPluginCatalogEntry>();
    for (const plugin of plugins) map.set(plugin.name, plugin);
    return map;
  }, [plugins]);

  const needle = search.trim().toLocaleLowerCase();
  const entries = useMemo(
    () => (Array.isArray(libraryQuery.data?.entries) ? libraryQuery.data.entries : []),
    [libraryQuery.data],
  );
  const filteredEntries = useMemo(() => {
    return entries.filter((entry) => {
      const link = linksByName.get(entry.id);
      const plugin = pluginsByName.get(entry.id);
      const isInstalled = entry.installed || Boolean(link);
      if (filter === 'installable' && !entry.installable) return false;
      if (filter === 'installed' && !isInstalled) return false;
      if (!needle) return true;
      return [
        entry.id,
        entry.trust,
        entry.review,
        entry.license,
        entry.permissions_summary,
        link?.display_name ?? '',
        link?.description ?? '',
        plugin?.veasel_extension?.display_name ?? '',
        plugin?.description ?? '',
      ]
        .join(' ')
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [entries, filter, linksByName, needle, pluginsByName]);
  const catalogPagination = usePagination(filteredEntries, 9, JSON.stringify([filter, needle]));

  const filteredLinks = useMemo(() => {
    const q = linksSearch.trim().toLowerCase();
    return links.filter((link) => {
      const kind = normalizeScopeKind(link.scope?.scope);
      if (linksScopeFilter !== 'all' && kind !== linksScopeFilter) return false;
      if (!q) return true;
      const haystack =
        `${link.name} ${link.display_name ?? ''} ${link.description ?? ''} ${link.path} ${scopeBadge(link.scope).label}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [links, linksScopeFilter, linksSearch]);
  const linksPagination = usePagination(
    filteredLinks,
    8,
    JSON.stringify([linksSearch.trim().toLowerCase(), linksScopeFilter]),
  );

  const pluginOrigins = useMemo(
    () => [...new Set(plugins.map((plugin) => plugin.origin || 'plugin-dir'))].sort(),
    [plugins],
  );
  const filteredPlugins = useMemo(() => {
    const q = pluginsSearch.trim().toLowerCase();
    return plugins.filter((plugin) => {
      const origin = plugin.origin || 'plugin-dir';
      if (pluginsOriginFilter !== 'all' && origin !== pluginsOriginFilter) return false;
      if (!q) return true;
      const haystack =
        `${plugin.name} ${plugin.veasel_extension?.display_name ?? ''} ${plugin.description ?? ''} ${origin}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [plugins, pluginsOriginFilter, pluginsSearch]);
  const pluginsPagination = usePagination(
    filteredPlugins,
    8,
    JSON.stringify([pluginsSearch.trim().toLowerCase(), pluginsOriginFilter]),
  );

  const inspectPlugin = useMemo(
    () => (inspectPluginName ? (pluginsByName.get(inspectPluginName) ?? null) : null),
    [inspectPluginName, pluginsByName],
  );
  const inspectSkills = useMemo(
    () => (inspectPlugin && Array.isArray(inspectPlugin.skills) ? inspectPlugin.skills : []),
    [inspectPlugin],
  );
  const inspectMcpServers = useMemo(
    () => (inspectPlugin && Array.isArray(inspectPlugin.mcp_servers) ? inspectPlugin.mcp_servers : []),
    [inspectPlugin],
  );
  const inspectAgents = useMemo(
    () => (inspectPlugin && Array.isArray(inspectPlugin.agents) ? inspectPlugin.agents : []),
    [inspectPlugin],
  );
  const filteredInspectSkills = useMemo(() => {
    const q = componentSearch.trim().toLowerCase();
    if (!q) return inspectSkills;
    return inspectSkills.filter((skill) => `${skill.name} ${skill.description ?? ''}`.toLowerCase().includes(q));
  }, [componentSearch, inspectSkills]);
  const filteredInspectMcp = useMemo(() => {
    const q = componentSearch.trim().toLowerCase();
    if (!q) return inspectMcpServers;
    return inspectMcpServers.filter((mcp) => `${mcp.name} ${mcp.transport ?? ''}`.toLowerCase().includes(q));
  }, [componentSearch, inspectMcpServers]);
  const filteredInspectAgents = useMemo(() => {
    const q = componentSearch.trim().toLowerCase();
    if (!q) return inspectAgents;
    return inspectAgents.filter((agent) =>
      `${agent.name} ${agent.kind ?? ''} ${agent.description ?? ''}`.toLowerCase().includes(q),
    );
  }, [componentSearch, inspectAgents]);

  const inspectSkillsPagination = usePagination(
    filteredInspectSkills,
    10,
    `${inspectPluginName ?? ''}|skills|${componentSearch.trim().toLowerCase()}`,
  );
  const inspectMcpPagination = usePagination(
    filteredInspectMcp,
    10,
    `${inspectPluginName ?? ''}|mcp|${componentSearch.trim().toLowerCase()}`,
  );
  const inspectAgentsPagination = usePagination(
    filteredInspectAgents,
    10,
    `${inspectPluginName ?? ''}|agents|${componentSearch.trim().toLowerCase()}`,
  );

  const openComponentsInspector = (plugin: VeaselPluginCatalogEntry) => {
    const skillsList = Array.isArray(plugin.skills) ? plugin.skills : [];
    const mcpList = Array.isArray(plugin.mcp_servers) ? plugin.mcp_servers : [];
    const agentsList = Array.isArray(plugin.agents) ? plugin.agents : [];
    setInspectPluginName(plugin.name);
    setComponentSearch('');
    if (skillsList.length > 0) setComponentTab('skills');
    else if (mcpList.length > 0) setComponentTab('mcp');
    else if (agentsList.length > 0) setComponentTab('agents');
    else setComponentTab('skills');
  };

  const openInstallReview = (entry: VeaselLibraryEntry, update = false) => {
    installMutation.reset();
    setAllowCommunity(false);
    setAcceptDangerous(false);
    setReviewEntry({ entry, update });
  };

  const openEditScope = (link: VeaselPluginLink) => {
    updateScopeMutation.reset();
    setEditScopeError(null);
    const kind = normalizeScopeKind(link.scope?.scope);
    setEditScopeLink(link);
    setEditScope(kind);
    setEditGroupIds((Array.isArray(link.scope?.group_ids) ? link.scope.group_ids : []).join(', '));
    setEditProjectIds((Array.isArray(link.scope?.project_ids) ? link.scope.project_ids : []).join(', '));
    setEditRequireSocial(Boolean(link.scope?.require_social_enabled || kind === 'social'));
  };

  const refreshAll = () => {
    void libraryQuery.refetch();
    void linksQuery.refetch();
    void pluginsQuery.refetch();
    void componentsQuery.refetch();
    void extensionsQuery.refetch();
    void extHostQuery.refetch();
  };

  const handleExtCommandSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!extCommandInput.trim()) return;
    executeExtCommandMutation.mutate();
  };

  const extCatalog = extensionsQuery.data;
  const hostStatus = extHostQuery.data ?? extCatalog?.host_status;
  const extensionsList = useMemo(
    () => (Array.isArray(extCatalog?.extensions) ? extCatalog.extensions : []),
    [extCatalog?.extensions],
  );
  const hostCommands = Array.isArray(hostStatus?.commands) ? hostStatus.commands : [];
  const activatedExtIds = useMemo(
    () =>
      new Set(
        Array.isArray(hostStatus?.activated_ids)
          ? hostStatus.activated_ids
          : Array.isArray(extCatalog?.activated_ids)
            ? extCatalog.activated_ids
            : [],
      ),
    [extCatalog?.activated_ids, hostStatus?.activated_ids],
  );

  const filteredExtensions = useMemo(() => {
    const q = extSearch.trim().toLowerCase();
    return extensionsList.filter((ext) => {
      const isActive = activatedExtIds.has(ext.id);
      if (extStatusFilter === 'activated' && !isActive) return false;
      if (extStatusFilter === 'inactive' && isActive) return false;
      if (!q) return true;
      const haystack = `${ext.display_name ?? ''} ${ext.name ?? ''} ${ext.id} ${ext.description ?? ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [activatedExtIds, extSearch, extStatusFilter, extensionsList]);
  const extensionsPagination = usePagination(
    filteredExtensions,
    6,
    JSON.stringify([extSearch.trim().toLowerCase(), extStatusFilter]),
  );

  const reviewNeedsCommunityOptIn = Boolean(
    reviewEntry && (reviewEntry.entry.opt_in_required || reviewEntry.entry.trust === 'community'),
  );
  const reviewHasDangerous = Boolean(reviewEntry && hasDangerousPermissions(reviewEntry.entry.permissions_summary));
  const reviewCanConfirm =
    Boolean(reviewEntry?.entry.installable) &&
    (!reviewNeedsCommunityOptIn || allowCommunity) &&
    (!reviewHasDangerous || acceptDangerous) &&
    !installMutation.isPending;

  return (
    <>
      <PageHeader
        eyebrow="Library"
        title="Plugin Library"
        lede="Curated Agent Plugins from the Veasel catalog, provenance-checked before installation, alongside operator-linked packages and active runtime plugins."
        actions={
          <ButtonRow>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                addLinkMutation.reset();
                setLinkFormError(null);
                setLinkScope('global');
                setLinkGroupIds('');
                setLinkProjectIds('');
                setLinkRequireSocial(false);
                setLinkDialogOpen(true);
              }}
            >
              Link local plugin
            </Button>
            <Button size="sm" onClick={refreshAll}>
              Refresh catalog
            </Button>
          </ButtonRow>
        }
      />

      <Stack>
        <div className={styles.filterGroup} role="group" aria-label="Library sections">
          {(
            [
              ['catalog', `Curated catalog${entries.length > 0 ? ` (${entries.length})` : ''}`],
              ['links', `Managed links${links.length > 0 ? ` (${links.length})` : ''}`],
              ['active', `Runtime & components${plugins.length > 0 ? ` (${plugins.length})` : ''}`],
              ['extensions', `Extension host${extensionsList.length > 0 ? ` (${extensionsList.length})` : ''}`],
              ['all', 'All sections'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={styles.filterButton}
              aria-pressed={activePanel === key}
              onClick={() => setActivePanel(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {showPanel('catalog') ? (
          <>
            <div className={styles.toolbar}>
              <Field
                label="Filter catalog"
                hint="Search by plugin id, display name, trust tier, or declared permissions."
              >
                {(control) => (
                  <TextInput
                    {...control}
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search curated plugins…"
                    autoComplete="off"
                  />
                )}
              </Field>
              <div className={styles.filterGroup} role="group" aria-label="Catalog availability filter">
                {(
                  [
                    ['all', `All (${entries.length})`],
                    ['installable', `Installable (${entries.filter((entry) => entry.installable).length})`],
                    [
                      'installed',
                      `Installed (${entries.filter((entry) => entry.installed || linksByName.has(entry.id)).length})`,
                    ],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={styles.filterButton}
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <Panel
              title="Curated plugin catalog"
              meta={
                libraryQuery.data
                  ? `${libraryQuery.data.name || 'library'} · ${filteredEntries.length} of ${entries.length} plugins`
                  : 'GET /v1/plugins/library'
              }
            >
              {bridge === null || libraryQuery.isPending ? (
                <div className={styles.catalogGrid}>
                  <Skeleton variant="card" label="Loading plugin library catalog…" />
                  <Skeleton variant="card" />
                  <Skeleton variant="card" />
                </div>
              ) : null}
              {libraryQuery.isError ? (
                <div className={styles.connectionState}>
                  <ErrorState
                    title="Plugin library catalog is unavailable"
                    error={libraryQuery.error}
                    guidance="Configure VEASEL_CATALOG_PATH or bundle catalog.json with the Veasel backend, then retry. Managed local plugin links below remain available."
                    onRetry={() => void libraryQuery.refetch()}
                    retryLabel="Retry catalog"
                  />
                </div>
              ) : null}
              {libraryQuery.data && entries.length === 0 ? (
                <EmptyState icon="library" title="No plugins are listed in the Library catalog.">
                  The configured catalog contains zero entries. Link a local plugin directory if you want to load one
                  manually.
                </EmptyState>
              ) : null}
              {libraryQuery.data && entries.length > 0 && filteredEntries.length === 0 ? (
                <EmptyState icon="search" title="No catalog plugins match the current filter.">
                  Clear the search query or switch back to All to inspect every entry.
                </EmptyState>
              ) : null}
              {libraryQuery.data && filteredEntries.length > 0 ? (
                <>
                  <div className={styles.catalogGrid}>
                    {catalogPagination.pageItems.map((entry) => {
                      const link = linksByName.get(entry.id);
                      const plugin = pluginsByName.get(entry.id);
                      const displayName = link?.display_name || plugin?.veasel_extension?.display_name || entry.id;
                      const description = link?.description || plugin?.description || '';
                      const isInstalled = entry.installed || Boolean(link);
                      const trust = trustBadge(entry.trust);
                      const provenance = provenanceBadge(entry);
                      const permissions = parsePermissionsSummary(entry.permissions_summary);

                      return (
                        <article
                          key={entry.id}
                          className={styles.card}
                          data-installed={isInstalled || undefined}
                          data-blocked={!entry.installable || undefined}
                        >
                          <header className={styles.cardHeader}>
                            <div className={styles.cardHeading}>
                              <h3 className={styles.cardTitle}>{displayName}</h3>
                              <p className={styles.cardSubtitle}>
                                <Mono>{entry.id}</Mono>
                                <span>v{entry.version || '0.0.0'}</span>
                                {entry.license ? <span>{entry.license}</span> : null}
                              </p>
                            </div>
                            <StatusBadge
                              tone={isInstalled ? 'ok' : 'idle'}
                              label={isInstalled ? (link ? 'Installed · Linked' : 'Installed') : 'Not installed'}
                            />
                          </header>

                          <div className={styles.badges}>
                            <StatusBadge tone={trust.tone} label={trust.label} />
                            <StatusBadge tone={provenance.tone} label={provenance.label} />
                            {entry.opt_in_required ? <StatusBadge tone="warn" label="Opt-in required" /> : null}
                          </div>

                          {description ? (
                            <p className={styles.description}>{description}</p>
                          ) : (
                            <p className={styles.descriptionMuted}>
                              Catalog metadata only: manifest description is read from plugin.json once installed or
                              linked.
                            </p>
                          )}

                          {permissions.length > 0 ? (
                            <div className={styles.permissions} aria-label={`Declared permissions for ${entry.id}`}>
                              {permissions.map((perm) => (
                                <span
                                  key={perm.key}
                                  className={styles.permChip}
                                  data-elevated={perm.elevated || undefined}
                                >
                                  {perm.key}={perm.value}
                                </span>
                              ))}
                            </div>
                          ) : null}

                          <KeyValue
                            items={[
                              { label: 'Review status', value: entry.review || 'Unknown' },
                              {
                                label: 'Provenance',
                                value:
                                  entry.review_provenance_valid === true
                                    ? 'Valid and pinned'
                                    : entry.review_provenance_valid === false
                                      ? 'Missing or mismatched'
                                      : 'Not reported by backend',
                              },
                              ...(link
                                ? [
                                    {
                                      label: 'Components',
                                      value: `${link.skill_count} ${link.skill_count === 1 ? 'skill' : 'skills'} · ${link.mcp_server_count} MCP ${link.mcp_server_count === 1 ? 'server' : 'servers'}${(link.agent_count ?? 0) > 0 ? ` · ${link.agent_count} ${link.agent_count === 1 ? 'agent' : 'agents'}` : ''}`,
                                    },
                                  ]
                                : []),
                            ]}
                          />

                          {!entry.installable && entry.installable_reason ? (
                            <p className={styles.blockedReason}>Blocked: {entry.installable_reason}</p>
                          ) : null}

                          <footer className={styles.cardFooter}>
                            {isInstalled ? (
                              <ButtonRow>
                                {entry.installable ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => openInstallReview(entry, true)}
                                    busy={installMutation.isPending && installMutation.variables?.id === entry.id}
                                  >
                                    Update
                                  </Button>
                                ) : null}
                                <ConfirmAction
                                  label="Uninstall"
                                  size="sm"
                                  variant="danger"
                                  title={`Uninstall ${entry.id}?`}
                                  description="Removes the managed plugin symlink and registry entry. Preserves PLUGIN_DATA on disk and never deletes non-link directories."
                                  confirmLabel="Uninstall plugin"
                                  busy={removeLibraryMutation.isPending && removeLibraryMutation.variables === entry.id}
                                  onConfirm={() => removeLibraryMutation.mutate(entry.id)}
                                />
                              </ButtonRow>
                            ) : entry.installable ? (
                              <Button
                                size="sm"
                                variant="primary"
                                onClick={() => openInstallReview(entry, false)}
                                busy={installMutation.isPending && installMutation.variables?.id === entry.id}
                              >
                                Install
                              </Button>
                            ) : (
                              <Button size="sm" variant="secondary" disabled>
                                Install unavailable
                              </Button>
                            )}
                          </footer>
                        </article>
                      );
                    })}
                  </div>
                  <Pagination pagination={catalogPagination} label="Curated plugin catalog" itemName="plugin" />
                </>
              ) : null}
              {removeLibraryMutation.isError ? (
                <p className={styles.reviewNotice} role="alert">
                  {removeLibraryMutation.error.message}
                </p>
              ) : null}
            </Panel>
          </>
        ) : null}

        {showPanel('links') || showPanel('active') ? (
          <div className={styles.bottomGrid}>
            {showPanel('links') ? (
              <Panel
                title="Managed plugin links"
                meta={linksQuery.data ? `${links.length} linked packages` : 'GET /v1/plugins/links'}
              >
                {bridge === null || linksQuery.isPending ? (
                  <Stack>
                    <Skeleton variant="row" label="Reading managed plugin links…" />
                    <Skeleton variant="row" />
                  </Stack>
                ) : null}
                {linksQuery.isError ? (
                  <div className={styles.connectionState}>
                    <ErrorState
                      title="Managed plugin links could not be read"
                      error={linksQuery.error}
                      onRetry={() => void linksQuery.refetch()}
                      retryLabel="Retry links"
                    />
                  </div>
                ) : null}
                {linksQuery.data ? (
                  <>
                    {links.length === 0 ? (
                      <EmptyState icon="library" title="No operator-linked plugins yet.">
                        Install a plugin from the curated catalog above or link a local Agent Plugin directory.
                      </EmptyState>
                    ) : (
                      <>
                        <div className={styles.panelFilterRow}>
                          <TextInput
                            type="search"
                            aria-label="Search managed plugin links"
                            placeholder="Search linked plugins or paths..."
                            value={linksSearch}
                            onChange={(event) => setLinksSearch(event.target.value)}
                          />
                          <Select
                            aria-label="Filter managed links by scope"
                            value={linksScopeFilter}
                            onChange={(event) => setLinksScopeFilter(event.target.value as 'all' | PluginScopeKind)}
                          >
                            <option value="all">All scopes</option>
                            <option value="global">Global</option>
                            <option value="group">Group</option>
                            <option value="project">Project</option>
                            <option value="social">Social only</option>
                          </Select>
                        </div>
                        {filteredLinks.length === 0 ? (
                          <EmptyState icon="search" title="No managed links match the current filter." />
                        ) : (
                          <>
                            <Table caption="Symlinked Agent Plugin packages registered with Veasel">
                              <thead>
                                <tr>
                                  <th scope="col">Plugin</th>
                                  <th scope="col">Components</th>
                                  <th scope="col">Package path</th>
                                  <th scope="col">Action</th>
                                </tr>
                              </thead>
                              <tbody>
                                {linksPagination.pageItems.map((link) => {
                                  const badge = scopeBadge(link.scope);
                                  const skillCount = link.skill_count ?? 0;
                                  const mcpCount = link.mcp_server_count ?? 0;
                                  return (
                                    <tr key={link.name}>
                                      <th scope="row" className={styles.tableCellTop}>
                                        <PluginSummaryCell
                                          name={link.display_name || link.name}
                                          version={link.version}
                                          description={link.description}
                                        />
                                        <div className={styles.badges}>
                                          <StatusBadge tone={badge.tone} label={badge.label} />
                                        </div>
                                      </th>
                                      <td className={styles.tableCellTop}>
                                        {skillCount} {skillCount === 1 ? 'skill' : 'skills'} · {mcpCount} MCP
                                        {(link.agent_count ?? 0) > 0
                                          ? ` · ${link.agent_count} ${link.agent_count === 1 ? 'agent' : 'agents'}`
                                          : ''}
                                      </td>
                                      <td className={`${styles.tableCellTop} ${styles.packagePathCell}`}>
                                        <Mono className={styles.packagePath}>{link.path}</Mono>
                                      </td>
                                      <td className={`${styles.tableCellTop} ${styles.actionCell}`}>
                                        <ButtonRow>
                                          <Button size="sm" variant="secondary" onClick={() => openEditScope(link)}>
                                            Edit scope
                                          </Button>
                                          <ConfirmAction
                                            label="Unlink"
                                            size="sm"
                                            variant="danger"
                                            title={`Unlink ${link.name}?`}
                                            description="Removes the managed symlink from the plugin directory. The source folder on disk and any PLUGIN_DATA remain untouched."
                                            confirmLabel="Unlink plugin"
                                            busy={
                                              removeLinkMutation.isPending && removeLinkMutation.variables === link.name
                                            }
                                            onConfirm={() => removeLinkMutation.mutate(link.name)}
                                          />
                                        </ButtonRow>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </Table>
                            <Pagination pagination={linksPagination} label="Managed plugin links" itemName="link" />
                          </>
                        )}
                      </>
                    )}
                    {linkDiagnostics.length > 0 ? (
                      <details className={styles.diagnostics}>
                        <summary>{linkDiagnostics.length} link diagnostics</summary>
                        <ul>
                          {linkDiagnostics.map((diag, index) => (
                            <li key={`${diag.component}-${index}`}>
                              <Mono>{diag.component}</Mono>: {diag.message}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                    {removeLinkMutation.isError ? (
                      <p className={styles.reviewNotice} role="alert">
                        {removeLinkMutation.error.message}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </Panel>
            ) : null}

            {showPanel('active') ? (
              <Panel
                title="Active runtime plugins"
                meta={pluginsQuery.data ? `${plugins.length} discovered` : context.workspace || 'GET /v1/plugins'}
              >
                {bridge === null || pluginsQuery.isPending ? (
                  <Stack>
                    <Skeleton variant="row" label="Inspecting runtime plugins…" />
                    <Skeleton variant="row" />
                  </Stack>
                ) : null}
                {pluginsQuery.isError ? (
                  <div className={styles.connectionState}>
                    <ErrorState
                      title="Active plugins could not be inspected"
                      error={pluginsQuery.error}
                      onRetry={() => void pluginsQuery.refetch()}
                      retryLabel="Retry discovery"
                    />
                  </div>
                ) : null}
                {pluginsQuery.data ? (
                  <>
                    {plugins.length === 0 ? (
                      <EmptyState icon="library" title="No active plugins discovered in the runtime." />
                    ) : (
                      <>
                        <div className={styles.panelFilterRow}>
                          <TextInput
                            type="search"
                            aria-label="Search active runtime plugins"
                            placeholder="Search active plugins..."
                            value={pluginsSearch}
                            onChange={(event) => setPluginsSearch(event.target.value)}
                          />
                          <Select
                            aria-label="Filter active plugins by origin"
                            value={pluginsOriginFilter}
                            onChange={(event) => setPluginsOriginFilter(event.target.value)}
                          >
                            <option value="all">All origins</option>
                            {pluginOrigins.map((origin) => (
                              <option key={origin} value={origin}>
                                {origin}
                              </option>
                            ))}
                          </Select>
                        </div>
                        {filteredPlugins.length === 0 ? (
                          <EmptyState icon="search" title="No active plugins match the current filter." />
                        ) : (
                          <>
                            <Table caption="Discovered plugins and standalone skills exposed to sessions">
                              <thead>
                                <tr>
                                  <th scope="col">Plugin</th>
                                  <th scope="col">Origin</th>
                                  <th scope="col">Capabilities</th>
                                </tr>
                              </thead>
                              <tbody>
                                {pluginsPagination.pageItems.map((plugin) => {
                                  const skills = Array.isArray(plugin.skills) ? plugin.skills : [];
                                  const mcpServers = Array.isArray(plugin.mcp_servers) ? plugin.mcp_servers : [];
                                  const agents = Array.isArray(plugin.agents) ? plugin.agents : [];
                                  const activeBadge = plugin.scope ? scopeBadge(plugin.scope) : null;
                                  const totalComponents = skills.length + mcpServers.length + agents.length;
                                  return (
                                    <tr key={`${plugin.origin ?? 'dir'}:${plugin.name}`}>
                                      <th scope="row" className={styles.tableCellTop}>
                                        <PluginSummaryCell
                                          name={plugin.veasel_extension?.display_name || plugin.name}
                                          version={plugin.version}
                                          description={plugin.description}
                                        />
                                      </th>
                                      <td className={styles.tableCellTop}>
                                        <div className={styles.badges}>
                                          <StatusBadge tone="idle" label={plugin.origin || 'plugin-dir'} />
                                          {activeBadge ? (
                                            <StatusBadge tone={activeBadge.tone} label={activeBadge.label} />
                                          ) : null}
                                        </div>
                                      </td>
                                      <td className={styles.tableCellTop}>
                                        <span>
                                          {skills.length} {skills.length === 1 ? 'skill' : 'skills'} ·{' '}
                                          {mcpServers.length} MCP
                                          {agents.length > 0
                                            ? ` · ${agents.length} ${agents.length === 1 ? 'agent' : 'agents'}`
                                            : ''}
                                        </span>
                                        {totalComponents > 0 ? (
                                          <div className={styles.componentDetails}>
                                            <Button
                                              size="sm"
                                              variant="secondary"
                                              onClick={() => openComponentsInspector(plugin)}
                                            >
                                              Inspect components
                                            </Button>
                                          </div>
                                        ) : null}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </Table>
                            <Pagination
                              pagination={pluginsPagination}
                              label="Active runtime plugins"
                              itemName="plugin"
                            />
                          </>
                        )}
                      </>
                    )}
                    {pluginDiagnostics.length > 0 ? (
                      <details className={styles.diagnostics}>
                        <summary>{pluginDiagnostics.length} discovery diagnostics</summary>
                        <ul>
                          {pluginDiagnostics.map((diag, index) => (
                            <li key={`${diag.component}-${index}`}>
                              <Mono>{diag.component}</Mono>: {diag.message}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                    {toggleComponentMutation.isError ? (
                      <p className={styles.reviewNotice} role="alert">
                        {toggleComponentMutation.error.message}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </Panel>
            ) : null}
          </div>
        ) : null}

        {showPanel('extensions') ? (
          <Panel
            title="Extension Host & Extensions"
            meta={
              hostStatus
                ? `runtime: ${hostStatus.runtime || hostStatus.runtime_mode || 'auto'} · state: ${hostStatus.state || 'idle'} · ${extensionsList.length} extensions`
                : 'GET /v1/extensions & /v1/extensions/host'
            }
            actions={
              <ButtonRow>
                <Button
                  size="sm"
                  variant="secondary"
                  busy={restartHostMutation.isPending}
                  onClick={() => restartHostMutation.mutate()}
                >
                  Restart Host
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  busy={stopHostMutation.isPending}
                  onClick={() => stopHostMutation.mutate()}
                >
                  Stop Host
                </Button>
              </ButtonRow>
            }
          >
            <Stack>
              {extActionResult ? (
                <p className={styles.description} role="status">
                  {extActionResult}
                </p>
              ) : null}
              {extActionError ? (
                <p className={styles.reviewNotice} role="alert">
                  {extActionError}
                </p>
              ) : null}

              {hostStatus ? (
                <KeyValue
                  items={[
                    { label: 'State', value: hostStatus.state || 'stopped' },
                    {
                      label: 'Runtime',
                      value: `${hostStatus.runtime || 'none'} (${hostStatus.runtime_mode || 'auto'})`,
                    },
                    { label: 'PID', value: hostStatus.pid ? String(hostStatus.pid) : 'Not running' },
                    { label: 'Loaded', value: String(hostStatus.loaded_count ?? extensionsList.length) },
                    { label: 'Activated', value: String(activatedExtIds.size) },
                    { label: 'Commands', value: String(hostCommands.length) },
                  ]}
                />
              ) : extensionsQuery.isPending ? (
                <Skeleton variant="row" label="Loading extension host status..." />
              ) : null}

              {extensionsList.length > 0 ? (
                <>
                  <div className={styles.panelFilterRow}>
                    <TextInput
                      type="search"
                      aria-label="Search IDE extensions"
                      placeholder="Search extensions by name, id, or description..."
                      value={extSearch}
                      onChange={(event) => setExtSearch(event.target.value)}
                    />
                    <Select
                      aria-label="Filter extensions by activation status"
                      value={extStatusFilter}
                      onChange={(event) => setExtStatusFilter(event.target.value as 'all' | 'activated' | 'inactive')}
                    >
                      <option value="all">All statuses</option>
                      <option value="activated">Activated</option>
                      <option value="inactive">Inactive</option>
                    </Select>
                  </div>
                  {filteredExtensions.length === 0 ? (
                    <EmptyState icon="search" title="No extensions match the current filter." />
                  ) : (
                    <>
                      <div className={styles.extGrid}>
                        {extensionsPagination.pageItems.map((ext) => {
                          const isActive = activatedExtIds.has(ext.id);
                          return (
                            <article key={ext.id} className={styles.card}>
                              <header className={styles.cardHeader}>
                                <div className={styles.cardHeading}>
                                  <h3 className={styles.cardTitle}>{ext.display_name || ext.name || ext.id}</h3>
                                  <p className={styles.cardSubtitle}>
                                    <Mono>{ext.id}</Mono>
                                    <span>v{ext.version || '0.0.0'}</span>
                                  </p>
                                </div>
                                <StatusBadge
                                  tone={isActive ? 'ok' : 'idle'}
                                  label={isActive ? 'Activated' : 'Inactive'}
                                />
                              </header>
                              {ext.description ? <p className={styles.description}>{ext.description}</p> : null}
                              <footer className={styles.cardFooter}>
                                <Button
                                  size="sm"
                                  variant={isActive ? 'secondary' : 'primary'}
                                  busy={activateExtMutation.isPending && activateExtMutation.variables === ext.id}
                                  onClick={() => activateExtMutation.mutate(ext.id)}
                                >
                                  {isActive ? 'Re-activate' : 'Activate'}
                                </Button>
                              </footer>
                            </article>
                          );
                        })}
                      </div>
                      <Pagination pagination={extensionsPagination} label="IDE extensions" itemName="extension" />
                    </>
                  )}
                </>
              ) : extensionsQuery.isSuccess ? (
                <EmptyState icon="library" title="No IDE extensions discovered." />
              ) : null}

              <form className={styles.extCommandForm} onSubmit={handleExtCommandSubmit}>
                <Field label="Execute extension command">
                  {(control) => (
                    <>
                      <TextInput
                        {...control}
                        mono
                        list="extension-host-commands"
                        value={extCommandInput}
                        placeholder={hostCommands[0]?.command ?? 'extension.commandId'}
                        onChange={(event) => setExtCommandInput(event.target.value)}
                      />
                      <datalist id="extension-host-commands">
                        {hostCommands.map((cmd) => (
                          <option key={cmd.command} value={cmd.command} />
                        ))}
                      </datalist>
                    </>
                  )}
                </Field>
                <Field label="Args (JSON array)">
                  {(control) => (
                    <TextInput
                      {...control}
                      mono
                      value={extCommandArgs}
                      placeholder="[]"
                      onChange={(event) => setExtCommandArgs(event.target.value)}
                    />
                  )}
                </Field>
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={!extCommandInput.trim()}
                  busy={executeExtCommandMutation.isPending}
                >
                  Execute Command
                </Button>
              </form>
            </Stack>
          </Panel>
        ) : null}

        <p className={styles.footnote}>
          External Library packages are pinned to an exact commit SHA and verified against review provenance by the
          Veasel backend before linking. Unapproved or revoked entries remain read-only.
        </p>
      </Stack>

      <Dialog
        open={inspectPlugin !== null}
        onClose={() => setInspectPluginName(null)}
        title={
          inspectPlugin
            ? `Components: ${inspectPlugin.veasel_extension?.display_name || inspectPlugin.name}`
            : 'Plugin components'
        }
        description="Search, filter, and toggle individual skills, MCP servers, and agents exposed by this plugin."
        size="wide"
        footer={
          <Button size="sm" variant="ghost" onClick={() => setInspectPluginName(null)}>
            Close
          </Button>
        }
      >
        {inspectPlugin ? (
          <Stack>
            <div className={styles.filterGroup} role="tablist" aria-label="Component types">
              <button
                type="button"
                role="tab"
                className={styles.filterButton}
                aria-selected={componentTab === 'skills'}
                onClick={() => setComponentTab('skills')}
              >
                Skills ({inspectSkills.length})
              </button>
              <button
                type="button"
                role="tab"
                className={styles.filterButton}
                aria-selected={componentTab === 'mcp'}
                onClick={() => setComponentTab('mcp')}
              >
                MCP ({inspectMcpServers.length})
              </button>
              <button
                type="button"
                role="tab"
                className={styles.filterButton}
                aria-selected={componentTab === 'agents'}
                onClick={() => setComponentTab('agents')}
              >
                Agents ({inspectAgents.length})
              </button>
            </div>

            <TextInput
              type="search"
              aria-label="Search plugin components"
              placeholder={`Search ${componentTab}...`}
              value={componentSearch}
              onChange={(event) => setComponentSearch(event.target.value)}
            />

            {componentTab === 'skills' ? (
              filteredInspectSkills.length === 0 ? (
                <EmptyState title="No skills match your search." />
              ) : (
                <>
                  <ul className={styles.componentList}>
                    {inspectSkillsPagination.pageItems.map((skill) => {
                      const enabled = isComponentEnabled(inspectPlugin.name, 'skill', skill.name);
                      return (
                        <li key={`skill:${skill.name}`} className={styles.componentRow}>
                          <span>
                            skill <Mono>{skill.name}</Mono>
                            {skill.description ? `: ${skill.description}` : ''}
                          </span>
                          <Button
                            role="switch"
                            size="sm"
                            variant={enabled ? 'secondary' : 'ghost'}
                            aria-checked={enabled}
                            aria-label={`Toggle skill ${inspectPlugin.name}/${skill.name}`}
                            disabled={toggleComponentMutation.isPending}
                            onClick={() =>
                              toggleComponentMutation.mutate({
                                plugin: inspectPlugin.name,
                                kind: 'skill',
                                name: skill.name,
                                enabled: !enabled,
                              })
                            }
                          >
                            {enabled ? 'Enabled' : 'Disabled'}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                  <Pagination pagination={inspectSkillsPagination} label="Plugin skills" itemName="skill" compact />
                </>
              )
            ) : null}

            {componentTab === 'mcp' ? (
              filteredInspectMcp.length === 0 ? (
                <EmptyState title="No MCP servers match your search." />
              ) : (
                <>
                  <ul className={styles.componentList}>
                    {inspectMcpPagination.pageItems.map((mcp) => {
                      const enabled = isComponentEnabled(inspectPlugin.name, 'mcp', mcp.name);
                      return (
                        <li key={`mcp:${mcp.name}`} className={styles.componentRow}>
                          <span>
                            mcp <Mono>{mcp.name}</Mono> ({mcp.transport})
                          </span>
                          <Button
                            role="switch"
                            size="sm"
                            variant={enabled ? 'secondary' : 'ghost'}
                            aria-checked={enabled}
                            aria-label={`Toggle MCP ${inspectPlugin.name}/${mcp.name}`}
                            disabled={toggleComponentMutation.isPending}
                            onClick={() =>
                              toggleComponentMutation.mutate({
                                plugin: inspectPlugin.name,
                                kind: 'mcp',
                                name: mcp.name,
                                enabled: !enabled,
                              })
                            }
                          >
                            {enabled ? 'Enabled' : 'Disabled'}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                  <Pagination pagination={inspectMcpPagination} label="Plugin MCP servers" itemName="server" compact />
                </>
              )
            ) : null}

            {componentTab === 'agents' ? (
              filteredInspectAgents.length === 0 ? (
                <EmptyState title="No agents match your search." />
              ) : (
                <>
                  <ul className={styles.componentList}>
                    {inspectAgentsPagination.pageItems.map((agent) => {
                      const enabled = isComponentEnabled(inspectPlugin.name, 'agent', agent.name);
                      return (
                        <li key={`agent:${agent.name}`} className={styles.componentRow}>
                          <span>
                            agent <Mono>{agent.name}</Mono>
                            {agent.kind ? ` [${agent.kind}]` : ''}
                            {agent.description ? `: ${agent.description}` : ''}
                          </span>
                          <Button
                            role="switch"
                            size="sm"
                            variant={enabled ? 'secondary' : 'ghost'}
                            aria-checked={enabled}
                            aria-label={`Toggle agent ${inspectPlugin.name}/${agent.name}`}
                            disabled={toggleComponentMutation.isPending}
                            onClick={() =>
                              toggleComponentMutation.mutate({
                                plugin: inspectPlugin.name,
                                kind: 'agent',
                                name: agent.name,
                                enabled: !enabled,
                              })
                            }
                          >
                            {enabled ? 'Enabled' : 'Disabled'}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                  <Pagination pagination={inspectAgentsPagination} label="Plugin agents" itemName="agent" compact />
                </>
              )
            ) : null}
          </Stack>
        ) : null}
      </Dialog>

      <Dialog
        open={reviewEntry !== null}
        closeDisabled={installMutation.isPending}
        onClose={() => {
          if (installMutation.isPending) return;
          setReviewEntry(null);
          installMutation.reset();
        }}
        title={
          reviewEntry
            ? `${reviewEntry.update ? 'Update' : 'Install'} ${reviewEntry.entry.id}?`
            : 'Review plugin installation'
        }
        description="The Veasel backend verifies review provenance and commit pinning before linking the package into your plugin directory."
        footer={
          <ButtonRow>
            <Button disabled={installMutation.isPending} onClick={() => setReviewEntry(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!reviewCanConfirm}
              busy={installMutation.isPending}
              busyLabel={reviewEntry?.update ? 'Updating…' : 'Installing…'}
              onClick={() => {
                if (!reviewEntry) return;
                installMutation.mutate({
                  id: reviewEntry.entry.id,
                  allow_community: allowCommunity,
                  accept_dangerous: acceptDangerous,
                  update: reviewEntry.update,
                });
              }}
            >
              {reviewEntry?.update ? 'Confirm update' : 'Confirm install'}
            </Button>
          </ButtonRow>
        }
      >
        {reviewEntry ? (
          <>
            <KeyValue
              items={[
                { label: 'Plugin', value: <Mono>{reviewEntry.entry.id}</Mono> },
                { label: 'Version', value: reviewEntry.entry.version || 'Unknown' },
                { label: 'Trust tier', value: reviewEntry.entry.trust },
                { label: 'Review', value: reviewEntry.entry.review },
                {
                  label: 'Provenance',
                  value:
                    reviewEntry.entry.review_provenance_valid === true
                      ? 'Valid and pinned'
                      : reviewEntry.entry.review_provenance_valid === false
                        ? 'Missing or mismatched'
                        : 'Not reported',
                },
                { label: 'Permissions', value: <Mono>{reviewEntry.entry.permissions_summary || 'none'}</Mono> },
              ]}
            />
            {reviewNeedsCommunityOptIn ? (
              <label className={styles.checkboxRow}>
                <input
                  type="checkbox"
                  checked={allowCommunity}
                  onChange={(event) => setAllowCommunity(event.target.checked)}
                />
                <span>I opt in to installing this community plugin (`allow_community`).</span>
              </label>
            ) : null}
            {reviewHasDangerous ? (
              <label className={styles.checkboxRow}>
                <input
                  type="checkbox"
                  checked={acceptDangerous}
                  onChange={(event) => setAcceptDangerous(event.target.checked)}
                />
                <span>I acknowledge the declared dangerous permissions (`accept_dangerous`).</span>
              </label>
            ) : null}
            {installMutation.isError ? (
              <p className={styles.reviewNotice} role="alert">
                {installMutation.error.message}
              </p>
            ) : null}
          </>
        ) : null}
      </Dialog>

      <Dialog
        open={linkDialogOpen}
        closeDisabled={addLinkMutation.isPending}
        onClose={() => {
          if (addLinkMutation.isPending) return;
          setLinkDialogOpen(false);
          setLinkFormError(null);
          addLinkMutation.reset();
        }}
        title="Link a local Agent Plugin"
        description="Creates a managed symlink to an existing local Agent Plugin directory outside Veasel's plugin root without copying files."
        footer={
          <ButtonRow>
            <Button disabled={addLinkMutation.isPending} onClick={() => setLinkDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!linkPath.trim() || addLinkMutation.isPending}
              busy={addLinkMutation.isPending}
              busyLabel="Linking…"
              onClick={() => {
                setLinkFormError(null);
                if (linkScope === 'global' && !linkRequireSocial) {
                  addLinkMutation.mutate({ path: linkPath.trim(), replace: linkReplace });
                  return;
                }
                const payload = buildScopePayload(linkScope, linkGroupIds, linkProjectIds, linkRequireSocial);
                const validationError = validateScopeForm(linkScope, payload);
                if (validationError) {
                  setLinkFormError(validationError);
                  return;
                }
                addLinkMutation.mutate({ path: linkPath.trim(), replace: linkReplace, scope: payload });
              }}
            >
              Link package
            </Button>
          </ButtonRow>
        }
      >
        <Field label="Absolute package path" hint="Must point to a directory containing a valid plugin.json.">
          {(control) => (
            <TextInput
              {...control}
              mono
              value={linkPath}
              onChange={(event) => setLinkPath(event.target.value)}
              placeholder="/home/user/plugins/my-plugin"
              autoComplete="off"
            />
          )}
        </Field>
        <label className={styles.checkboxRow}>
          <input type="checkbox" checked={linkReplace} onChange={(event) => setLinkReplace(event.target.checked)} />
          <span>Replace an existing managed link with the same plugin name.</span>
        </label>
        <Field label="Scope" hint="Controls which sessions and projects can discover this plugin.">
          {(control) => (
            <Select
              {...control}
              value={linkScope}
              onChange={(event) => {
                const next = normalizeScopeKind(event.target.value);
                setLinkScope(next);
                setLinkFormError(null);
                if (next === 'global') {
                  setLinkGroupIds('');
                  setLinkProjectIds('');
                  setLinkRequireSocial(false);
                } else if (next === 'group') {
                  setLinkProjectIds('');
                  if (linkScope === 'social') setLinkRequireSocial(false);
                } else if (next === 'project') {
                  setLinkGroupIds('');
                  if (linkScope === 'social') setLinkRequireSocial(false);
                } else if (next === 'social') {
                  setLinkRequireSocial(true);
                }
              }}
            >
              <option value="global">Global (all sessions)</option>
              <option value="group">Group (selected project groups)</option>
              <option value="project">Project (selected projects)</option>
              <option value="social">Social only (public social-enabled projects)</option>
            </Select>
          )}
        </Field>
        {linkScope === 'group' || linkScope === 'social' ? (
          <Field label="Group IDs" hint="Comma-separated project group slugs (for example: client-engineering).">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={linkGroupIds}
                onChange={(event) => setLinkGroupIds(event.target.value)}
                placeholder="client-engineering"
                autoComplete="off"
              />
            )}
          </Field>
        ) : null}
        {linkScope === 'project' || linkScope === 'social' ? (
          <Field label="Project IDs" hint="Comma-separated project slugs (for example: nanlabs).">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={linkProjectIds}
                onChange={(event) => setLinkProjectIds(event.target.value)}
                placeholder="nanlabs"
                autoComplete="off"
              />
            )}
          </Field>
        ) : null}
        {linkScope !== 'global' ? (
          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              checked={linkScope === 'social' ? true : linkRequireSocial}
              disabled={linkScope === 'social'}
              onChange={(event) => setLinkRequireSocial(event.target.checked)}
            />
            <span>Require public social-enabled project (`require_social_enabled`).</span>
          </label>
        ) : null}
        {linkFormError ? (
          <p className={styles.reviewNotice} role="alert">
            {linkFormError}
          </p>
        ) : null}
        {addLinkMutation.isError ? (
          <p className={styles.reviewNotice} role="alert">
            {addLinkMutation.error.message}
          </p>
        ) : null}
      </Dialog>

      <Dialog
        open={editScopeLink !== null}
        closeDisabled={updateScopeMutation.isPending}
        onClose={() => {
          if (updateScopeMutation.isPending) return;
          setEditScopeLink(null);
          setEditScopeError(null);
          updateScopeMutation.reset();
        }}
        title={editScopeLink ? `Edit scope for ${editScopeLink.name}` : 'Edit plugin scope'}
        description="Updates the persistent scoping rules for this linked plugin without re-submitting its filesystem path."
        footer={
          <ButtonRow>
            <Button disabled={updateScopeMutation.isPending} onClick={() => setEditScopeLink(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={!editScopeLink || updateScopeMutation.isPending}
              busy={updateScopeMutation.isPending}
              busyLabel="Saving…"
              onClick={() => {
                if (!editScopeLink) return;
                setEditScopeError(null);
                const payload = buildScopePayload(editScope, editGroupIds, editProjectIds, editRequireSocial);
                const validationError = validateScopeForm(editScope, payload);
                if (validationError) {
                  setEditScopeError(validationError);
                  return;
                }
                updateScopeMutation.mutate({ name: editScopeLink.name, scope: payload });
              }}
            >
              Save scope
            </Button>
          </ButtonRow>
        }
      >
        {editScopeLink ? (
          <>
            <Field label="Scope" hint="Controls which sessions and projects can discover this plugin.">
              {(control) => (
                <Select
                  {...control}
                  value={editScope}
                  onChange={(event) => {
                    const next = normalizeScopeKind(event.target.value);
                    setEditScope(next);
                    setEditScopeError(null);
                    if (next === 'global') {
                      setEditGroupIds('');
                      setEditProjectIds('');
                      setEditRequireSocial(false);
                    } else if (next === 'group') {
                      setEditProjectIds('');
                      if (editScope === 'social') setEditRequireSocial(false);
                    } else if (next === 'project') {
                      setEditGroupIds('');
                      if (editScope === 'social') setEditRequireSocial(false);
                    } else if (next === 'social') {
                      setEditRequireSocial(true);
                    }
                  }}
                >
                  <option value="global">Global (all sessions)</option>
                  <option value="group">Group (selected project groups)</option>
                  <option value="project">Project (selected projects)</option>
                  <option value="social">Social only (public social-enabled projects)</option>
                </Select>
              )}
            </Field>
            {editScope === 'group' || editScope === 'social' ? (
              <Field label="Group IDs" hint="Comma-separated project group slugs (for example: client-engineering).">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={editGroupIds}
                    onChange={(event) => setEditGroupIds(event.target.value)}
                    placeholder="client-engineering"
                    autoComplete="off"
                  />
                )}
              </Field>
            ) : null}
            {editScope === 'project' || editScope === 'social' ? (
              <Field label="Project IDs" hint="Comma-separated project slugs (for example: nanlabs).">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={editProjectIds}
                    onChange={(event) => setEditProjectIds(event.target.value)}
                    placeholder="nanlabs"
                    autoComplete="off"
                  />
                )}
              </Field>
            ) : null}
            {editScope !== 'global' ? (
              <label className={styles.checkboxRow}>
                <input
                  type="checkbox"
                  checked={editScope === 'social' ? true : editRequireSocial}
                  disabled={editScope === 'social'}
                  onChange={(event) => setEditRequireSocial(event.target.checked)}
                />
                <span>Require public social-enabled project (`require_social_enabled`).</span>
              </label>
            ) : null}
            {editScopeError ? (
              <p className={styles.reviewNotice} role="alert">
                {editScopeError}
              </p>
            ) : null}
            {updateScopeMutation.isError ? (
              <p className={styles.reviewNotice} role="alert">
                {updateScopeMutation.error.message}
              </p>
            ) : null}
          </>
        ) : null}
      </Dialog>
    </>
  );
}
