import { QueryClientContext } from '@tanstack/react-query';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { readLastFocusThreadId, saveLastFocusThreadId } from '../features/focus/attentionState';
import { threadTitle } from '../features/focus/labels';
import { useOptionalFleetAttention } from '../features/focus/useOptionalFleetAttention';
import { useBackend } from '../data/backend';
import { toggleAssistantDrawer } from '../data/assistant';
import { useProjects } from '../data/projects';
import { useEnabledStudioSurfaces } from '../data/studios';
import { requestOpenTeamwork } from '../data/teamwork';
import { useTerminalSessions } from '../data/terminal';
import { setThemePreference } from '../design/theme';
import { OPEN_THREAD_FIND_EVENT } from '../features/focus/Conversation';
import { projectWorldCommands, resolveProjectWorldJump, resolveWorldJump } from '../features/world/worldJumps';
import { Button, Dialog, Kbd, TextInput, VisuallyHidden } from '../ui';
import { PALETTE_COMMANDS, filterCommands, SHORTCUTS, type PaletteCommand } from './commands';
import { DESTINATIONS, isDestinationVisibleInNav } from './destinations';
import { useSessionContext } from './useSessionContext';
import styles from './shell.module.css';

export const OPEN_PALETTE_EVENT = 'atk:open-palette';

export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
}

function isPaletteChord(event: KeyboardEvent): boolean {
  return (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.altKey;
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

/**
 * Global command palette (Ctrl/Cmd+K). Runs navigation and a few session
 * actions; destination-specific work stays on those screens.
 */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [shortcuts, setShortcuts] = useState(false);
  const [projectCommands, setProjectCommands] = useState<readonly PaletteCommand[]>([]);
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
        const target = event.target;
        if (target instanceof HTMLElement) {
          const tag = target.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return;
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
    if (!open) {
      setQuery('');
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
    for (const entry of fleet.items.slice(0, 6)) {
      const prefix = entry.summary.state === 'idle' ? 'Session' : entry.summary.label;
      items.push({
        id: `session:focus:${entry.thread.id}`,
        group: 'Session',
        title: `${prefix}: ${threadTitle(entry.thread)}`,
        hint: `${entry.thread.projectName ?? entry.thread.cwd} · ${entry.summary.reason}`,
        keywords: ['focus', 'session', entry.summary.label, entry.thread.projectName ?? ''],
        action: { type: 'focus-thread', threadId: entry.thread.id },
      });
    }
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

  const catalog = useMemo(
    () => [...visiblePaletteCommands, ...sessionCommands, ...projectCommands],
    [projectCommands, sessionCommands, visiblePaletteCommands],
  );
  const matches = useMemo(() => filterCommands(catalog, query), [catalog, query]);
  const active = matches[Math.min(selected, Math.max(matches.length - 1, 0))];

  useEffect(() => {
    setSelected(0);
  }, [query]);

  const run = (command: PaletteCommand | undefined) => {
    if (!command) return;
    const action = command.action;
    if (action.type === 'help') {
      setShortcuts(true);
      return;
    }
    setOpen(false);
    switch (action.type) {
      case 'navigate':
        navigate(href(action.path));
        return;
      case 'toggle-assistant':
        toggleAssistantDrawer();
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
          case 'open-studio-wizard':
            navigate(href('/studios', { wizard: '1' }));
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
        </>
      ) : null}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={shortcuts ? 'Keyboard shortcuts' : 'Commands'}
        description={
          shortcuts
            ? 'Bindings that work anywhere in the shell. Destination-specific shortcuts stay on those screens.'
            : 'Go to a destination or run a session action. Type to filter.'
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
              <Kbd keys={['↑']} /> <Kbd keys={['↓']} /> move · <Kbd keys={['Enter']} /> run · <Kbd keys={['Esc']} />{' '}
              close
            </p>
          )
        }
      >
        {shortcuts ? (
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
              {DESTINATIONS.map((destination) => (
                <tr key={destination.path}>
                  <th scope="row">Go to {destination.label}</th>
                  <td>
                    <Kbd keys={['Ctrl', 'K']} /> then type {destination.label}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className={styles.palette}>
            <TextInput
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setSelected((index) => Math.min(index + 1, matches.length - 1));
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setSelected((index) => Math.max(index - 1, 0));
                } else if (event.key === 'Enter') {
                  event.preventDefault();
                  run(active);
                }
              }}
              placeholder="Go to… or start a session"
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
                      <span className={styles.paletteTitle}>{item.title}</span>
                      {item.hint ? <span className={styles.paletteItemHint}>{item.hint}</span> : null}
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
