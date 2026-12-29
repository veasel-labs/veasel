import { useMemo, useState } from 'react';
import { useTerminalSessions } from '../../data/terminal';
import { errorMessage } from '../../lib/api';
import { displayLocationName } from '../../shell/sessionContext';
import {
  Button,
  ConfirmAction,
  EmptyState,
  Mono,
  PageHeader,
  Pagination,
  Panel,
  Stack,
  StatusBadge,
  Table,
  TextInput,
  usePagination,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { sessionState } from './sessionState';
import styles from './terminal.module.css';

const TERMINAL_PAGE_SIZE = 8;

/**
 * Terminal destination: chrome and the session inventory. xterm hosts live
 * in the persistent dock; this view must not construct a second Terminal.
 */
export default function TerminalView() {
  const { available, loading, sessions, extras, activeId, focusSession, setCreating, close, restart } =
    useTerminalSessions();
  const [query, setQuery] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((session) => {
      const run = extras[session.id]?.run ?? '';
      return (
        session.agent.toLowerCase().includes(q) ||
        session.cwd.toLowerCase().includes(q) ||
        session.cmd.toLowerCase().includes(q) ||
        run.toLowerCase().includes(q)
      );
    });
  }, [extras, query, sessions]);

  const pagination = usePagination(filteredSessions, TERMINAL_PAGE_SIZE, `${query}:${sessions.length}`);

  if (!available) {
    return (
      <>
        <PageHeader eyebrow="Terminal" title="Terminal" />
        <Panel title="Unavailable in the browser">
          <EmptyState icon="terminal" title="Interactive terminals need the Desktop app.">
            They run through the native PTY host in Veasel Desktop. Start Desktop with <code>pnpm dev:desktop</code>.
          </EmptyState>
        </Panel>
      </>
    );
  }

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Terminal"
        title="Workstation"
        lede="A place in the world. The dock keeps the process; leaving does not tear it down."
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            New session
          </Button>
        }
      />
      {loading ? (
        <Panel title="Open sessions">
          <Stack>
            <Skeleton variant="row" label="Listing sessions..." />
            <Skeleton variant="row" />
            <Skeleton variant="row" />
          </Stack>
        </Panel>
      ) : sessions.length === 0 ? (
        <Panel title="No sessions">
          <EmptyState
            icon="terminal"
            title="No terminal is open."
            action={
              <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
                New session
              </Button>
            }
          >
            Open a session to run a shell or an agent CLI with full interactive input.
          </EmptyState>
        </Panel>
      ) : (
        <Panel
          title="Open sessions"
          meta={`${filteredSessions.length} of ${sessions.length} in the dock`}
          actions={
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter sessions..."
              aria-label="Filter terminal sessions"
            />
          }
        >
          {actionError ? (
            <p role="alert" className={styles.inlineError}>
              {actionError}
            </p>
          ) : null}
          {filteredSessions.length === 0 ? (
            <EmptyState icon="terminal" title="No sessions match your filter.">
              Clear the search filter to see all {sessions.length} open sessions.
            </EmptyState>
          ) : (
            <>
              <Table caption="Open sessions">
                <thead>
                  <tr>
                    <th scope="col">Agent</th>
                    <th scope="col">Run</th>
                    <th scope="col">Working folder</th>
                    <th scope="col">Process</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((session) => {
                    const state = sessionState(session.exitCode, session.exitReason);
                    const run = extras[session.id]?.run;
                    const exited = session.exitCode !== null;
                    return (
                      <tr
                        key={session.id}
                        className={styles.sessionRow}
                        data-active={session.id === activeId || undefined}
                        data-session-id={session.id}
                      >
                        <th scope="row">
                          <button
                            type="button"
                            className={styles.sessionSelect}
                            onClick={() => focusSession(session.id)}
                            aria-current={session.id === activeId ? 'true' : undefined}
                          >
                            {session.agent}
                          </button>
                        </th>
                        <td>{run ? <Mono>{run}</Mono> : '-'}</td>
                        <td title={session.cwd}>
                          <Mono>{displayLocationName(session.cwd)}</Mono>
                        </td>
                        <td>
                          <StatusBadge tone={state.tone} label={state.label} live={!exited} />
                        </td>
                        <td>
                          <div className={styles.rowActions}>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setActionError(null);
                                void restart(session).catch((err: unknown) =>
                                  setActionError(`Could not restart ${session.agent}: ${errorMessage(err)}`),
                                );
                              }}
                            >
                              Restart
                            </Button>
                            <ConfirmAction
                              size="sm"
                              label="Close"
                              title={`Close ${session.agent}?`}
                              description={
                                exited
                                  ? 'The session and its scrollback are discarded.'
                                  : 'The process is killed and its scrollback is discarded.'
                              }
                              confirmLabel={exited ? 'Close session' : 'Kill and close'}
                              triggerVariant="ghost"
                              onConfirm={() => {
                                setActionError(null);
                                void close(session.id);
                              }}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
              <Pagination
                pagination={pagination}
                label="Terminal sessions"
                itemName="session"
                itemNamePlural="sessions"
                compact
              />
            </>
          )}
        </Panel>
      )}
    </div>
  );
}
