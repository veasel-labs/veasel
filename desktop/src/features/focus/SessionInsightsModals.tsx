import {
  QueryClient,
  QueryClientContext,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useContext, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useFocusBridge, useOptionalFocusStore } from '../../data/focus';
import { SHORTCUTS } from '../../shell/commands';
import type { FocusEvent, FocusOperationDetail, FocusOperationResult, FocusThread } from '../../types/focus';
import { Button, ConfirmAction, Dialog, Kbd, Pagination, StatusBadge, usePagination, type Tone } from '../../ui';
import { threadTitle } from './labels';
import { FOCUS_SLASH_COMMANDS, type FocusModalId } from './slashCommands';
import styles from './focusParity.module.css';

export const FOCUS_SHORTCUTS: ReadonlyArray<{ keys: readonly string[]; action: string }> = [
  { keys: ['Ctrl', 'E'], action: 'Export active Focus session (Markdown / JSON)' },
  { keys: ['Ctrl', 'R'], action: 'Jump to pending approval or Working tree review' },
  { keys: ['Esc'], action: 'Cancel running agent turn (or close innermost modal)' },
  { keys: ['Ctrl', 'Enter'], action: 'Send mid-run steering directive while turn runs' },
  { keys: ['Ctrl', 'F'], action: 'Find in active Focus conversation or diff' },
  { keys: ['Ctrl', 'B'], action: 'Toggle Focus sessions rail' },
  { keys: ['Ctrl', 'Shift', 'T'], action: 'Toggle Chat / integrated PTY terminal' },
  { keys: ['?'], action: 'Show shortcuts and slash commands (outside text or empty composer)' },
];

export function formatSessionExportMarkdown(thread: FocusThread, events: readonly FocusEvent[]): string {
  const lines: string[] = [
    `# ${threadTitle(thread)}`,
    '',
    `- Session ID: \`${thread.id}\``,
    `- Workspace: \`${thread.cwd}\``,
    `- Provider: \`${thread.provider}\``,
    `- Model: \`${thread.resolvedModel ?? thread.model ?? 'default'}\``,
    `- Permission mode: \`${thread.permissionMode}\``,
    `- Exported at: ${new Date().toISOString()}`,
    '',
    '---',
    '',
  ];
  for (const event of events) {
    if (event.type === 'user') {
      lines.push(`## Turn ${event.turn} - User`, '', event.text, '');
    } else if (event.type === 'assistant') {
      lines.push(`### Assistant`, '', event.text, '');
    } else if (event.type === 'tool.started') {
      lines.push(`- Tool \`${event.name}\`: ${event.title}`);
    } else if (event.type === 'tool.finished') {
      lines.push(`  - Result: ${event.ok ? 'ok' : 'failed'}${event.output ? ` (${event.output.slice(0, 160)})` : ''}`);
    } else if (event.type === 'notice') {
      lines.push(`> [${event.level}] ${event.text}`, '');
    } else if (event.type === 'turn.finished') {
      lines.push(`_Turn ended: ${event.outcome}${event.detail ? ` (${event.detail})` : ''}_`, '');
    }
  }
  return lines.join('\n');
}

export function formatSessionExportJson(thread: FocusThread, events: readonly FocusEvent[]): string {
  return JSON.stringify(
    {
      exported_at: new Date().toISOString(),
      thread,
      events,
    },
    null,
    2,
  );
}

