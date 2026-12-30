import { QueryClientContext } from '@tanstack/react-query';
import { Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { readLastFocusThreadId, saveLastFocusThreadId } from '../features/focus/attentionState';
import { threadTitle } from '../features/focus/labels';
import { useOptionalFleetAttention } from '../features/focus/useOptionalFleetAttention';
import { useBackend } from '../data/backend';
import { openAssistantDrawer, openGuidedSetup, toggleAssistantDrawer } from '../data/assistant';
import { useRunnerNodes, useSharedFleets } from '../data/enterprise';
import { useFocusBridge } from '../data/focus';
import { useProjects } from '../data/projects';
import { useEnabledStudioSurfaces } from '../data/studios';
import { requestOpenTeamwork } from '../data/teamwork';
import { useTerminalSessions } from '../data/terminal';
import {
  getChatWidth,
  getContrastMode,
  getDensity,
  getDiffColorScheme,
  getNotificationSound,
  getVisualRegister,
  nextChatWidth,
  nextDensity,
  nextVisualRegister,
  setChatWidth,
  setContrastMode,
  setDensity,
  setDiffColorScheme,
  setNotificationSound,
  setThemePreference,
  setVisualRegister,
} from '../design/theme';
import { OPEN_THREAD_FIND_EVENT } from '../features/focus/Conversation';
import { projectWorldCommands, resolveProjectWorldJump, resolveWorldJump } from '../features/world/worldJumps';
import { Button, Dialog, Kbd, TextInput, VisuallyHidden } from '../ui';
import {
  CHORD_DESTINATIONS,
  PALETTE_COMMANDS,
  SHORTCUTS,
  filterCommands,
  parsePaletteQuery,
  readCommandFrecency,
  recordCommandUsage,
  splitMatchSegments,
  type CommandMode,
  type FrecencyMap,
  type PaletteCommand,
} from './commands';
import { DESTINATIONS, isDestinationVisibleInNav } from './destinations';
import {
  requestFocusParityAction,
  requestGlobalReload,
  requestOpenCodeFile,
  requestOpenCodeQuickOpen,
  toggleFocusRail,
  toggleLiveActivityObservatory,
} from './events';
import { useSessionContext } from './useSessionContext';
import styles from './shell.module.css';

export const OPEN_PALETTE_EVENT = 'atk:open-palette';

export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
}

