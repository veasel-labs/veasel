import { Link } from 'react-router';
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
  onSelectAgent: (sessionId: string) => void;
  onSelectScene: (scene: DioramaSceneId) => void;
}

export function DioramaTableView({
  agents,
  creativeSeats,
  snapshot,
  href,
  onSelectAgent,
  onSelectScene,
}: DioramaTableViewProps) {
  const snapshotTeamwork = Array.isArray(snapshot.teamwork) ? snapshot.teamwork : [];
  const mergeQueue = snapshotTeamwork.flatMap((entry) => (Array.isArray(entry.mergeQueue) ? entry.mergeQueue : []));
  const ciRuns = snapshotTeamwork.flatMap((entry) => (Array.isArray(entry.ciRemediations) ? entry.ciRemediations : []));

  return (
    <div
      className={styles.tableViewWrap}
      role="region"
      aria-label="Accessible World Table View"
      data-testid="diorama-table-view"
    >
      <section className={styles.tableSection} aria-labelledby="world-table-agents">
        <h2 id="world-table-agents" className={styles.tableSectionTitle}>
          Live Agent Sessions (<span className={styles.tabular}>{agents.length}</span>)
        </h2>
        {agents.length === 0 ? (
          <p className={styles.inspectorEmptyNote}>
            No live agent sessions running.{' '}
            <Link className={styles.tableLink} to={href('/focus')}>
              Start a session in Focus →
            </Link>
          </p>
        ) : (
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
              {agents.map((agent) => (
                <tr key={agent.id}>
                  <td>
                    <button type="button" className={styles.secondaryActionBtn} onClick={() => onSelectAgent(agent.id)}>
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
        )}
      </section>

      <section className={styles.tableSection} aria-labelledby="world-table-landmarks">
        <h2 id="world-table-landmarks" className={styles.tableSectionTitle}>
          Engineering Village Landmarks
        </h2>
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

      <section className={styles.tableSection} aria-labelledby="world-table-forge">
        <h2 id="world-table-forge" className={styles.tableSectionTitle}>
          Refinery Forge (<span className={styles.tabular}>{mergeQueue.length}</span> queued ·{' '}
          <span className={styles.tabular}>{ciRuns.length}</span> CI)
        </h2>
        {mergeQueue.length === 0 && ciRuns.length === 0 ? (
          <p className={styles.inspectorEmptyNote}>No branches queued for merge or active CI remediation runs.</p>
        ) : (
          <table className={styles.accessibleTable}>
            <thead>
              <tr>
                <th scope="col">Kind</th>
                <th scope="col">Branch / Target</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {mergeQueue.map((item) => (
                <tr key={item.id}>
                  <td>Merge Queue</td>
                  <td>{item.branch || item.member_id || item.id}</td>
                  <td>{item.status}</td>
                </tr>
              ))}
              {ciRuns.map((run) => (
                <tr key={run.id}>
                  <td>CI Remediation</td>
                  <td>{run.pr_ref || run.id}</td>
                  <td>{run.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className={styles.tableSection} aria-labelledby="world-table-creative">
        <h2 id="world-table-creative" className={styles.tableSectionTitle}>
          Creative &amp; Social Studio Workstations (<span className={styles.tabular}>{creativeSeats.length}</span>{' '}
          active)
        </h2>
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
            {CREATIVE_STUDIO_WORKSTATIONS.map((ws) => {
              const seat = creativeSeats.find((item) => item.workstationId === ws.id);
              return (
                <tr key={ws.id}>
                  <td>{ws.label}</td>
                  <td>{seat ? seat.name : 'Open seat'}</td>
                  <td>{seat ? seat.role : ws.subtitle}</td>
                  <td>{seat ? `${seat.status} (${seat.runner})` : 'Standby'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