export function triggerSessionExportDownload(
  thread: FocusThread,
  events: readonly FocusEvent[],
  format: 'md' | 'json',
): { filename: string; content: string } {
  const content =
    format === 'json' ? formatSessionExportJson(thread, events) : formatSessionExportMarkdown(thread, events);
  const safeTitle = (thread.title || thread.id)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const filename = `${safeTitle || 'veasel-session'}.${format}`;
  if (typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const blob = new Blob([content], {
      type: format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
  return { filename, content };
}

function statusTone(status: string): Tone {
  if (status === 'completed' || status === 'ok') return 'ok';
  if (status === 'running' || status === 'queued') return 'info';
  if (status === 'cancelling' || status === 'cancelled') return 'warn';
  if (status === 'failed' || status === 'error') return 'err';
  return 'idle';
}

function formatNum(value: number | undefined | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  return value.toLocaleString();
}

export interface SessionInsightsModalsProps {
  activeModal: FocusModalId | null;
  initialArg?: string;
  thread: FocusThread | null;
  events: readonly FocusEvent[];
  onClose: () => void;
  onSelectThread?: (id: string) => void;
  onOpenCommandPalette?: () => void;
}

const fallbackQueryClient = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});

export function SessionInsightsModals(props: SessionInsightsModalsProps) {
  const existingClient = useContext(QueryClientContext);
  if (!props.activeModal) return null;
  if (!existingClient) {
    return (
      <QueryClientProvider client={fallbackQueryClient}>
        <SessionInsightsModalsInner {...props} />
      </QueryClientProvider>
    );
  }
  return <SessionInsightsModalsInner {...props} />;
}

function SessionInsightsModalsInner({
  activeModal,
  initialArg,
  thread,
  events,
  onClose,
  onSelectThread,
  onOpenCommandPalette,
}: SessionInsightsModalsProps) {
  const bridge = useFocusBridge();
  const focusStore = useOptionalFocusStore();
  const queryClient = useQueryClient();

  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [exportFormat, setExportFormat] = useState<'md' | 'json'>('md');
  const [mapHint, setMapHint] = useState('');
  const [selectedOpId, setSelectedOpId] = useState<string | null>(null);
  const [opResult, setOpResult] = useState<FocusOperationResult | null>(null);
  const [opResultError, setOpResultError] = useState<string | null>(null);
  const [handoffTitle, setHandoffTitle] = useState('');
  const [handoffGoal, setHandoffGoal] = useState('');
  const [handoffNote, setHandoffNote] = useState('');
  const [cpLabel, setCpLabel] = useState('');
  const [cpKeep, setCpKeep] = useState(20);
  const [mcpWriteGrant, setMcpWriteGrant] = useState<Record<string, boolean>>({});
  const [helpFilter, setHelpFilter] = useState('');
  const [skillsSearch, setSkillsSearch] = useState('');
  const [skillsFilter, setSkillsFilter] = useState<'all' | 'enabled' | 'off'>('all');
  const [mcpSearch, setMcpSearch] = useState('');
  const [mcpFilter, setMcpFilter] = useState<'all' | 'trusted' | 'untrusted'>('all');
  const [runsSearch, setRunsSearch] = useState('');
  const [runsStatusFilter, setRunsStatusFilter] = useState<'all' | 'active' | 'completed' | 'failed'>('all');
  const [cpSearch, setCpSearch] = useState('');
  const [handoffsSearch, setHandoffsSearch] = useState('');
  const [usageModelSearch, setUsageModelSearch] = useState('');

  useEffect(() => {
    setFeedback(null);
    setSelectedOpId(null);
    setOpResult(null);
    setOpResultError(null);
    setSkillsSearch('');
    setSkillsFilter('all');
    setMcpSearch('');
    setMcpFilter('all');
    setRunsSearch('');
    setRunsStatusFilter('all');
    setCpSearch('');
    setHandoffsSearch('');
    setUsageModelSearch('');
    if (activeModal === 'map') {
      setMapHint(initialArg ?? '');
    } else if (activeModal === 'export' && (initialArg === 'json' || initialArg === 'md')) {
      setExportFormat(initialArg);
    } else if (activeModal === 'help') {
      setHelpFilter('');
    }
  }, [activeModal, initialArg, thread?.id]);

  const usageQuery = useQuery({
    queryKey: ['focus', 'insights', 'usage', thread?.id ?? 'global'],
    queryFn: async () => {
      if (!bridge?.getUsage) throw new Error('Usage API unavailable.');
      const res = await bridge.getUsage(thread?.id);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    enabled: activeModal === 'usage' && Boolean(bridge?.getUsage),
    retry: false,
  });

  const analyticsQuery = useQuery({
    queryKey: ['focus', 'insights', 'analytics'],
    queryFn: async () => {
      if (!bridge?.getAnalyticsSummary) return null;
      const res = await bridge.getAnalyticsSummary('7d');
      return res.ok ? res.value : null;
    },
    enabled: activeModal === 'usage' && Boolean(bridge?.getAnalyticsSummary),
    retry: false,
  });

  const mapQuery = useQuery({
    queryKey: ['focus', 'insights', 'map', thread?.id ?? '', mapHint],
    queryFn: async () => {
      if (!thread || !bridge?.getWorkspaceMap) throw new Error('Repository map unavailable.');
      const res = await bridge.getWorkspaceMap(thread.id, mapHint);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    enabled: activeModal === 'map' && Boolean(thread && bridge?.getWorkspaceMap),
    retry: false,
  });

  const runsQuery = useQuery({
    queryKey: ['focus', 'insights', 'runs', thread?.id ?? ''],
    queryFn: async () => {
      if (!bridge) return [] as FocusOperationDetail[];
      return bridge.listOperations(thread?.id);
    },
    enabled: activeModal === 'runs' && Boolean(bridge),
    retry: false,
  });

  const handoffsQuery = useQuery({
    queryKey: ['focus', 'insights', 'handoffs', thread?.id ?? ''],
    queryFn: async () => {
      if (!thread || !bridge?.listContextHandoffs) return [];
      const res = await bridge.listContextHandoffs(thread.id);
      return res.ok ? res.value : [];
    },
    enabled: activeModal === 'status' && Boolean(thread && bridge?.listContextHandoffs),
    retry: false,
  });

  const checkpointsQuery = useQuery({
    queryKey: ['focus', 'insights', 'checkpoints', thread?.id ?? ''],
    queryFn: async () => {
      if (!thread || !bridge?.listCheckpoints) throw new Error('Checkpoints API unavailable.');
      const res = await bridge.listCheckpoints(thread.id);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    enabled: activeModal === 'checkpoints' && Boolean(thread && bridge?.listCheckpoints),
    retry: false,
  });

  const pluginsQuery = useQuery({
    queryKey: ['focus', 'insights', 'plugins', thread?.cwd ?? ''],
    queryFn: async () => {
      if (!bridge?.listPlugins) return [];
      const res = await bridge.listPlugins(thread?.cwd);
      return res.ok ? res.value : [];
    },
    enabled: (activeModal === 'skills' || activeModal === 'mcp') && Boolean(bridge?.listPlugins),
    retry: false,
  });

  const sessionSkillsQuery = useQuery({
    queryKey: ['focus', 'insights', 'session-skills', thread?.id ?? ''],
    queryFn: async () => {
      if (!thread || !bridge?.getSessionSkills) return [];
      const res = await bridge.getSessionSkills(thread.id);
      return res.ok ? res.value : [];
    },
    enabled: activeModal === 'skills' && Boolean(thread && bridge?.getSessionSkills),
    retry: false,
  });

  const sessionMcpQuery = useQuery({
    queryKey: ['focus', 'insights', 'session-mcp', thread?.id ?? ''],
    queryFn: async () => {
      if (!thread || !bridge?.getSessionMcpTrust) return [];
      const res = await bridge.getSessionMcpTrust(thread.id);
      return res.ok ? res.value : [];
    },
    enabled: activeModal === 'mcp' && Boolean(thread && bridge?.getSessionMcpTrust),
    retry: false,
  });

  const createHandoffMutation = useMutation({
    mutationFn: async () => {
      if (!thread || !bridge?.createContextHandoff) throw new Error('Context handoff API unavailable.');
      const res = await bridge.createContextHandoff(thread.id, {
        ...(handoffTitle.trim() ? { title: handoffTitle.trim() } : {}),
        ...(handoffGoal.trim() ? { goal: handoffGoal.trim() } : {}),
        ...(handoffNote.trim() ? { note: handoffNote.trim() } : {}),
      });
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    onSuccess: async (res) => {
      setFeedback({
        tone: 'ok',
        text: `Created handoff session "${res.target_session.title || res.target_session.id}".`,
      });
      setHandoffTitle('');
      setHandoffGoal('');
      setHandoffNote('');
      await focusStore?.reload();
      await queryClient.invalidateQueries({ queryKey: ['focus', 'insights', 'handoffs', thread?.id] });
      if (onSelectThread && res.target_session.id) {
        onSelectThread(res.target_session.id);
        onClose();
      }
    },
    onError: (err) => {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    },
  });

  const createCpMutation = useMutation({
    mutationFn: async () => {
      if (!thread || !bridge?.createCheckpoint) throw new Error('Checkpoint create API unavailable.');
      const res = await bridge.createCheckpoint(thread.id, cpLabel.trim() || undefined);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    onSuccess: async (cp) => {
      setCpLabel('');
      setFeedback({ tone: 'ok', text: `Created shadow checkpoint ${cp.id.slice(0, 12)}.` });
      await queryClient.invalidateQueries({ queryKey: ['focus', 'insights', 'checkpoints', thread?.id] });
    },
    onError: (err) => {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    },
  });

  const restoreCpMutation = useMutation({
    mutationFn: async (cpId: string) => {
      if (!thread || !bridge?.restoreCheckpoint) throw new Error('Checkpoint restore API unavailable.');
      const res = await bridge.restoreCheckpoint(thread.id, cpId);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    onSuccess: async (res) => {
      setFeedback({
        tone: 'ok',
        text: `Restored checkpoint ${res.restored_id.slice(0, 12)} (safety backup: ${res.safety_checkpoint.slice(0, 12)}).`,
      });
      await queryClient.invalidateQueries({ queryKey: ['focus', 'git', thread?.id] });
      await queryClient.invalidateQueries({ queryKey: ['focus', 'insights', 'checkpoints', thread?.id] });
    },
    onError: (err) => {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    },
  });

  const pruneCpMutation = useMutation({
    mutationFn: async () => {
      if (!thread || !bridge?.pruneCheckpoints) throw new Error('Checkpoint prune API unavailable.');
      const res = await bridge.pruneCheckpoints(thread.id, cpKeep);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    onSuccess: async (res) => {
      setFeedback({ tone: 'ok', text: `Pruned ${res.pruned} checkpoint(s); kept ${res.kept}.` });
      await queryClient.invalidateQueries({ queryKey: ['focus', 'insights', 'checkpoints', thread?.id] });
    },
    onError: (err) => {
      setFeedback({ tone: 'err', text: err instanceof Error ? err.message : String(err) });
    },
  });

  const loadOpResult = async (opId: string) => {
    if (!thread || !bridge?.getOperationResult) return;
    setSelectedOpId(opId);
    setOpResult(null);
    setOpResultError(null);
    const res = await bridge.getOperationResult(thread.id, opId);
    if (!res.ok) {
      setOpResultError(res.error);
      return;
    }
    setOpResult(res.value);
  };

  const cancelOp = async (opId: string) => {
    if (!thread || !bridge?.cancelOperation) return;
    const res = await bridge.cancelOperation(thread.id, opId);
    if (!res.ok) {
      setFeedback({ tone: 'err', text: res.error });
      return;
    }
    setFeedback({ tone: 'ok', text: `Operation ${opId.slice(0, 8)} status: ${res.value.status}.` });
    await runsQuery.refetch();
  };

  const exportPreview = useMemo(() => {
    if (activeModal !== 'export' || !thread) return '';
    return exportFormat === 'json'
      ? formatSessionExportJson(thread, events)
      : formatSessionExportMarkdown(thread, events);
  }, [activeModal, events, exportFormat, thread]);

  const filteredSlashCommands = useMemo(() => {
    const q = helpFilter.trim().toLowerCase();
    if (!q) return FOCUS_SLASH_COMMANDS;
    return FOCUS_SLASH_COMMANDS.filter(
      (cmd) => cmd.name.toLowerCase().includes(q) || cmd.description.toLowerCase().includes(q),
    );
  }, [helpFilter]);

  const usageModels = useMemo(() => usageQuery.data?.global.models ?? [], [usageQuery.data?.global.models]);
  const filteredUsageModels = useMemo(() => {
    const q = usageModelSearch.trim().toLowerCase();
    if (!q) return usageModels;
    return usageModels.filter((m) => `${m.provider} ${m.model || 'default'}`.toLowerCase().includes(q));
  }, [usageModelSearch, usageModels]);
  const usageModelsPagination = usePagination(filteredUsageModels, 6, `${thread?.id ?? ''}:${usageModelSearch}`);

  const allRuns = useMemo(() => runsQuery.data ?? [], [runsQuery.data]);
  const runCounts = useMemo(() => {
    let active = 0;
    let completed = 0;
    let failed = 0;
    for (const op of allRuns) {
      if (op.status === 'queued' || op.status === 'running' || op.status === 'cancelling') active += 1;
      else if (op.status === 'completed') completed += 1;
      else if (op.status === 'failed' || op.status === 'cancelled' || op.status === 'error') failed += 1;
    }
    return { all: allRuns.length, active, completed, failed };
  }, [allRuns]);
  const filteredRuns = useMemo(() => {
    const q = runsSearch.trim().toLowerCase();
    return allRuns.filter((op) => {
      if (
        runsStatusFilter === 'active' &&
        op.status !== 'queued' &&
        op.status !== 'running' &&
        op.status !== 'cancelling'
      ) {
        return false;
      }
      if (runsStatusFilter === 'completed' && op.status !== 'completed') return false;
      if (
        runsStatusFilter === 'failed' &&
        op.status !== 'failed' &&
        op.status !== 'cancelled' &&
        op.status !== 'error'
      ) {
        return false;
      }
      if (!q) return true;
      return `${op.id} ${op.provider ?? ''} ${op.resolvedModel ?? op.model ?? ''} ${op.status} ${op.outcome ?? ''} ${op.error ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [allRuns, runsSearch, runsStatusFilter]);
  const runsPagination = usePagination(filteredRuns, 6, `${thread?.id ?? ''}:${runsStatusFilter}:${runsSearch}`);

  const allHandoffs = useMemo(() => handoffsQuery.data ?? [], [handoffsQuery.data]);
  const filteredHandoffs = useMemo(() => {
    const q = handoffsSearch.trim().toLowerCase();
    if (!q) return allHandoffs;
    return allHandoffs.filter((h) =>
      `${h.source_provider} ${h.source_model} ${h.target_provider} ${h.target_model} ${h.context_mode}`
        .toLowerCase()
        .includes(q),
    );
  }, [allHandoffs, handoffsSearch]);
  const handoffsPagination = usePagination(filteredHandoffs, 5, `${thread?.id ?? ''}:${handoffsSearch}`);

  const allCheckpoints = useMemo(() => checkpointsQuery.data ?? [], [checkpointsQuery.data]);
  const filteredCheckpoints = useMemo(() => {
    const q = cpSearch.trim().toLowerCase();
    if (!q) return allCheckpoints;
    return allCheckpoints.filter((cp) => `${cp.label ?? ''} ${cp.id} ${cp.created_at}`.toLowerCase().includes(q));
  }, [allCheckpoints, cpSearch]);
  const checkpointsPagination = usePagination(filteredCheckpoints, 8, `${thread?.id ?? ''}:${cpSearch}`);

  const activeSkillSet = useMemo(
    () => new Set((sessionSkillsQuery.data ?? []).map((s) => `${s.plugin_name}/${s.skill_name}`)),
    [sessionSkillsQuery.data],
  );
  const allPluginSkills = useMemo(
    () =>
      (pluginsQuery.data ?? []).flatMap((p) =>
        p.skills.map((s) => ({
          pluginName: p.name,
          skillName: s.name,
          description: s.description,
          key: `${p.name}/${s.name}`,
          enabled: activeSkillSet.has(`${p.name}/${s.name}`),
        })),
      ),
    [activeSkillSet, pluginsQuery.data],
  );
  const skillCounts = useMemo(() => {
    const enabled = allPluginSkills.filter((item) => item.enabled).length;
    return { all: allPluginSkills.length, enabled, off: allPluginSkills.length - enabled };
  }, [allPluginSkills]);
  const filteredSkills = useMemo(() => {
    const q = skillsSearch.trim().toLowerCase();
    return allPluginSkills.filter((item) => {
      if (skillsFilter === 'enabled' && !item.enabled) return false;
      if (skillsFilter === 'off' && item.enabled) return false;
      if (!q) return true;
      return `${item.key} ${item.description ?? ''}`.toLowerCase().includes(q);
    });
  }, [allPluginSkills, skillsFilter, skillsSearch]);
  const skillsPagination = usePagination(filteredSkills, 10, `${thread?.id ?? ''}:${skillsFilter}:${skillsSearch}`);

  const allMcpEntries = useMemo(() => {
    const trustedList = sessionMcpQuery.data ?? [];
    const trustedSet = new Set(trustedList.map((m) => `${m.plugin_name}/${m.server_name}`));
    const fromPlugins = (pluginsQuery.data ?? []).flatMap((p) =>
      p.mcp_servers.map((srv) => ({
        key: `${p.name}/${srv.name}`,
        pluginName: p.name,
        serverName: srv.name,
        transport: srv.transport,
        detail: srv.command || srv.url || '',
        trusted: trustedSet.has(`${p.name}/${srv.name}`),
      })),
    );
    const seen = new Set(fromPlugins.map((s) => s.key));
    const extras = trustedList
      .filter((entry) => !seen.has(`${entry.plugin_name}/${entry.server_name}`))
      .map((entry) => ({
        key: `${entry.plugin_name}/${entry.server_name}`,
        pluginName: entry.plugin_name,
        serverName: entry.server_name,
        transport: '',
        detail: '',
        trusted: true,
      }));
    return [...fromPlugins, ...extras];
  }, [pluginsQuery.data, sessionMcpQuery.data]);
  const mcpCounts = useMemo(() => {
    const trusted = allMcpEntries.filter((e) => e.trusted).length;
    return { all: allMcpEntries.length, trusted, untrusted: allMcpEntries.length - trusted };
  }, [allMcpEntries]);
  const filteredMcpEntries = useMemo(() => {
    const q = mcpSearch.trim().toLowerCase();
    return allMcpEntries.filter((entry) => {
      if (mcpFilter === 'trusted' && !entry.trusted) return false;
      if (mcpFilter === 'untrusted' && entry.trusted) return false;
      if (!q) return true;
      return `${entry.key} ${entry.transport} ${entry.detail}`.toLowerCase().includes(q);
    });
  }, [allMcpEntries, mcpFilter, mcpSearch]);
  const mcpPagination = usePagination(filteredMcpEntries, 8, `${thread?.id ?? ''}:${mcpFilter}:${mcpSearch}`);

  if (!activeModal) return null;

  if (activeModal === 'help') {
    return (
      <Dialog
        open
        onClose={onClose}
        title="Focus Shortcuts & Slash Commands"
        description="Keyboard shortcuts and slash commands supported directly inside Focus."
        size="wide"
        footer={
          <>
            {onOpenCommandPalette ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenCommandPalette();
                }}
              >
                Open Command Palette (Ctrl+K)
              </Button>
            ) : null}
            <Button variant="primary" size="sm" onClick={onClose}>
              Done
            </Button>
          </>
        }
      >
        <div className={styles.modalStack}>
          <div className={styles.sectionBlock}>
            <h3 className={styles.sectionTitle}>Focus &amp; Desktop Shortcuts</h3>
            <div className={styles.shortcutGrid}>
              {(() => {
                const seen = new Set<string>();
                const merged = [...FOCUS_SHORTCUTS, ...SHORTCUTS].filter((row) => {
                  const key = `${row.keys.join('+')}:${row.action}`;
                  if (seen.has(key)) return false;
                  seen.add(key);
                  return true;
                });
                return merged.map((row) => (
                  <div key={`${row.keys.join('+')}:${row.action}`} className={styles.shortcutRow}>
                    <span>{row.action}</span>
                    <Kbd keys={row.keys} />
                  </div>
                ));
              })()}
            </div>
          </div>

          <div className={styles.sectionBlock}>
            <div className={styles.compactRow}>
              <h3 className={styles.sectionTitle}>Slash Commands ({filteredSlashCommands.length})</h3>
              <input
                type="search"
                className={styles.textInput}
                aria-label="Filter slash commands"
                placeholder="Filter commands (e.g. /mcp, /review, /export)..."
                value={helpFilter}
                onChange={(e) => setHelpFilter(e.target.value)}
              />
            </div>
            <div className={styles.slashCatalog}>
              {filteredSlashCommands.map((cmd) => (
                <div key={cmd.name} className={styles.slashRow}>
                  <span className={styles.slashName}>{cmd.usage ?? cmd.name}</span>
                  <span>{cmd.description}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Dialog>
    );
  }

  if (activeModal === 'export' && thread) {
    return (
      <Dialog
        open
        onClose={onClose}
        title="Export Session"
        description={`Export "${threadTitle(thread)}" as Markdown or structured JSON.`}
        size="wide"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
                  setFeedback({ tone: 'err', text: 'Clipboard is unavailable in this environment.' });
                  return;
                }
                void navigator.clipboard.writeText(exportPreview).then(
                  () => setFeedback({ tone: 'ok', text: `Copied ${exportFormat.toUpperCase()} export to clipboard.` }),
                  () => setFeedback({ tone: 'err', text: 'Could not copy export to clipboard.' }),
                );
              }}
            >
              Copy {exportFormat.toUpperCase()}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                const { filename } = triggerSessionExportDownload(thread, events, exportFormat);
                setFeedback({ tone: 'ok', text: `Downloaded ${filename}.` });
              }}
            >
              Download .{exportFormat}
            </Button>
          </>
        }
      >
        <div className={styles.modalStack}>
          <div className={styles.inlineForm}>
            <Button
              variant={exportFormat === 'md' ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setExportFormat('md')}
            >
              Markdown (.md)
            </Button>
            <Button
              variant={exportFormat === 'json' ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setExportFormat('json')}
            >
              JSON (.json)
            </Button>
          </div>
          {feedback ? (
            <p className={feedback.tone === 'err' ? styles.noticeErr : styles.noticeOk} role="status">
              {feedback.text}
            </p>
          ) : null}
          <pre className={styles.codePreview} aria-label="Session export preview">
            {exportPreview}
          </pre>
        </div>
      </Dialog>
    );
  }

  if (activeModal === 'usage') {
    const bundle = usageQuery.data;
    const analytics = analyticsQuery.data;
    return (
      <Dialog
        open
        onClose={onClose}
        title="Usage, Cost & Limits"
        description={
          thread
            ? `Provider-reported tokens and budgets for "${threadTitle(thread)}" and workspace totals.`
            : 'Global workspace usage and 7-day analytics summary.'
        }
        size="wide"
        footer={
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        }
      >
        <div className={styles.modalStack}>
          {usageQuery.isPending ? <p className={styles.itemMeta}>Loading usage summary...</p> : null}
          {usageQuery.isError ? (
            <p className={styles.noticeErr} role="alert">
              {usageQuery.error instanceof Error ? usageQuery.error.message : String(usageQuery.error)}
            </p>
          ) : null}
          {bundle ? (
            <>
              <div className={styles.summaryGrid}>
                {bundle.session ? (
                  <div className={styles.statCard}>
                    <span className={styles.statLabel}>Session tokens</span>
                    <span className={styles.statValue}>
                      {formatNum(bundle.session.input_tokens + bundle.session.output_tokens)}
                    </span>
                    <span className={styles.statMeta}>
                      In {formatNum(bundle.session.input_tokens)} / Out {formatNum(bundle.session.output_tokens)} (Cost:{' '}
                      {bundle.session.cost})
                    </span>
                  </div>
                ) : null}
                <div className={styles.statCard}>
                  <span className={styles.statLabel}>Global tokens ({bundle.global.sessions} sessions)</span>
                  <span className={styles.statValue}>
                    {formatNum(bundle.global.input_tokens + bundle.global.output_tokens)}
                  </span>
                  <span className={styles.statMeta}>
                    Cache read {formatNum(bundle.global.cache_read_tokens)} (Cost: {bundle.global.cost})
                  </span>
                </div>
                {bundle.budget ? (
                  <div className={styles.statCard}>
                    <span className={styles.statLabel}>Agent token budget</span>
                    <span className={styles.statValue}>
                      {formatNum(bundle.budget.actual_tokens)} / {formatNum(bundle.budget.parent_token_limit)}
                    </span>
                    <span className={styles.statMeta}>
                      Child cap {formatNum(bundle.budget.per_child_token_limit)} ({bundle.budget.provider_calls} calls)
                    </span>
                  </div>
                ) : null}
                {analytics ? (
                  <div className={styles.statCard}>
                    <span className={styles.statLabel}>7d Analytics</span>
                    <span className={styles.statValue}>{analytics.total_runs} runs</span>
                    <span className={styles.statMeta}>
                      {formatNum(analytics.total_tokens)} tok, {analytics.failed_runs} failed
                    </span>
                  </div>
                ) : null}
              </div>

              {usageModels.length > 0 ? (
                <div className={styles.sectionBlock}>
                  <div className={styles.compactRow}>
                    <h3 className={styles.sectionTitle}>Model Breakdown ({filteredUsageModels.length})</h3>
                    {usageModels.length > 4 ? (
                      <input
                        type="search"
                        className={styles.textInput}
                        aria-label="Filter models"
                        placeholder="Filter provider or model..."
                        value={usageModelSearch}
                        onChange={(e) => setUsageModelSearch(e.target.value)}
                      />
                    ) : null}
                  </div>
                  {filteredUsageModels.length === 0 ? (
                    <p className={styles.itemMeta}>No models match your filter.</p>
                  ) : (
                    <>
                      <ul className={styles.itemList}>
                        {usageModelsPagination.pageItems.map((m) => (
                          <li key={`${m.provider}:${m.model}`} className={styles.itemCard}>
                            <div className={styles.itemHead}>
                              <span className={styles.itemTitle}>
                                {m.provider} / {m.model || 'default'}
                              </span>
                              <span className={styles.itemMeta}>
                                {m.completed_turns} turns, cost {m.cost}
                              </span>
                            </div>
                            <span className={styles.itemMeta}>
                              In {formatNum(m.input_tokens)} · Cache {formatNum(m.cache_read_tokens)} · Out{' '}
                              {formatNum(m.output_tokens)}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <Pagination
                        pagination={usageModelsPagination}
                        label="Usage models"
                        itemName="model"
                        itemNamePlural="models"
                        compact
                      />
                    </>
                  )}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </Dialog>
    );
  }

  if (activeModal === 'map' && thread) {
    return (
      <Dialog
        open
        onClose={onClose}
        title="Repository Map"
        description={`Extractive symbol and file ranking for ${thread.cwd}.`}
        size="wide"
        footer={
          <Button variant="primary" size="sm" onClick={onClose}>
            Close
          </Button>
        }
      >
        <div className={styles.modalStack}>
          <form
            className={styles.inlineForm}
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void mapQuery.refetch();
            }}
          >
            <input
              type="text"
              className={styles.textInput}
              aria-label="Repository map hint"
              placeholder="Hint symbols or paths (e.g. auth, router)..."
              value={mapHint}
              onChange={(e) => setMapHint(e.target.value)}
            />
            <Button type="submit" variant="secondary" size="sm" busy={mapQuery.isFetching}>
              Refresh Map
            </Button>
          </form>
          {mapQuery.isPending ? <p className={styles.itemMeta}>Scanning repository symbols...</p> : null}
          {mapQuery.isError ? (
            <p className={styles.noticeErr} role="alert">
              {mapQuery.error instanceof Error ? mapQuery.error.message : String(mapQuery.error)}
            </p>
          ) : null}
          {mapQuery.data ? (
            <>
              <div className={styles.itemMeta}>
                {mapQuery.data.file_count} files · {mapQuery.data.symbol_count} symbols ·{' '}
                {mapQuery.data.estimated_token_bound} est. tokens
                {mapQuery.data.truncated ? ' (truncated to budget)' : ''}
              </div>
              {mapQuery.data.ranked_paths.length > 0 ? (
                <div className={styles.itemMeta}>Top paths: {mapQuery.data.ranked_paths.slice(0, 8).join(', ')}</div>
              ) : null}
              <pre className={styles.codePreview} aria-label="Repository map output">
                {mapQuery.data.text || '(empty repository map)'}
              </pre>
            </>
          ) : null}
        </div>
      </Dialog>
    );
  }

  if (activeModal === 'runs' && thread) {
    return (
      <Dialog
        open
        onClose={onClose}
        title="Durable Runs & Operation Results"
        description={`Recorded operations for "${threadTitle(thread)}".`}
        size="wide"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void runsQuery.refetch()}
              disabled={runsQuery.isFetching}
            >
              Refresh
            </Button>
            <Button variant="primary" size="sm" onClick={onClose}>
              Close
            </Button>
          </>
        }
      >
        <div className={styles.modalStack}>
          {feedback ? (
            <p className={feedback.tone === 'err' ? styles.noticeErr : styles.noticeOk} role="status">
              {feedback.text}
            </p>
          ) : null}

          {selectedOpId ? (
            <div className={styles.sectionBlock}>
              <div className={styles.compactRow}>
                <h3 className={styles.sectionTitle}>Operation Result ({selectedOpId.slice(0, 12)})</h3>
                <Button variant="ghost" size="sm" onClick={() => setSelectedOpId(null)}>
                  Clear selection
                </Button>
              </div>
              {opResultError ? <p className={styles.noticeErr}>{opResultError}</p> : null}
              {opResult ? (
                <pre className={styles.codePreview} aria-label="Operation result payload">
                  {opResult.content || opResult.trajectory || '(no text content recorded)'}
                </pre>
              ) : !opResultError ? (
                <p className={styles.itemMeta}>Loading operation result...</p>
              ) : null}
            </div>
          ) : null}

          {allRuns.length > 0 ? (
            <div className={styles.inlineForm}>
              <input
                type="search"
                className={styles.textInput}
                aria-label="Filter durable runs"
                placeholder="Filter runs by ID, provider, model, status..."
                value={runsSearch}
                onChange={(e) => setRunsSearch(e.target.value)}
              />
              <div className={styles.filterPillsRow} role="group" aria-label="Filter runs by status">
                {(
                  [
                    ['all', `All (${runCounts.all})`],
                    ['active', `Active (${runCounts.active})`],
                    ['completed', `Completed (${runCounts.completed})`],
                    ['failed', `Failed (${runCounts.failed})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={styles.filterPill}
                    aria-pressed={runsStatusFilter === key}
                    onClick={() => setRunsStatusFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {runsQuery.isPending ? <p className={styles.itemMeta}>Loading operations...</p> : null}
          {!runsQuery.isPending && allRuns.length === 0 ? (
            <p className={styles.itemMeta}>No durable operations recorded for this session yet.</p>
          ) : !runsQuery.isPending && filteredRuns.length === 0 ? (
            <p className={styles.itemMeta}>No runs match your current filter.</p>
          ) : (
            <>
              <ul className={styles.itemList}>
                {runsPagination.pageItems.map((op) => {
                  const active = op.status === 'queued' || op.status === 'running' || op.status === 'cancelling';
                  return (
                    <li key={op.id} className={styles.itemCard}>
                      <div className={styles.itemHead}>
                        <span className={styles.itemMono}>{op.id}</span>
                        <StatusBadge tone={statusTone(op.status)} label={op.status} live={active} />
                      </div>
                      <span className={styles.itemMeta}>
                        {op.provider || 'provider'} / {op.resolvedModel || op.model || 'default'}
                        {op.usageReported ? ` · ${formatNum((op.inputTokens ?? 0) + (op.outputTokens ?? 0))} tok` : ''}
                        {op.outcome ? ` · outcome: ${op.outcome}` : ''}
                      </span>
                      {op.error ? <p className={styles.noticeErr}>{op.error}</p> : null}
                      <div className={styles.itemActions}>
                        <Button variant="secondary" size="sm" onClick={() => void loadOpResult(op.id)}>
                          Inspect Result
                        </Button>
                        {active ? (
                          <Button variant="ghost" size="sm" onClick={() => void cancelOp(op.id)}>
                            Cancel Run
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <Pagination
                pagination={runsPagination}
                label="Durable runs"
                itemName="run"
                itemNamePlural="runs"
                compact
              />
            </>
          )}
        </div>
      </Dialog>
    );
  }

  if (activeModal === 'status' && thread) {
    return (
      <Dialog
        open
        onClose={onClose}
        title="Session Status & Context Handoffs"
        description={`Runtime metadata and portable handoffs for "${threadTitle(thread)}".`}
        size="wide"
        footer={
          <Button variant="primary" size="sm" onClick={onClose}>
            Close
          </Button>
        }
      >
        <div className={styles.modalStack}>
          <div className={styles.summaryGrid}>
            <div className={styles.statCard}>
              <span className={styles.statLabel}>Session ID</span>
              <span className={styles.itemMono}>{thread.id}</span>
              <span className={styles.statMeta}>{thread.turns} turns</span>
            </div>
            <div className={styles.statCard}>
              <span className={styles.statLabel}>Provider / Model</span>
              <span className={styles.statValue}>{thread.provider}</span>
              <span className={styles.statMeta}>{thread.resolvedModel ?? thread.model ?? 'default'}</span>
            </div>
            <div className={styles.statCard}>
              <span className={styles.statLabel}>Policy &amp; Status</span>
              <span className={styles.statValue}>{thread.permissionMode}</span>
              <span className={styles.statMeta}>State: {thread.status}</span>
            </div>
          </div>

          <div className={styles.itemMeta}>Directory: {thread.cwd}</div>

          {feedback ? (
            <p className={feedback.tone === 'err' ? styles.noticeErr : styles.noticeOk} role="status">
              {feedback.text}
            </p>
          ) : null}

          <form
            className={styles.sectionBlock}
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              createHandoffMutation.mutate();
            }}
          >
            <h3 className={styles.sectionTitle}>Create Portable Context Handoff</h3>
            <div className={styles.inlineForm}>
              <input
                type="text"
                className={styles.textInput}
                aria-label="Handoff title"
                placeholder="Handoff title (optional)"
                value={handoffTitle}
                onChange={(e) => setHandoffTitle(e.target.value)}
              />
              <input
                type="text"
                className={styles.textInput}
                aria-label="Handoff goal"
                placeholder="Next goal (optional)"
                value={handoffGoal}
                onChange={(e) => setHandoffGoal(e.target.value)}
              />
            </div>
            <div className={styles.inlineForm}>
              <input
                type="text"
                className={styles.textInput}
                aria-label="Handoff note"
                placeholder="Note for the receiving session (optional)"
                value={handoffNote}
                onChange={(e) => setHandoffNote(e.target.value)}
              />
              <Button
                type="submit"
                variant="primary"
                size="sm"
                busy={createHandoffMutation.isPending}
                disabled={createHandoffMutation.isPending}
              >
                Create Context Handoff
              </Button>
            </div>
          </form>

          <div className={styles.sectionBlock}>
            <div className={styles.compactRow}>
              <h3 className={styles.sectionTitle}>Saved Context Handoffs ({allHandoffs.length})</h3>
              {allHandoffs.length > 0 ? (
                <input
                  type="search"
                  className={styles.textInput}
                  aria-label="Filter context handoffs"
                  placeholder="Filter handoffs..."
                  value={handoffsSearch}
                  onChange={(e) => setHandoffsSearch(e.target.value)}
                />
              ) : null}
            </div>
            {allHandoffs.length === 0 ? (
              <p className={styles.itemMeta}>No retained context handoffs for this session yet.</p>
            ) : filteredHandoffs.length === 0 ? (
              <p className={styles.itemMeta}>No handoffs match your filter.</p>
            ) : (
              <>
                <ul className={styles.itemList}>
                  {handoffsPagination.pageItems.map((h) => (
                    <li key={h.artifact_id} className={styles.itemCard}>
                      <div className={styles.itemHead}>
                        <span className={styles.itemTitle}>
                          {h.source_provider} ({h.source_model}) -&gt; {h.target_provider} ({h.target_model})
                        </span>
                        <span className={styles.itemMeta}>{h.context_mode}</span>
                      </div>
                      <span className={styles.itemMeta}>
                        {h.transcript_bytes} bytes · omitted {h.omitted_message_count} · {h.workspace_snapshot_scope}
                      </span>
                    </li>
                  ))}
                </ul>
                <Pagination
                  pagination={handoffsPagination}
                  label="Context handoffs"
                  itemName="handoff"
                  itemNamePlural="handoffs"
                  compact
                />
              </>
            )}
          </div>
        </div>
      </Dialog>
    );
  }

  if (activeModal === 'checkpoints' && thread) {
    return (
      <Dialog
        open
        onClose={onClose}
        title="Shadow Checkpoints"
        description={`Isolated workspace snapshots under Veasel checkpoint store for ${thread.cwd}.`}
        size="wide"
        footer={
          <Button variant="primary" size="sm" onClick={onClose}>
            Close
          </Button>
        }
      >
        <div className={styles.modalStack}>
          {feedback ? (
            <p className={feedback.tone === 'err' ? styles.noticeErr : styles.noticeOk} role="status">
              {feedback.text}
            </p>
          ) : null}

          <form
            className={styles.inlineForm}
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              createCpMutation.mutate();
            }}
          >
            <input
              type="text"
              className={styles.textInput}
              aria-label="Checkpoint label"
              placeholder="Checkpoint label (e.g. before-refactor)"
              value={cpLabel}
              onChange={(e) => setCpLabel(e.target.value)}
            />
            <Button type="submit" variant="primary" size="sm" busy={createCpMutation.isPending}>
              Create Checkpoint
            </Button>
          </form>

          <div className={styles.inlineForm}>
            <label className={styles.checkboxLabel}>
              <span>Keep newest</span>
              <input
                type="number"
                min={1}
                max={200}
                className={styles.selectInput}
                value={cpKeep}
                onChange={(e) => setCpKeep(Math.max(1, Number(e.target.value) || 20))}
              />
            </label>
            <ConfirmAction
              size="sm"
              label="Prune Old Checkpoints"
              title="Prune old checkpoints?"
              description={`Older shadow checkpoints beyond the newest ${cpKeep} will be permanently removed.`}
              confirmLabel="Prune checkpoints"
              triggerVariant="secondary"
              busy={pruneCpMutation.isPending}
              onConfirm={() => pruneCpMutation.mutate()}
            />
          </div>

          {allCheckpoints.length > 0 ? (
            <input
              type="search"
              className={styles.textInput}
              aria-label="Filter checkpoints"
              placeholder="Filter checkpoints by label or ID..."
              value={cpSearch}
              onChange={(e) => setCpSearch(e.target.value)}
            />
          ) : null}

          {checkpointsQuery.isPending ? <p className={styles.itemMeta}>Loading checkpoints...</p> : null}
          {checkpointsQuery.isError ? (
            <p className={styles.noticeErr} role="alert">
              {checkpointsQuery.error instanceof Error
                ? checkpointsQuery.error.message
                : String(checkpointsQuery.error)}
            </p>
          ) : null}

          {!checkpointsQuery.isPending && allCheckpoints.length === 0 ? (
            <p className={styles.itemMeta}>No shadow checkpoints created yet.</p>
          ) : !checkpointsQuery.isPending && filteredCheckpoints.length === 0 ? (
            <p className={styles.itemMeta}>No checkpoints match your filter.</p>
          ) : (
            <>
              <ul className={styles.itemList}>
                {checkpointsPagination.pageItems.map((cp) => (
                  <li key={cp.id} className={styles.itemCard}>
                    <div className={styles.itemHead}>
                      <span className={styles.itemTitle}>{cp.label || 'checkpoint'}</span>
                      <span className={styles.itemMono}>{cp.id.slice(0, 12)}</span>
                    </div>
                    <div className={styles.compactRow}>
                      <span className={styles.itemMeta}>{cp.created_at}</span>
                      <ConfirmAction
                        size="sm"
                        label="Restore"
                        title={`Restore checkpoint "${cp.label || cp.id.slice(0, 12)}"?`}
                        description="Current workspace files will be replaced with this snapshot (a safety backup is created first)."
                        confirmLabel="Restore checkpoint"
                        triggerVariant="secondary"
                        busy={restoreCpMutation.isPending}
                        onConfirm={() => restoreCpMutation.mutate(cp.id)}
                      />
                    </div>
                  </li>
                ))}
              </ul>
              <Pagination
                pagination={checkpointsPagination}
                label="Shadow checkpoints"
                itemName="checkpoint"
                itemNamePlural="checkpoints"
                compact
              />
            </>
          )}
        </div>
      </Dialog>
    );
  }

  if (activeModal === 'skills' && thread) {
    const toggleSkill = async (pluginName: string, skillName: string, enabled: boolean) => {
      if (!bridge?.setSessionSkill) return;
      const res = await bridge.setSessionSkill(thread.id, pluginName, skillName, enabled);
      if (!res.ok) {
        setFeedback({ tone: 'err', text: res.error });
        return;
      }
      setFeedback({
        tone: 'ok',
        text: `${enabled ? 'Enabled' : 'Disabled'} ${pluginName}/${skillName} for this session.`,
      });
      await sessionSkillsQuery.refetch();
    };
    const invokeSkill = async (pluginName: string, skillName: string) => {
      if (!bridge?.invokeSessionSkill) return;
      const res = await bridge.invokeSessionSkill(thread.id, pluginName, skillName);
      if (!res.ok) {
        setFeedback({ tone: 'err', text: res.error });
        return;
      }
      setFeedback({
        tone: 'ok',
        text: `Queued one-shot skill ${pluginName}/${skillName} for the next turn.`,
      });
    };

    return (
      <Dialog
        open
        onClose={onClose}
        title="Session Skills"
        description={`Enable persistent plugin skills or queue a one-shot invoke for "${threadTitle(thread)}".`}
        size="wide"
        footer={
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        }
      >
        <div className={styles.modalStack}>
          {feedback ? (
            <p className={feedback.tone === 'err' ? styles.noticeErr : styles.noticeOk} role="status">
              {feedback.text}
            </p>
          ) : null}
          {allPluginSkills.length > 0 ? (
            <div className={styles.inlineForm}>
              <input
                type="search"
                className={styles.textInput}
                aria-label="Filter session skills"
                placeholder="Search skills by name or description..."
                value={skillsSearch}
                onChange={(e) => setSkillsSearch(e.target.value)}
              />
              <div className={styles.filterPillsRow} role="group" aria-label="Filter skills by state">
                {(
                  [
                    ['all', `All (${skillCounts.all})`],
                    ['enabled', `Enabled (${skillCounts.enabled})`],
                    ['off', `Off (${skillCounts.off})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={styles.filterPill}
                    aria-pressed={skillsFilter === key}
                    onClick={() => setSkillsFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {allPluginSkills.length === 0 ? (
            <p className={styles.itemMeta}>No plugin skills available in this workspace.</p>
          ) : filteredSkills.length === 0 ? (
            <p className={styles.itemMeta}>No skills match your filter.</p>
          ) : (
            <>
              <ul className={styles.itemList}>
                {skillsPagination.pageItems.map((item) => (
                  <li key={item.key} className={styles.itemCard}>
                    <div className={styles.itemHead}>
                      <span className={styles.itemTitle}>{item.key}</span>
                      <StatusBadge tone={item.enabled ? 'ok' : 'idle'} label={item.enabled ? 'enabled' : 'off'} />
                    </div>
                    {item.description ? <p className={styles.itemMeta}>{item.description}</p> : null}
                    <div className={styles.itemActions}>
                      <Button
                        variant={item.enabled ? 'ghost' : 'secondary'}
                        size="sm"
                        onClick={() => void toggleSkill(item.pluginName, item.skillName, !item.enabled)}
                      >
                        {item.enabled ? 'Disable' : 'Enable'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void invokeSkill(item.pluginName, item.skillName)}
                      >
                        Run once
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              <Pagination
                pagination={skillsPagination}
                label="Session skills"
                itemName="skill"
                itemNamePlural="skills"
                compact
              />
            </>
          )}
        </div>
      </Dialog>
    );
  }

  if (activeModal === 'mcp' && thread) {
    const setTrust = async (pluginName: string, serverName: string, trusted: boolean) => {
      if (!bridge?.setSessionMcpTrust) return;
      const key = `${pluginName}/${serverName}`;
      const writeAccess = Boolean(mcpWriteGrant[key]);
      const res = await bridge.setSessionMcpTrust(thread.id, pluginName, serverName, trusted, writeAccess);
      if (!res.ok) {
        setFeedback({ tone: 'err', text: res.error });
        return;
      }
      setFeedback({
        tone: 'ok',
        text: `${trusted ? 'Trusted' : 'Untrusted'} ${key} for this session.`,
      });
      await sessionMcpQuery.refetch();
    };

    return (
      <Dialog
        open
        onClose={onClose}
        title="Session MCP Trust"
        description={`Control which plugin MCP servers are trusted in "${threadTitle(thread)}".`}
        size="wide"
        footer={
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        }
      >
        <div className={styles.modalStack}>
          {feedback ? (
            <p className={feedback.tone === 'err' ? styles.noticeErr : styles.noticeOk} role="status">
              {feedback.text}
            </p>
          ) : null}
          {allMcpEntries.length > 0 ? (
            <div className={styles.inlineForm}>
              <input
                type="search"
                className={styles.textInput}
                aria-label="Filter MCP servers"
                placeholder="Search MCP servers..."
                value={mcpSearch}
                onChange={(e) => setMcpSearch(e.target.value)}
              />
              <div className={styles.filterPillsRow} role="group" aria-label="Filter MCP servers by trust">
                {(
                  [
                    ['all', `All (${mcpCounts.all})`],
                    ['trusted', `Trusted (${mcpCounts.trusted})`],
                    ['untrusted', `Untrusted (${mcpCounts.untrusted})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={styles.filterPill}
                    aria-pressed={mcpFilter === key}
                    onClick={() => setMcpFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {allMcpEntries.length === 0 ? (
            <p className={styles.itemMeta}>No plugin MCP servers discovered in this workspace.</p>
          ) : filteredMcpEntries.length === 0 ? (
            <p className={styles.itemMeta}>No MCP servers match your filter.</p>
          ) : (
            <>
              <ul className={styles.itemList}>
                {mcpPagination.pageItems.map((srv) => (
                  <li key={srv.key} className={styles.itemCard}>
                    <div className={styles.itemHead}>
                      <span className={styles.itemTitle}>{srv.key}</span>
                      <StatusBadge tone={srv.trusted ? 'ok' : 'idle'} label={srv.trusted ? 'trusted' : 'untrusted'} />
                    </div>
                    {srv.transport ? (
                      <span className={styles.itemMeta}>
                        Transport: {srv.transport}
                        {srv.detail ? ` (${srv.detail})` : ''}
                      </span>
                    ) : null}
                    <div className={styles.compactRow}>
                      {srv.transport === 'stdio' && !srv.trusted ? (
                        <label className={styles.checkboxLabel}>
                          <input
                            type="checkbox"
                            checked={Boolean(mcpWriteGrant[srv.key])}
                            onChange={(e) => setMcpWriteGrant((prev) => ({ ...prev, [srv.key]: e.target.checked }))}
                          />
                          <span>Grant workspace write access</span>
                        </label>
                      ) : (
                        <span />
                      )}
                      <Button
                        variant={srv.trusted ? 'ghost' : 'secondary'}
                        size="sm"
                        onClick={() => void setTrust(srv.pluginName, srv.serverName, !srv.trusted)}
                      >
                        {srv.trusted ? 'Untrust' : 'Trust'}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              <Pagination
                pagination={mcpPagination}
                label="MCP servers"
                itemName="server"
                itemNamePlural="servers"
                compact
              />
            </>
          )}
        </div>
      </Dialog>
    );
  }

  return null;
}