function isPaletteChord(event: KeyboardEvent): boolean {
  return (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.altKey;
}

function HighlightedText({ text, terms }: { text: string; terms: readonly string[] }) {
  const segments = useMemo(() => splitMatchSegments(text, terms), [terms, text]);
  return (
    <>
      {segments.map((segment, index) =>
        segment.match ? (
          <mark key={index} className={styles.paletteMark}>
            {segment.text}
          </mark>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}

function CommandPaletteProjects({
  workspace,
  open,
  onChange,
}: {
  workspace: string;
  open: boolean;
  onChange: (commands: readonly PaletteCommand[]) => void;
}) {
  const projectsQuery = useProjects(workspace, { enabled: open });

  useEffect(() => {
    if (!projectsQuery.isSuccess || !projectsQuery.data) {
      onChange([]);
      return;
    }
    const names = projectsQuery.data.projects.map((row) => row.name);
    onChange(projectWorldCommands(names));
  }, [onChange, projectsQuery.data, projectsQuery.isSuccess]);

  return null;
}

function CommandPaletteStudioSurfaces({
  workspace,
  onChange,
}: {
  workspace: string;
  onChange: (surfaces: { creativeEnabled: boolean; socialEnabled: boolean }) => void;
}) {
  const { creativeEnabled, socialEnabled } = useEnabledStudioSurfaces(workspace);
  useEffect(() => {
    onChange({ creativeEnabled, socialEnabled });
  }, [creativeEnabled, onChange, socialEnabled]);
  return null;
}

function CommandPaletteEnterprise({
  open,
  onChange,
}: {
  open: boolean;
  onChange: (commands: readonly PaletteCommand[]) => void;
}) {
  const fleetsQuery = useSharedFleets(undefined, { enabled: open });
  const nodesQuery = useRunnerNodes(undefined, { enabled: open });

  useEffect(() => {
    const items: PaletteCommand[] = [];
    for (const fleet of fleetsQuery.data?.fleets ?? []) {
      items.push({
        id: `fleet:${fleet.id}`,
        group: 'Fleet',
        title: `Fleet: ${fleet.name}`,
        hint: `${fleet.handoff_mode} · ${fleet.members.length} member(s) · ${fleet.visibility}`,
        keywords: ['fleet', 'squad', fleet.slug, fleet.description],
        action: { type: 'launch-fleet', fleetId: fleet.id },
      });
    }
    for (const node of nodesQuery.data?.nodes ?? []) {
      items.push({
        id: `node:${node.id}`,
        group: 'Fleet',
        title: `Node: ${node.name}`,
        hint: `${node.status} · ${node.os}/${node.arch} · ${node.active_runs}/${node.max_concurrent_runs} runs`,
        keywords: ['node', 'runner', node.hostname, ...(node.labels ?? [])],
        action: { type: 'inspect-node', nodeId: node.id },
      });
    }
    onChange(items);
  }, [fleetsQuery.data?.fleets, nodesQuery.data?.nodes, onChange]);

  return null;
}

function CommandPaletteFiles({
  threadId,
  open,
  onChange,
}: {
  threadId: string | undefined;
  open: boolean;
  onChange: (commands: readonly PaletteCommand[]) => void;
}) {
  const bridge = useFocusBridge();
  useEffect(() => {
    if (!open || !threadId || typeof bridge?.listWorkspaceFiles !== 'function') {
      onChange([]);
      return;
    }
    let cancelled = false;
    void bridge
      .listWorkspaceFiles(threadId)
      .then((res) => {
        if (cancelled || !res.ok) return;
        const cmds: PaletteCommand[] = res.value.slice(0, 120).map((filePath) => ({
          id: `file:${filePath}`,
          group: 'Files',
          title: filePath,
          hint: 'Open in Code Workbench',
          keywords: ['file', ...filePath.split('/')],
          action: { type: 'open-file', path: filePath },
        }));
        onChange(cmds);
      })
      .catch(() => {
        if (!cancelled) onChange([]);
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, onChange, open, threadId]);
  return null;
}

const MODE_TABS: ReadonlyArray<{ id: CommandMode; label: string; prefix?: string }> = [
  { id: 'all', label: 'All' },
  { id: 'actions', label: 'Actions', prefix: '>' },
  { id: 'threads', label: 'Threads', prefix: '#' },
  { id: 'files', label: 'Files', prefix: '/' },
  { id: 'fleets', label: 'Fleets', prefix: '@' },
];

const EXTRA_ASSISTANT_COMMANDS: readonly PaletteCommand[] = [
  {
    id: 'assistant:new-chat',
    group: 'Session',
    title: 'New Assistant Chat',
    hint: 'Open Veasel Assistant and start a fresh conversation thread',
    keys: ['Alt', 'Shift', 'N'],
    keywords: ['assistant', 'new', 'chat', 'session', 'thread', 'veasel'],
    action: { type: 'toggle-assistant' },
  },
  {
    id: 'help:guided-setup',
    group: 'Help',
    title: 'Open Guided Setup',
    hint: 'Live checklist for providers, projects, safety policy, and autopilots',
    keywords: ['setup', 'guide', 'onboarding', 'checklist', 'assistant', 'start'],
    action: { type: 'toggle-assistant' },
  },
];

/**
 * Global command palette (Ctrl/Cmd+K). Supports mode tabs (`All`, `>` Actions,
 * `#` Threads), frecency boosting, match highlighting, and Code Quick-Open.
 */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<CommandMode>('all');
  const [selected, setSelected] = useState(0);
  const [shortcuts, setShortcuts] = useState(false);
  const [frecency, setFrecency] = useState<FrecencyMap>({});
  const [projectCommands, setProjectCommands] = useState<readonly PaletteCommand[]>([]);
  const [enterpriseCommands, setEnterpriseCommands] = useState<readonly PaletteCommand[]>([]);
  const [fileCommands, setFileCommands] = useState<readonly PaletteCommand[]>([]);
  const [studioSurfaces, setStudioSurfaces] = useState({ creativeEnabled: false, socialEnabled: false });
  const inputRef = useRef<HTMLInputElement>(null);
  const restartCancelRef = useRef<HTMLButtonElement>(null);
  const [restartConfirmOpen, setRestartConfirmOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const fleet = useOptionalFleetAttention();
  const queryClient = useContext(QueryClientContext);
  const { context, href } = useSessionContext();
  const { restartBackend } = useBackend();
  const terminals = useTerminalSessions();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isPaletteChord(event)) {
        event.preventDefault();
        setOpen(true);
        setShortcuts(false);
        return;
      }
      if (event.key === '?' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
        const target = event.target;
        if (target instanceof Element) {
          const tag = target.tagName;
          if (
            tag === 'INPUT' ||
            tag === 'TEXTAREA' ||
            tag === 'SELECT' ||
            (target instanceof HTMLElement && target.isContentEditable) ||
            target.closest('.xterm')
          ) {
            return;
          }
        }
        event.preventDefault();
        setOpen(true);
        setShortcuts(true);
        setQuery('');
      }
    };
    const onOpen = () => {
      setOpen(true);
      setShortcuts(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setFrecency(readCommandFrecency());
    } else {
      setQuery('');
      setMode('all');
      setSelected(0);
      setShortcuts(false);
    }
  }, [open]);

  const sessionCommands = useMemo<PaletteCommand[]>(() => {
    const items: PaletteCommand[] = [];
    if (fleet.nextUrgentThread) {
      items.push({
        id: 'go:next-needs-you',
        group: 'Session',
        title: `Jump to Needs you: ${threadTitle(fleet.nextUrgentThread)}`,
        hint: 'Open highest-priority waiting or blocked session in Focus',
        keywords: ['needs you', 'attention', 'blocked', 'approval', 'focus'],
        action: { type: 'focus-thread', threadId: fleet.nextUrgentThread.id },
      });
    }
    fleet.items.forEach((entry, index) => {
      const prefix = entry.summary.state === 'idle' ? 'Session' : entry.summary.label;
      items.push({
        id: `session:focus:${entry.thread.id}`,
        group: 'Session',
        title: `${prefix}: ${threadTitle(entry.thread)}`,
        hint: `${entry.thread.projectName ?? entry.thread.cwd} · ${entry.summary.reason}`,
        keys: index < 9 ? ['Alt', String(index + 1)] : undefined,
        keywords: ['focus', 'session', entry.summary.label, entry.thread.projectName ?? ''],
        action: { type: 'focus-thread', threadId: entry.thread.id },
      });
    });
    return items;
  }, [fleet.items, fleet.nextUrgentThread]);

  const visiblePaletteCommands = useMemo(() => {
    return PALETTE_COMMANDS.filter((command) => {
      if (command.action.type !== 'navigate') return true;
      const targetPath = command.action.path;
      const dest = DESTINATIONS.find((d) => d.path === targetPath);
      return dest ? isDestinationVisibleInNav(dest, studioSurfaces) : true;
    });
  }, [studioSurfaces]);

  const activeFileThreadId = useMemo(() => {
    const urlThread = new URLSearchParams(location.search).get('thread');
    if (urlThread && fleet.items.some((entry) => entry.thread.id === urlThread)) {
      return urlThread;
    }
    const lastId = readLastFocusThreadId();
    if (lastId && fleet.items.some((entry) => entry.thread.id === lastId)) {
      return lastId;
    }
    return fleet.items[0]?.thread.id;
  }, [fleet.items, location.search]);

  const catalog = useMemo(
    () => [
      ...visiblePaletteCommands,
      ...EXTRA_ASSISTANT_COMMANDS,
      ...sessionCommands,
      ...fileCommands,
      ...enterpriseCommands,
      ...projectCommands,
    ],
    [enterpriseCommands, fileCommands, projectCommands, sessionCommands, visiblePaletteCommands],
  );
  const parsedQuery = useMemo(() => parsePaletteQuery(query, mode), [mode, query]);
  const matches = useMemo(() => filterCommands(catalog, query, { mode, frecency }), [catalog, frecency, mode, query]);
  const modeCounts = useMemo<Record<CommandMode, number>>(() => {
    const rawTerm = parsedQuery.terms.join(' ');
    return {
      all: filterCommands(catalog, rawTerm, { mode: 'all', frecency }).length,
      actions: filterCommands(catalog, rawTerm, { mode: 'actions', frecency }).length,
      threads: filterCommands(catalog, rawTerm, { mode: 'threads', frecency }).length,
      files: filterCommands(catalog, rawTerm, { mode: 'files', frecency }).length,
      fleets: filterCommands(catalog, rawTerm, { mode: 'fleets', frecency }).length,
    };
  }, [catalog, frecency, parsedQuery.terms]);
  const active = matches[Math.min(selected, Math.max(matches.length - 1, 0))];

  useEffect(() => {
    setSelected(0);
  }, [query, mode]);

  useEffect(() => {
    if (!open || !active) return;
    const el = document.getElementById(`command-${active.id}`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open, selected]);

  const handleSelectMode = (nextMode: CommandMode) => {
    setMode(nextMode);
    const trimmed = query.trimStart();
    if (trimmed.startsWith('>') || trimmed.startsWith('#') || trimmed.startsWith('/') || trimmed.startsWith('@')) {
      setQuery(trimmed.slice(1).trimStart());
    }
    inputRef.current?.focus();
  };

  const handleJumpCodeQuickOpen = () => {
    recordCommandUsage('code:quick-open');
    setOpen(false);
    navigate(href('/code'));
    requestOpenCodeQuickOpen();
  };

  const run = (command: PaletteCommand | undefined) => {
    if (!command) return;
    recordCommandUsage(command.id);
    const action = command.action;
    if (action.type === 'help') {
      setShortcuts(true);
      return;
    }
    setOpen(false);
    if (command.id === 'assistant:new-chat') {
      openAssistantDrawer({ newChat: true });
      return;
    }
    if (command.id === 'help:guided-setup') {
      openGuidedSetup();
      return;
    }
    switch (action.type) {
      case 'navigate':
        navigate(href(action.path));
        return;
      case 'reload-view':
        requestGlobalReload();
        return;
      case 'toggle-live-activity':
        toggleLiveActivityObservatory();
        return;
      case 'code-quick-open':
        navigate(href('/code'));
        requestOpenCodeQuickOpen();
        return;
      case 'open-file':
        navigate(href('/code', { file: action.path }));
        requestOpenCodeFile({ path: action.path });
        return;
      case 'launch-fleet':
      case 'inspect-node':
        navigate(href('/mission-control', { tab: 'sharing' }));
        return;
      case 'toggle-assistant':
        toggleAssistantDrawer();
        return;
      case 'toggle-focus-rail':
        toggleFocusRail();
        return;
      case 'cycle-chat-width':
        setChatWidth(nextChatWidth(getChatWidth()));
        return;
      case 'toggle-density':
        setDensity(nextDensity(getDensity()));
        return;
      case 'toggle-visual-register':
        setVisualRegister(nextVisualRegister(getVisualRegister()));
        return;
      case 'toggle-diff-scheme':
        setDiffColorScheme(getDiffColorScheme() === 'blue-orange' ? 'default' : 'blue-orange');
        return;
      case 'toggle-contrast':
        setContrastMode(getContrastMode() === 'high' ? 'standard' : 'high');
        return;
      case 'toggle-sound':
        setNotificationSound(getNotificationSound() === 'on' ? 'off' : 'on');
        return;
      case 'focus-thread':
        saveLastFocusThreadId(action.threadId);
        navigate(href('/focus', { thread: action.threadId }));
        return;
      case 'toggle-world-focus': {
        if (location.pathname === '/world') {
          const lastId = readLastFocusThreadId();
          const targetId =
            (lastId && fleet.items.some((item) => item.thread.id === lastId) ? lastId : null) ??
            fleet.nextUrgentThread?.id ??
            null;
          navigate(href('/focus', targetId ? { thread: targetId } : undefined));
        } else {
          if (location.pathname === '/focus') {
            const currentThread = new URLSearchParams(location.search).get('thread');
            if (currentThread) saveLastFocusThreadId(currentThread);
          }
          navigate(href('/world'));
        }
        return;
      }
      case 'world-jump': {
        const jump = resolveWorldJump(action.target);
        if (jump) navigate(href(jump.path, jump.extra));
        return;
      }
      case 'world-project': {
        const jump = resolveProjectWorldJump(action.projectName);
        if (jump) navigate(href(jump.path, jump.extra));
        return;
      }
      case 'session':
        switch (action.intent) {
          case 'new-terminal':
            navigate(href('/terminal'));
            terminals.setCreating(true);
            return;
          case 'start-teamwork':
            navigate(href('/focus'));
            requestOpenTeamwork();
            return;
          case 'find-in-thread':
            navigate(href('/focus'));
            window.dispatchEvent(new Event(OPEN_THREAD_FIND_EVENT));
            return;
          case 'restart-backend':
            setRestartConfirmOpen(true);
            return;
          case 'toggle-close-to-tray': {
            const desktop = window.veaselDesktop;
            if (desktop?.trayStatus && desktop?.traySetCloseToTray) {
              void desktop
                .trayStatus()
                .then((st) => desktop.traySetCloseToTray?.(!st.closeToTray))
                .catch(() => undefined);
            }
            return;
          }
          case 'quit-app':
            void window.veaselDesktop?.quitApp?.().catch(() => undefined);
            return;
          case 'open-studio-wizard':
            navigate(href('/studios', { wizard: '1' }));
            return;
          case 'export-session':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'export' });
            return;
          case 'compact-session':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'compact' });
            return;
          case 'session-status':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'status' });
            return;
          case 'session-usage':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'usage' });
            return;
          case 'repo-map':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'map' });
            return;
          case 'durable-runs':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'runs' });
            return;
          case 'shadow-checkpoints':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'checkpoints' });
            return;
          case 'deterministic-review':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'review' });
            return;
          case 'session-skills':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'skills' });
            return;
          case 'session-mcp':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'mcp' });
            return;
          case 'rename-session':
            navigate(href('/focus'));
            requestFocusParityAction({ action: 'rename' });
            return;
          case 'system-triage':
            navigate(href('/providers', { panel: 'triage' }));
            return;
        }
        return;
      case 'theme':
        setThemePreference(action.theme);
        return;
    }
  };

  return (
    <>
      {queryClient ? (
        <>
          <CommandPaletteProjects workspace={context.workspace} open={open} onChange={setProjectCommands} />
          <CommandPaletteStudioSurfaces workspace={context.workspace} onChange={setStudioSurfaces} />
          <CommandPaletteEnterprise open={open} onChange={setEnterpriseCommands} />
          <CommandPaletteFiles threadId={activeFileThreadId} open={open} onChange={setFileCommands} />
        </>
      ) : null}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={shortcuts ? 'Keyboard shortcuts' : 'Commands'}
        description={
          shortcuts
            ? 'Global chords, g-navigation sequences, and workbench shortcuts.'
            : 'Jump to a destination, thread, file, or fleet. Prefix with > actions, # threads, / files, or @ fleets.'
        }
        initialFocus={inputRef}
        size="wide"
        footer={
          shortcuts ? (
            <p className={styles.paletteHint}>
              Press <Kbd keys={['Ctrl', 'K']} /> to search commands
            </p>
          ) : (
            <p className={styles.paletteHint}>
              <Kbd keys={['↑']} /> <Kbd keys={['↓']} /> move · <Kbd keys={['Enter']} /> run · <Kbd keys={['>']} />{' '}
              actions · <Kbd keys={['#']} /> threads · <Kbd keys={['/']} /> files · <Kbd keys={['@']} /> fleets ·{' '}
              <Kbd keys={['Esc']} /> close
            </p>
          )
        }
      >
        {shortcuts ? (
          <div className={styles.shortcutSections}>
            <table className={styles.shortcutTable}>
              <caption>
                <VisuallyHidden>Shortcut map</VisuallyHidden>
              </caption>
              <tbody>
                {SHORTCUTS.map((row) => (
                  <tr key={row.action}>
                    <th scope="row">{row.action}</th>
                    <td>
                      <Kbd keys={row.keys} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className={styles.shortcutChordSection}>
              <h3 className={styles.shortcutSectionTitle}>Two-key navigation chords (g then key)</h3>
              <div className={styles.shortcutChordGrid}>
                {CHORD_DESTINATIONS.map((dest) => (
                  <div key={dest.key} className={styles.shortcutChordRow}>
                    <span>Go to {dest.label}</span>
                    <Kbd keys={['g', dest.key]} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className={styles.palette}>
            <div className={styles.paletteToolbar}>
              <div className={styles.paletteModes} role="tablist" aria-label="Command palette mode">
                {MODE_TABS.map((tab) => {
                  const isActive = parsedQuery.mode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={styles.paletteModeTab}
                      data-active={isActive || undefined}
                      onClick={() => handleSelectMode(tab.id)}
                    >
                      {tab.prefix ? <span className={styles.paletteModePrefix}>{tab.prefix}</span> : null}
                      <span>{tab.label}</span>
                      <span className={styles.paletteModeCount} aria-hidden="true">
                        {modeCounts[tab.id]}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className={styles.paletteQuickOpen}
                onClick={handleJumpCodeQuickOpen}
                title="Open file in Code Quick-Open (Ctrl+P)"
              >
                <span>Code Quick-Open</span>
                <Kbd keys={['Ctrl', 'P']} />
              </button>
            </div>
            <TextInput
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setSelected((index) => Math.min(index + 1, Math.max(matches.length - 1, 0)));
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setSelected((index) => Math.max(index - 1, 0));
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  run(active);
                }
              }}
              placeholder="Filter commands, > actions, # threads, / files, or @ fleets…"
              aria-label="Filter commands"
              aria-controls="command-palette-list"
              aria-activedescendant={active ? `command-${active.id}` : undefined}
              autoComplete="off"
            />
            <ul id="command-palette-list" className={styles.paletteList} role="listbox" aria-label="Commands">
              {matches.length === 0 ? (
                <li className={styles.paletteEmpty}>No commands match.</li>
              ) : (
                matches.map((item) => (
                  <li key={item.id} role="none">
                    <button
                      id={`command-${item.id}`}
                      type="button"
                      role="option"
                      aria-selected={item.id === active?.id}
                      className={styles.paletteItem}
                      onClick={() => run(item)}
                    >
                      <span className={styles.paletteGroup}>{item.group}</span>
                      <span className={styles.paletteTitle}>
                        <HighlightedText text={item.title} terms={parsedQuery.terms} />
                      </span>
                      {item.hint ? (
                        <span className={styles.paletteItemHint}>
                          <HighlightedText text={item.hint} terms={parsedQuery.terms} />
                        </span>
                      ) : null}
                      {item.keys ? <Kbd keys={item.keys} /> : null}
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        )}
      </Dialog>
      <Dialog
        open={restartConfirmOpen}
        onClose={() => setRestartConfirmOpen(false)}
        title="Restart the local backend?"
        description="Current API requests or jobs may be interrupted. Desktop will reconnect when the backend is ready."
        initialFocus={restartCancelRef}
        footer={
          <>
            <Button ref={restartCancelRef} variant="ghost" onClick={() => setRestartConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setRestartConfirmOpen(false);
                void restartBackend();
              }}
            >
              Restart backend
            </Button>
          </>
        }
      />
    </>
  );
}
