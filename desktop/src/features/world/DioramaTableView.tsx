import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Pagination, usePagination } from '../../ui';
import { CREATIVE_STUDIO_WORKSTATIONS, VILLAGE_HOTSPOTS, type DioramaSceneId } from './dioramaConfig';
import {
  statusLabelForAgent,
  type CreativePresenceSeat,
  type LiveAgentSeat,
  type WorldDioramaSnapshot,
} from './dioramaTypes';
import styles from './worldDiorama.module.css';

export interface DioramaTableViewProps {
  agents: readonly LiveAgentSeat[];
  creativeSeats: readonly CreativePresenceSeat[];
  snapshot: WorldDioramaSnapshot;
  href: (path: string, extra?: Record<string, string>) => string;
  memoryGraphOpen?: boolean;
  onToggleMemoryGraph?: () => void;
  onSelectAgent: (sessionId: string) => void;
  onSelectScene: (scene: DioramaSceneId) => void;
}

const TABLE_PAGE_SIZE = 8;

export function DioramaTableView({
  agents,
  creativeSeats,
  snapshot,
  href,
  memoryGraphOpen = false,
  onToggleMemoryGraph,
  onSelectAgent,
  onSelectScene,
}: DioramaTableViewProps) {
  const snapshotTeamwork = useMemo(
    () => (Array.isArray(snapshot.teamwork) ? snapshot.teamwork : []),
    [snapshot.teamwork],
  );
  const mergeQueue = useMemo(
    () => snapshotTeamwork.flatMap((entry) => (Array.isArray(entry.mergeQueue) ? entry.mergeQueue : [])),
    [snapshotTeamwork],
  );
  const ciRuns = useMemo(
    () => snapshotTeamwork.flatMap((entry) => (Array.isArray(entry.ciRemediations) ? entry.ciRemediations : [])),
    [snapshotTeamwork],
  );

  const [agentQuery, setAgentQuery] = useState('');
  const [agentStatus, setAgentStatus] = useState('all');

  const [mergeQuery, setMergeQuery] = useState('');
  const [mergeStatus, setMergeStatus] = useState('all');

  const [ciQuery, setCiQuery] = useState('');
  const [ciStatus, setCiStatus] = useState('all');

  const [workstationQuery, setWorkstationQuery] = useState('');
  const [workstationStatus, setWorkstationStatus] = useState('all');

  const agentStatusOptions = useMemo(() => {
    const statuses = new Set<string>();
    for (const agent of agents) {
      statuses.add(statusLabelForAgent(agent.status, agent.attention.state));
    }
    return [...statuses].sort((a, b) => a.localeCompare(b));
  }, [agents]);

  const filteredAgents = useMemo(() => {
    const q = agentQuery.trim().toLowerCase();
    return agents.filter((agent) => {
      const label = statusLabelForAgent(agent.status, agent.attention.state);
      if (agentStatus !== 'all' && label !== agentStatus) return false;
      if (!q) return true;
      const haystack =
        `${agent.title} ${agent.archetype.name} ${agent.thread.provider} ${agent.thread.cwd} ${agent.projectName} ${label}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [agentQuery, agentStatus, agents]);

  const agentsPagination = usePagination(filteredAgents, TABLE_PAGE_SIZE, `${agentQuery}|${agentStatus}`);

  const mergeStatusOptions = useMemo(() => {
    const statuses = new Set<string>();
    for (const item of mergeQueue) {
      if (item.status) statuses.add(item.status);
    }
    return [...statuses].sort((a, b) => a.localeCompare(b));
  }, [mergeQueue]);

  const filteredMergeQueue = useMemo(() => {
    const q = mergeQuery.trim().toLowerCase();
    return mergeQueue.filter((item) => {
      if (mergeStatus !== 'all' && item.status !== mergeStatus) return false;
      if (!q) return true;
      const haystack = `${item.branch ?? ''} ${item.member_id ?? ''} ${item.id} ${item.status}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [mergeQuery, mergeQueue, mergeStatus]);

  const mergePagination = usePagination(filteredMergeQueue, TABLE_PAGE_SIZE, `${mergeQuery}|${mergeStatus}`);

  const ciStatusOptions = useMemo(() => {
    const statuses = new Set<string>();
    for (const run of ciRuns) {
      if (run.status) statuses.add(run.status);
    }
    return [...statuses].sort((a, b) => a.localeCompare(b));
  }, [ciRuns]);

  const filteredCiRuns = useMemo(() => {
    const q = ciQuery.trim().toLowerCase();
    return ciRuns.filter((run) => {
      if (ciStatus !== 'all' && run.status !== ciStatus) return false;
      if (!q) return true;
      const haystack = `${run.pr_ref ?? ''} ${run.id} ${run.status}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [ciQuery, ciRuns, ciStatus]);

  const ciPagination = usePagination(filteredCiRuns, TABLE_PAGE_SIZE, `${ciQuery}|${ciStatus}`);

  const workstationRows = useMemo(
    () =>
      CREATIVE_STUDIO_WORKSTATIONS.map((ws) => {
        const seat = creativeSeats.find((item) => item.workstationId === ws.id);
        return {
          ws,
          seat,
          statusKey: seat ? 'active' : 'standby',
          statusText: seat ? `${seat.status} (${seat.runner})` : 'Standby',
        };
      }),
    [creativeSeats],
  );

  const filteredWorkstations = useMemo(() => {
    const q = workstationQuery.trim().toLowerCase();
    return workstationRows.filter((row) => {
      if (workstationStatus !== 'all' && row.statusKey !== workstationStatus) return false;
      if (!q) return true;
      const haystack =
        `${row.ws.label} ${row.ws.subtitle} ${row.seat?.name ?? ''} ${row.seat?.role ?? ''} ${row.statusText}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [workstationQuery, workstationRows, workstationStatus]);

  const workstationPagination = usePagination(
    filteredWorkstations,
    TABLE_PAGE_SIZE,
    `${workstationQuery}|${workstationStatus}`,
  );

  return (
    <div
      className={styles.tableViewWrap}
      role="region"
      aria-label="Accessible World Table View"
      data-testid="diorama-table-view"
    >
      {onToggleMemoryGraph ? (
        <div className={styles.tableViewTopBar}>
          <span className={styles.inspectorEmptyNote}>
            Accessible world overview with search, filters, and pagination.
          </span>
          <button
            type="button"
            className={styles.secondaryActionBtn}
            aria-pressed={memoryGraphOpen}
            onClick={onToggleMemoryGraph}
          >
            {memoryGraphOpen ? 'Hide Memory Graph' : 'Memory Graph'}
          </button>
        </div>
      ) : null}

      <section className={styles.tableSection} aria-labelledby="world-table-agents">
        <div className={styles.tableSectionHeader}>
          <h2 id="world-table-agents" className={styles.tableSectionTitle}>
            Live Agent Sessions (<span className={styles.tabular}>{filteredAgents.length}</span>
            {filteredAgents.length !== agents.length ? ` / ${agents.length}` : ''})
          </h2>
          {agents.length > 0 ? (
            <div className={styles.tableToolbar}>
              <input
                type="search"
                className={styles.tableFilterInput}
                value={agentQuery}
                onChange={(e) => setAgentQuery(e.target.value)}
                placeholder="Search sessions..."
                aria-label="Search live agent sessions"
              />
              <select
                className={styles.tableFilterSelect}
                value={agentStatus}
                onChange={(e) => setAgentStatus(e.target.value)}
                aria-label="Filter live agent sessions by status"
              >
                <option value="all">All statuses</option>
                {agentStatusOptions.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
        {agents.length === 0 ? (
          <p className={styles.inspectorEmptyNote}>
            No live agent sessions running.{' '}
            <Link className={styles.tableLink} to={href('/focus')}>
              Start a session in Focus →
            </Link>
          </p>
        ) : filteredAgents.length === 0 ? (
          <p className={styles.inspectorEmptyNote}>No sessions match the current search or status filter.</p>
        ) : (
          <>
            <table className={styles.accessibleTable}>
              <thead>
                <tr>
                  <th scope="col">Session</th>
                  <th scope="col">Identity</th>
                  <th scope="col">Role</th>
                  <th scope="col">Harness</th>
                  <th scope="col">Status</th>
                  <th scope="col">Workspace</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {agentsPagination.pageItems.map((agent) => (
                  <tr key={agent.id}>
                    <td>
                      <button
                        type="button"
                        className={styles.secondaryActionBtn}
                        onClick={() => onSelectAgent(agent.id)}
                      >
                        {agent.title}
                      </button>
                    </td>
                    <td>{agent.persistent ? 'Persistent' : 'Ephemeral'}</td>
                    <td>{agent.archetype.name}</td>
                    <td>{agent.thread.provider}</td>
                    <td>{statusLabelForAgent(agent.status, agent.attention.state)}</td>
                    <td>{agent.thread.cwd || agent.projectName}</td>
                    <td>
                      <Link className={styles.tableLink} to={href('/focus', { thread: agent.id })}>
                        Focus
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination pagination={agentsPagination} label="Live agent sessions" itemName="session" compact />
          </>
        )}
      </section>

      <section className={styles.tableSection} aria-labelledby="world-table-landmarks">
        <div className={styles.tableSectionHeader}>
          <h2 id="world-table-landmarks" className={styles.tableSectionTitle}>
            Engineering Village Landmarks
          </h2>
        </div>
        <table className={styles.accessibleTable}>
          <thead>
            <tr>
              <th scope="col">Landmark</th>
              <th scope="col">Purpose</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {VILLAGE_HOTSPOTS.map((spot) => (
              <tr key={spot.id}>
                <td>{spot.label}</td>
                <td>{spot.subtitle}</td>
                <td>
                  {spot.targetScene ? (
                    <button
                      type="button"
                      className={styles.secondaryActionBtn}
                      onClick={() => onSelectScene(spot.targetScene!)}
                    >
                      Enter {spot.label}
                    </button>
                  ) : spot.routePath ? (
                    <Link className={styles.tableLink} to={href(spot.routePath)}>
                      Open {spot.label}
                    </Link>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={styles.tableSection} aria-labelledby="world-table-merge-queue">
        <div className={styles.tableSectionHeader}>
          <h2 id="world-table-merge-queue" className={styles.tableSectionTitle}>
            Refinery Merge Queue (<span className={styles.tabular}>{filteredMergeQueue.length}</span>
            {filteredMergeQueue.length !== mergeQueue.length ? ` / ${mergeQueue.length}` : ''})
          </h2>
          {mergeQueue.length > 0 ? (
            <div className={styles.tableToolbar}>
              <input
                type="search"
                className={styles.tableFilterInput}
                value={mergeQuery}
                onChange={(e) => setMergeQuery(e.target.value)}
                placeholder="Search branches..."
                aria-label="Search merge queue"
              />
              <select
                className={styles.tableFilterSelect}
                value={mergeStatus}
                onChange={(e) => setMergeStatus(e.target.value)}
                aria-label="Filter merge queue by status"
              >
                <option value="all">All statuses</option>
                {mergeStatusOptions.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
        {mergeQueue.length === 0 ? (
          <p className={styles.inspectorEmptyNote}>No branches queued for merge.</p>
        ) : filteredMergeQueue.length === 0 ? (
          <p className={styles.inspectorEmptyNote}>No merge queue items match the current filter.</p>
        ) : (
          <>
            <table className={styles.accessibleTable}>
              <thead>
                <tr>
                  <th scope="col">Kind</th>
                  <th scope="col">Branch / Target</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {mergePagination.pageItems.map((item) => (
                  <tr key={item.id}>
                    <td>Merge Queue</td>
                    <td>{item.branch || item.member_id || item.id}</td>
                    <td>{item.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination
              pagination={mergePagination}
              label="Merge queue"
              itemName="branch"
              itemNamePlural="branches"
              compact
            />
          </>
        )}
      </section>

      <section className={styles.tableSection} aria-labelledby="world-table-ci-runs">
        <div className={styles.tableSectionHeader}>
          <h2 id="world-table-ci-runs" className={styles.tableSectionTitle}>
            CI Remediation Runs (<span className={styles.tabular}>{filteredCiRuns.length}</span>
            {filteredCiRuns.length !== ciRuns.length ? ` / ${ciRuns.length}` : ''})
          </h2>
          {ciRuns.length > 0 ? (
            <div className={styles.tableToolbar}>
              <input
                type="search"
                className={styles.tableFilterInput}
                value={ciQuery}
                onChange={(e) => setCiQuery(e.target.value)}
                placeholder="Search CI runs..."
                aria-label="Search CI remediation runs"
              />
              <select
                className={styles.tableFilterSelect}
                value={ciStatus}
                onChange={(e) => setCiStatus(e.target.value)}
                aria-label="Filter CI remediation runs by status"
              >
                <option value="all">All statuses</option>
                {ciStatusOptions.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
        {ciRuns.length === 0 ? (
          <p className={styles.inspectorEmptyNote}>No active CI remediation runs.</p>
        ) : filteredCiRuns.length === 0 ? (
          <p className={styles.inspectorEmptyNote}>No CI runs match the current filter.</p>
        ) : (
          <>
            <table className={styles.accessibleTable}>
              <thead>
                <tr>
                  <th scope="col">Kind</th>
                  <th scope="col">PR / Target</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {ciPagination.pageItems.map((run) => (
                  <tr key={run.id}>
                    <td>CI Remediation</td>
                    <td>{run.pr_ref || run.id}</td>
                    <td>{run.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination pagination={ciPagination} label="CI remediation runs" itemName="run" compact />
          </>
        )}
      </section>

      <section className={styles.tableSection} aria-labelledby="world-table-creative">
        <div className={styles.tableSectionHeader}>
          <h2 id="world-table-creative" className={styles.tableSectionTitle}>
            Creative &amp; Social Studio Workstations (<span className={styles.tabular}>{creativeSeats.length}</span>{' '}
            active)
          </h2>
          <div className={styles.tableToolbar}>
            <input
              type="search"
              className={styles.tableFilterInput}
              value={workstationQuery}
              onChange={(e) => setWorkstationQuery(e.target.value)}
              placeholder="Search workstations..."
              aria-label="Search studio workstations"
            />
            <select
              className={styles.tableFilterSelect}
              value={workstationStatus}
              onChange={(e) => setWorkstationStatus(e.target.value)}
              aria-label="Filter studio workstations by status"
            >
              <option value="all">All seats</option>
              <option value="active">Active</option>
              <option value="standby">Standby</option>
            </select>
          </div>
        </div>
        {filteredWorkstations.length === 0 ? (
          <p className={styles.inspectorEmptyNote}>No workstations match the current filter.</p>
        ) : (
          <>
            <table className={styles.accessibleTable}>
              <thead>
                <tr>
                  <th scope="col">Workstation</th>
                  <th scope="col">Collaborator</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {workstationPagination.pageItems.map(({ ws, seat, statusText }) => (
                  <tr key={ws.id}>
                    <td>{ws.label}</td>
                    <td>{seat ? seat.name : 'Open seat'}</td>
                    <td>{seat ? seat.role : ws.subtitle}</td>
                    <td>{statusText}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination pagination={workstationPagination} label="Studio workstations" itemName="workstation" compact />
          </>
        )}
      </section>
    </div>
  );
}
