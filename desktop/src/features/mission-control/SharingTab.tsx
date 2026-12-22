import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useBackend } from '../../data/backend';
import {
  acceptOrgInvite,
  addOrgMember,
  createOrg,
  createOrgInvite,
  createOrgTeam,
  createSharedFleet,
  deleteOrgSecret,
  deleteSharedFleet,
  drainRunnerNode,
  exportSharedFleet,
  importSharedFleet,
  launchSharedFleet,
  putOrgSecret,
  registerRunnerNode,
  removeOrgMember,
  removeRunnerNode,
  revokeOrgInvite,
  shareFleet,
  useEnterpriseAudit,
  useOrgInvites,
  useOrgMembers,
  useOrgSecrets,
  useOrgTeams,
  useOrganizations,
  useRunnerNodes,
  useSharedFleets,
  type FleetHandoffMode,
  type FleetVisibility,
  type OrgRole,
  type PortableFleetBundle,
  type SharedFleetRecord,
} from '../../data/enterprise';
import { useUniversalProjects } from '../../data/unified';
import { formatWhen } from '../../lib/format';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  Button,
  ButtonRow,
  Dialog,
  EmptyState,
  Field,
  Panel,
  Select,
  StatusBadge,
  TextArea,
  TextInput,
  useReceipts,
  type Tone,
} from '../../ui';
import styles from './missionControl.module.css';

function nodeTone(status: string): Tone {
  if (status === 'online') return 'ok';
  if (status === 'busy') return 'info';
  if (status === 'draining') return 'warn';
  return 'err';
}

function formatEpoch(sec: number | undefined): string {
  if (!sec || sec <= 0) return 'never';
  const d = new Date(sec > 1e12 ? sec : sec * 1000);
  if (Number.isNaN(d.getTime())) return String(sec);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function SharingTab() {
  const { client } = useBackend();
  const { context } = useSessionContext();
  const qc = useQueryClient();
  const { push: pushReceipt } = useReceipts();

  const orgsQuery = useOrganizations();
  const orgs = useMemo(() => (Array.isArray(orgsQuery.data?.orgs) ? orgsQuery.data.orgs : []), [orgsQuery.data]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>('');
  const activeOrgId = selectedOrgId && orgs.some((o) => o.id === selectedOrgId) ? selectedOrgId : (orgs[0]?.id ?? '');

  const membersQuery = useOrgMembers(activeOrgId);
  const teamsQuery = useOrgTeams(activeOrgId);
  const invitesQuery = useOrgInvites(activeOrgId);
  const secretsQuery = useOrgSecrets(activeOrgId);
  const fleetsQuery = useSharedFleets(activeOrgId || undefined);
  const nodesQuery = useRunnerNodes(activeOrgId || undefined);
  const auditQuery = useEnterpriseAudit(activeOrgId || undefined);
  const projectsQuery = useUniversalProjects(context.workspace, { enabled: typeof client?.projects === 'function' });

  const members = Array.isArray(membersQuery.data?.members) ? membersQuery.data.members : [];
  const teams = Array.isArray(teamsQuery.data?.teams) ? teamsQuery.data.teams : [];
  const invites = Array.isArray(invitesQuery.data?.invites) ? invitesQuery.data.invites : [];
  const orgSecrets = Array.isArray(secretsQuery.data?.secrets) ? secretsQuery.data.secrets : [];
  const fleets = Array.isArray(fleetsQuery.data?.fleets) ? fleetsQuery.data.fleets : [];
  const nodes = useMemo(
    () => (Array.isArray(nodesQuery.data?.nodes) ? nodesQuery.data.nodes : []),
    [nodesQuery.data?.nodes],
  );
  const auditEvents = Array.isArray(auditQuery.data?.events) ? auditQuery.data.events : [];
  const projects = Array.isArray(projectsQuery.data?.projects) ? projectsQuery.data.projects : [];

  const [nodeLabelFilter, setNodeLabelFilter] = useState('');
  const filteredNodes = useMemo(() => {
    const q = nodeLabelFilter.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        n.hostname.toLowerCase().includes(q) ||
        (n.labels ?? []).some((l) => l.toLowerCase().includes(q)),
    );
  }, [nodeLabelFilter, nodes]);

  // Create Org dialog
  const [orgDialogOpen, setOrgDialogOpen] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [orgSlug, setOrgSlug] = useState('');

  // Add Member / Team / Invite state
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<OrgRole>('member');
  const [teamName, setTeamName] = useState('');
  const [teamSlug, setTeamSlug] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<OrgRole>('member');
  const [acceptInviteCodeInput, setAcceptInviteCodeInput] = useState('');
  const [acceptInviteDisplayName, setAcceptInviteDisplayName] = useState('');
  const [secretNameInput, setSecretNameInput] = useState('');
  const [secretValueInput, setSecretValueInput] = useState('');
  const [secretScopeKind, setSecretScopeKind] = useState<'org' | 'team' | 'fleet' | 'project'>('org');
  const [issuedSecretNote, setIssuedSecretNote] = useState<string | null>(null);

  // Fleet create / import / launch dialogs
  const [fleetDialogOpen, setFleetDialogOpen] = useState(false);
  const [fleetName, setFleetName] = useState('');
  const [fleetSlug, setFleetSlug] = useState('');
  const [fleetDesc, setFleetDesc] = useState('');
  const [fleetHandoff, setFleetHandoff] = useState<FleetHandoffMode>('leader');
  const [fleetVisibility, setFleetVisibility] = useState<FleetVisibility>('org');
  const [fleetPolicy, setFleetPolicy] = useState('ask');

  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importJson, setImportJson] = useState('');
  const [exportedBundle, setExportedBundle] = useState<string | null>(null);

  const [launchTarget, setLaunchTarget] = useState<SharedFleetRecord | null>(null);
  const [launchProjectId, setLaunchProjectId] = useState('');
  const [launchNodeId, setLaunchNodeId] = useState('');
  const [launchPrompt, setLaunchPrompt] = useState('');

  // Register Runner Node dialog
  const [nodeDialogOpen, setNodeDialogOpen] = useState(false);
  const [nodeName, setNodeName] = useState('');
  const [nodeLabels, setNodeLabels] = useState('linux, gpu');
  const [nodeMaxRuns, setNodeMaxRuns] = useState('4');
  const [nodeTokenReceipt, setNodeTokenReceipt] = useState<{ name: string; token: string } | null>(null);

  const invalidateEnterprise = async () => {
    await qc.invalidateQueries({ queryKey: ['enterprise'] });
  };

  const handleCreateOrg = async () => {
    const name = orgName.trim();
    const slug = (orgSlug.trim() || name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')).replace(/^-|-$/g, '');
    if (!name || !slug) return;
    try {
      const res = await createOrg({ name, slug });
      setSelectedOrgId(res.org.id);
      setOrgDialogOpen(false);
      setOrgName('');
      setOrgSlug('');
      await invalidateEnterprise();
      pushReceipt({ tone: 'ok', title: `Created organization "${res.org.name}"` });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Create organization failed',
        detail: err instanceof Error ? err.message : 'Unable to create organization.',
      });
    }
  };

  const handleAddMember = async () => {
    if (!activeOrgId || !memberEmail.trim()) return;
    try {
      const res = await addOrgMember(activeOrgId, { email: memberEmail.trim(), role: memberRole });
      setMemberEmail('');
      if (res.token) {
        setIssuedSecretNote(`Issued member token for ${res.member.email}: ${res.token}`);
      }
      await invalidateEnterprise();
      pushReceipt({ tone: 'ok', title: `Added member ${res.member.email}` });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Add member failed',
        detail: err instanceof Error ? err.message : 'Unable to add member.',
      });
    }
  };

  const handleCreateTeam = async () => {
    if (!activeOrgId || !teamName.trim()) return;
    const slug = (
      teamSlug.trim() ||
      teamName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
    ).replace(/^-|-$/g, '');
    try {
      const res = await createOrgTeam(activeOrgId, { name: teamName.trim(), slug });
      setTeamName('');
      setTeamSlug('');
      await invalidateEnterprise();
      pushReceipt({ tone: 'ok', title: `Created team "${res.team.name}"` });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Create team failed',
        detail: err instanceof Error ? err.message : 'Unable to create team.',
      });
    }
  };

  const handleCreateInvite = async () => {
    if (!activeOrgId || !inviteEmail.trim()) return;
    try {
      const res = await createOrgInvite(activeOrgId, { email: inviteEmail.trim(), role: inviteRole });
      setInviteEmail('');
      if (res.code) {
        setIssuedSecretNote(`Invite code for ${res.invite.email}: ${res.code}`);
      }
      await invalidateEnterprise();
      pushReceipt({ tone: 'ok', title: `Created invite for ${res.invite.email}` });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Create invite failed',
        detail: err instanceof Error ? err.message : 'Unable to create invite.',
      });
    }
  };

  const handleAcceptInvite = async () => {
    const code = acceptInviteCodeInput.trim();
    if (!code) return;
    try {
      const res = await acceptOrgInvite(code, {
        ...(acceptInviteDisplayName.trim() ? { display_name: acceptInviteDisplayName.trim() } : {}),
      });
      setAcceptInviteCodeInput('');
      setAcceptInviteDisplayName('');
      if (res.token) {
        setIssuedSecretNote(`Accepted invite. Save your issued member token once: ${res.token}`);
      }
      await invalidateEnterprise();
      pushReceipt({ tone: 'ok', title: 'Accepted organization invite' });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Accept invite failed',
        detail: err instanceof Error ? err.message : 'Unable to accept invite code.',
      });
    }
  };

  const handleAddOrgSecret = async () => {
    if (!activeOrgId || !secretNameInput.trim() || !secretValueInput) return;
    try {
      const res = await putOrgSecret(activeOrgId, {
        name: secretNameInput.trim(),
        value: secretValueInput,
        scope_kind: secretScopeKind,
        scope_id: activeOrgId,
      });
      setSecretNameInput('');
      setSecretValueInput('');
      await invalidateEnterprise();
      pushReceipt({ tone: 'ok', title: `Saved sealed secret "${res.secret.name}"` });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Save org secret failed',
        detail: err instanceof Error ? err.message : 'Unable to store sealed secret.',
      });
    }
  };

  const handleCreateFleet = async () => {
    const name = fleetName.trim();
    const slug = (fleetSlug.trim() || name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')).replace(/^-|-$/g, '');
    if (!name || !slug) return;
    try {
      const res = await createSharedFleet({
        org_id: activeOrgId || undefined,
        name,
        slug,
        description: fleetDesc.trim(),
        handoff_mode: fleetHandoff,
        execution_policy: fleetPolicy,
        visibility: fleetVisibility,
        members: [
          {
            name: 'Architect Lead',
            role: 'leader',
            specialty: 'Planning & delegation',
            execution_policy: fleetPolicy,
          },
          {
            name: 'Implementer',
            role: 'implementer',
            specialty: 'Code edits & tests',
            execution_policy: fleetPolicy,
          },
        ],
      });
      setFleetDialogOpen(false);
      setFleetName('');
      setFleetSlug('');
      setFleetDesc('');
      await invalidateEnterprise();
      pushReceipt({ tone: 'ok', title: `Created shared fleet "${res.fleet.name}"` });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Create fleet failed',
        detail: err instanceof Error ? err.message : 'Unable to create shared fleet.',
      });
    }
  };

  const handleExportFleet = async (fleetId: string) => {
    try {
      const bundle = await exportSharedFleet(fleetId);
      const formatted = JSON.stringify(bundle, null, 2);
      setExportedBundle(formatted);
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(formatted).catch(() => undefined);
      }
      pushReceipt({ tone: 'ok', title: 'Exported veasel.fleet.json bundle' });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Export fleet failed',
        detail: err instanceof Error ? err.message : 'Unable to export fleet.',
      });
    }
  };

  const handleImportFleet = async () => {
    try {
      const parsed = JSON.parse(importJson) as PortableFleetBundle;
      const res = await importSharedFleet(parsed, activeOrgId || undefined);
      setImportDialogOpen(false);
      setImportJson('');
      await invalidateEnterprise();
      pushReceipt({ tone: 'ok', title: `Imported fleet "${res.fleet.name}"` });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Import fleet failed',
        detail: err instanceof Error ? err.message : 'Invalid veasel.fleet.json payload.',
      });
    }
  };

  const handleLaunchFleet = async () => {
    if (!launchTarget || !launchPrompt.trim()) return;
    try {
      const res = await launchSharedFleet(launchTarget.id, {
        project_id: launchProjectId || undefined,
        node_id: launchNodeId || undefined,
        prompt: launchPrompt.trim(),
      });
      setLaunchTarget(null);
      setLaunchPrompt('');
      pushReceipt({
        tone: 'ok',
        title: `Launched "${launchTarget.name}"`,
        detail: res.lease_id ? `Dispatched lease ${res.lease_id}` : `Session ${res.session_id || 'started'}`,
      });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Launch fleet failed',
        detail: err instanceof Error ? err.message : 'Unable to launch fleet.',
      });
    }
  };

  const handleRegisterNode = async () => {
    if (!nodeName.trim()) return;
    try {
      const res = await registerRunnerNode({
        org_id: activeOrgId || undefined,
        name: nodeName.trim(),
        labels: nodeLabels
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        max_concurrent_runs: Number.parseInt(nodeMaxRuns, 10) || 4,
      });
      setNodeTokenReceipt({ name: res.node.name, token: res.token });
      setNodeDialogOpen(false);
      setNodeName('');
      await invalidateEnterprise();
      pushReceipt({ tone: 'ok', title: `Registered runner node "${res.node.name}"` });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Register runner node failed',
        detail: err instanceof Error ? err.message : 'Unable to register node.',
      });
    }
  };

  return (
    <div className={styles.subView}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <label className={styles.inlineFilter}>
            <span className={styles.inlineFilterLabel}>Organization</span>
            <select
              aria-label="Select organization"
              className={styles.compactSelect}
              value={activeOrgId}
              onChange={(e) => setSelectedOrgId(e.target.value)}
            >
              {orgs.length === 0 ? <option value="">Default local workspace</option> : null}
              {orgs.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} ({org.slug})
                </option>
              ))}
            </select>
          </label>
          <StatusBadge tone="idle" label={`${fleets.length} ${fleets.length === 1 ? 'fleet' : 'fleets'}`} />
          <StatusBadge
            tone={nodes.some((n) => n.status === 'online') ? 'ok' : 'idle'}
            label={`${nodes.filter((n) => n.status === 'online' || n.status === 'busy').length}/${nodes.length} nodes online`}
          />
        </div>
        <div className={styles.toolbarRight}>
          <Button size="sm" variant="secondary" onClick={() => setOrgDialogOpen(true)}>
            + New Org
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setImportDialogOpen(true)}>
            Import Fleet JSON
          </Button>
          <Button size="sm" variant="primary" onClick={() => setFleetDialogOpen(true)}>
            + New Shared Fleet
          </Button>
          <Button size="sm" variant="primary" onClick={() => setNodeDialogOpen(true)}>
            + Register Node
          </Button>
        </div>
      </div>

      {issuedSecretNote ? (
        <Panel
          title="One-time credential issued"
          tone="notice"
          actions={
            <Button size="sm" variant="ghost" onClick={() => setIssuedSecretNote(null)}>
              Dismiss
            </Button>
          }
        >
          <p className={styles.mono}>{issuedSecretNote}</p>
        </Panel>
      ) : null}

      {nodeTokenReceipt ? (
        <Panel
          title={`Runner node token for ${nodeTokenReceipt.name}`}
          tone="notice"
          actions={
            <Button size="sm" variant="ghost" onClick={() => setNodeTokenReceipt(null)}>
              Dismiss
            </Button>
          }
        >
          <div className={styles.list}>
            <p className={styles.rowDetail}>Save this token once. Start the remote runner daemon with:</p>
            <pre className={styles.codePre}>
              {`veasel node run --server ${typeof window !== 'undefined' ? window.location.origin : 'https://veasel.example.com'} --token ${nodeTokenReceipt.token} --workspace-root /var/lib/veasel-runner`}
            </pre>
          </div>
        </Panel>
      ) : null}

      {exportedBundle ? (
        <Panel
          title="Exported veasel.fleet.json"
          actions={
            <Button size="sm" variant="ghost" onClick={() => setExportedBundle(null)}>
              Close
            </Button>
          }
        >
          <pre className={styles.codePre}>{exportedBundle}</pre>
        </Panel>
      ) : null}

      <div className={styles.columns}>
        <div className={styles.column}>
          <Panel
            title="Shared Agent Fleets & Squads"
            meta="Reusable multi-agent squads with leader/direct handoff & portable export"
          >
            {fleets.length === 0 ? (
              <EmptyState
                title="No shared fleets or squads yet."
                action={
                  <Button size="sm" variant="primary" onClick={() => setFleetDialogOpen(true)}>
                    + New Shared Fleet
                  </Button>
                }
              >
                Bundle specialist roles, prompts, skills, and execution policy into reusable team fleets.
              </EmptyState>
            ) : (
              <div className={styles.list}>
                {fleets.map((fleet) => {
                  const fleetMembers = Array.isArray(fleet.members) ? fleet.members : [];
                  const sharedTeamIds = Array.isArray(fleet.shared_team_ids) ? fleet.shared_team_ids : [];
                  return (
                    <div key={fleet.id} className={styles.rowCard}>
                      <div className={styles.rowMain}>
                        <div className={styles.rowTitleLine}>
                          <StatusBadge tone="info" label={fleet.handoff_mode} />
                          <StatusBadge tone={fleet.visibility === 'org' ? 'ok' : 'idle'} label={fleet.visibility} />
                          <span className={styles.rowTitle}>{fleet.name}</span>
                          <span className={styles.mono}>@{fleet.slug}</span>
                        </div>
                        <span className={styles.rowDetail}>
                          {fleetMembers.length} member(s) · policy:{fleet.execution_policy} · max{' '}
                          {fleet.max_handoff_rounds} rounds{fleet.description ? ` · ${fleet.description}` : ''}
                        </span>
                      </div>
                      <div className={styles.rowActions}>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => {
                            setLaunchTarget(fleet);
                            setLaunchProjectId(projects[0]?.id ?? '');
                          }}
                        >
                          Launch
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            void shareFleet(fleet.id, {
                              visibility: fleet.visibility === 'org' ? 'team' : 'org',
                              shared_team_ids: sharedTeamIds,
                            }).then(() => invalidateEnterprise())
                          }
                        >
                          {fleet.visibility === 'org' ? 'Set Team' : 'Share Org'}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void handleExportFleet(fleet.id)}>
                          Export
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => void deleteSharedFleet(fleet.id).then(() => invalidateEnterprise())}
                        >
                          Delete
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>

          <Panel
            title="Remote Runner Nodes"
            meta="Distributed execution workers polling /v1/nodes/:id/claim"
            actions={
              <input
                type="search"
                className={styles.compactSelect}
                aria-label="Filter runner nodes by label"
                placeholder="Filter label..."
                value={nodeLabelFilter}
                onChange={(e) => setNodeLabelFilter(e.target.value)}
              />
            }
          >
            {filteredNodes.length === 0 ? (
              <EmptyState title="No remote runner nodes registered.">
                Register a node to dispatch fleet and project runs onto remote self-hosted compute.
              </EmptyState>
            ) : (
              <div className={styles.list}>
                {filteredNodes.map((node) => (
                  <div key={node.id} className={styles.rowCard}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitleLine}>
                        <StatusBadge tone={nodeTone(node.status)} label={node.status} />
                        <span className={styles.rowTitle}>{node.name}</span>
                        <span className={styles.mono}>
                          {node.os}/{node.arch}
                        </span>
                      </div>
                      <span className={styles.rowDetail}>
                        {node.hostname || node.id} · {node.active_runs}/{node.max_concurrent_runs} active · heartbeat{' '}
                        {formatEpoch(node.last_heartbeat_at)}
                        {node.labels?.length ? ` · labels: ${node.labels.join(', ')}` : ''}
                      </span>
                    </div>
                    <div className={styles.rowActions}>
                      {node.status !== 'draining' && node.status !== 'offline' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void drainRunnerNode(node.id).then(() => invalidateEnterprise())}
                        >
                          Drain
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => void removeRunnerNode(node.id).then(() => invalidateEnterprise())}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>

        <div className={styles.column}>
          <Panel title="Organization Members & Teams" meta={activeOrgId || 'No org selected'}>
            {!activeOrgId ? (
              <EmptyState
                title="Create an organization to manage teams and RBAC members."
                action={
                  <Button size="sm" variant="primary" onClick={() => setOrgDialogOpen(true)}>
                    + New Org
                  </Button>
                }
              />
            ) : (
              <div className={styles.list}>
                <div className={styles.formSection}>
                  <div className={styles.formGrid}>
                    <Field label="Member email">
                      {(control) => (
                        <TextInput
                          {...control}
                          aria-label="New member email"
                          placeholder="dev@company.com"
                          value={memberEmail}
                          onChange={(e) => setMemberEmail(e.target.value)}
                        />
                      )}
                    </Field>
                    <Field label="Role">
                      {(control) => (
                        <Select
                          {...control}
                          aria-label="New member role"
                          value={memberRole}
                          onChange={(e) => setMemberRole(e.target.value as OrgRole)}
                        >
                          <option value="admin">admin</option>
                          <option value="member">member</option>
                          <option value="viewer">viewer</option>
                          <option value="guest">guest</option>
                        </Select>
                      )}
                    </Field>
                    <div className={styles.formActionEnd}>
                      <Button size="sm" variant="primary" onClick={() => void handleAddMember()}>
                        Add Member
                      </Button>
                    </div>
                  </div>
                </div>

                {members.map((m) => (
                  <div key={m.user_id} className={styles.rowCard}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitleLine}>
                        <StatusBadge tone="info" label={m.role} />
                        <span className={styles.rowTitle}>{m.display_name || m.email}</span>
                      </div>
                      <span className={styles.rowDetail}>
                        {m.email} · {m.status}
                        {m.token_prefix ? ` · ${m.token_prefix}...` : ''}
                      </span>
                    </div>
                    <div className={styles.rowActions}>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void removeOrgMember(activeOrgId, m.user_id).then(() => invalidateEnterprise())}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                ))}

                <div className={styles.formSection}>
                  <div className={styles.formGrid}>
                    <Field label="Team name">
                      {(control) => (
                        <TextInput
                          {...control}
                          aria-label="New team name"
                          placeholder="Platform Team"
                          value={teamName}
                          onChange={(e) => setTeamName(e.target.value)}
                        />
                      )}
                    </Field>
                    <Field label="Team slug">
                      {(control) => (
                        <TextInput
                          {...control}
                          aria-label="New team slug"
                          mono
                          placeholder="platform"
                          value={teamSlug}
                          onChange={(e) => setTeamSlug(e.target.value)}
                        />
                      )}
                    </Field>
                    <div className={styles.formActionEnd}>
                      <Button size="sm" variant="secondary" onClick={() => void handleCreateTeam()}>
                        + Add Team
                      </Button>
                    </div>
                  </div>
                </div>
                {teams.map((t) => (
                  <div key={t.id} className={styles.rowCard}>
                    <div className={styles.rowMain}>
                      <span className={styles.rowTitle}>{t.name}</span>
                      <span className={styles.rowDetail}>
                        @{t.slug} · {t.member_ids?.length ?? 0}{' '}
                        {(t.member_ids?.length ?? 0) === 1 ? 'member' : 'members'}
                      </span>
                    </div>
                  </div>
                ))}

                <div className={styles.formSection}>
                  <div className={styles.formGrid}>
                    <Field label="Invite email">
                      {(control) => (
                        <TextInput
                          {...control}
                          aria-label="Invite email"
                          placeholder="contractor@partner.dev"
                          value={inviteEmail}
                          onChange={(e) => setInviteEmail(e.target.value)}
                        />
                      )}
                    </Field>
                    <Field label="Invite role">
                      {(control) => (
                        <Select
                          {...control}
                          aria-label="Invite role"
                          value={inviteRole}
                          onChange={(e) => setInviteRole(e.target.value as OrgRole)}
                        >
                          <option value="member">member</option>
                          <option value="viewer">viewer</option>
                          <option value="guest">guest</option>
                        </Select>
                      )}
                    </Field>
                    <div className={styles.formActionEnd}>
                      <Button size="sm" variant="secondary" onClick={() => void handleCreateInvite()}>
                        Create Invite
                      </Button>
                    </div>
                  </div>
                </div>
                {invites.map((inv) => (
                  <div key={inv.id} className={styles.rowCard}>
                    <div className={styles.rowMain}>
                      <span className={styles.rowTitle}>{inv.email}</span>
                      <span className={styles.rowDetail}>
                        role:{inv.role} · {inv.revoked_at ? 'revoked' : inv.accepted_at ? 'accepted' : 'pending'}
                      </span>
                    </div>
                    {!inv.revoked_at && !inv.accepted_at ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void revokeOrgInvite(activeOrgId, inv.id).then(() => invalidateEnterprise())}
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </div>
                ))}

                <div className={styles.formSection}>
                  <div className={styles.formGrid}>
                    <Field label="Sealed secret name">
                      {(control) => (
                        <TextInput
                          {...control}
                          mono
                          aria-label="Org secret name"
                          placeholder="GITHUB_PAT"
                          value={secretNameInput}
                          onChange={(e) => setSecretNameInput(e.target.value)}
                        />
                      )}
                    </Field>
                    <Field label="Write-only secret value">
                      {(control) => (
                        <TextInput
                          {...control}
                          type="password"
                          aria-label="Org secret value"
                          placeholder="Secret value"
                          value={secretValueInput}
                          onChange={(e) => setSecretValueInput(e.target.value)}
                        />
                      )}
                    </Field>
                    <Field label="Scope">
                      {(control) => (
                        <Select
                          {...control}
                          aria-label="Org secret scope"
                          value={secretScopeKind}
                          onChange={(e) => setSecretScopeKind(e.target.value as 'org' | 'team' | 'fleet' | 'project')}
                        >
                          <option value="org">org</option>
                          <option value="team">team</option>
                          <option value="fleet">fleet</option>
                          <option value="project">project</option>
                        </Select>
                      )}
                    </Field>
                    <div className={styles.formActionEnd}>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={!secretNameInput.trim() || !secretValueInput}
                        onClick={() => void handleAddOrgSecret()}
                      >
                        Save Secret
                      </Button>
                    </div>
                  </div>
                </div>
                {orgSecrets.map((sec) => (
                  <div key={sec.id} className={styles.rowCard}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitleLine}>
                        <StatusBadge tone="info" label={sec.scope_kind} />
                        <span className={styles.rowTitle}>{sec.name}</span>
                      </div>
                      <span className={styles.rowDetail}>
                        key: {sec.key_id} · updated {sec.updated_at}
                      </span>
                    </div>
                    <div className={styles.rowActions}>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => void deleteOrgSecret(activeOrgId, sec.id).then(() => invalidateEnterprise())}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className={styles.formSection}>
              <div className={styles.formGrid}>
                <Field label="Accept Invite Code">
                  {(control) => (
                    <TextInput
                      {...control}
                      mono
                      aria-label="Accept invite code"
                      placeholder="vs_inv_..."
                      value={acceptInviteCodeInput}
                      onChange={(e) => setAcceptInviteCodeInput(e.target.value)}
                    />
                  )}
                </Field>
                <Field label="Display name (optional)">
                  {(control) => (
                    <TextInput
                      {...control}
                      aria-label="Invite display name"
                      placeholder="Your name"
                      value={acceptInviteDisplayName}
                      onChange={(e) => setAcceptInviteDisplayName(e.target.value)}
                    />
                  )}
                </Field>
                <div className={styles.formActionEnd}>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!acceptInviteCodeInput.trim()}
                    onClick={() => void handleAcceptInvite()}
                  >
                    Accept Invite
                  </Button>
                </div>
              </div>
            </div>
          </Panel>

          <Panel
            title="Enterprise Audit Log"
            meta={`${auditEvents.length} recent ${auditEvents.length === 1 ? 'event' : 'events'}`}
          >
            {auditEvents.length === 0 ? (
              <p className={styles.emptyNote}>No enterprise audit events recorded yet.</p>
            ) : (
              <div className={styles.list}>
                {auditEvents.slice(0, 12).map((evt) => (
                  <div key={evt.id} className={styles.rowCard}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitleLine}>
                        <StatusBadge tone="idle" label={evt.actor_role} />
                        <span className={styles.rowTitle}>{evt.action}</span>
                      </div>
                      <span className={styles.rowDetail}>
                        {evt.actor_id} {'->'} {evt.target_kind}:{evt.target_id} ·{' '}
                        <time dateTime={evt.created_at} title={evt.created_at}>
                          {formatWhen(evt.created_at)}
                        </time>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>

      {/* Create Organization Dialog */}
      <Dialog
        open={orgDialogOpen}
        onClose={() => setOrgDialogOpen(false)}
        title="New Organization"
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setOrgDialogOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" disabled={!orgName.trim()} onClick={() => void handleCreateOrg()}>
              Create Org
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <Field label="Organization name">
            {(control) => (
              <TextInput
                {...control}
                value={orgName}
                placeholder="Acme Robotics"
                onChange={(e) => setOrgName(e.target.value)}
              />
            )}
          </Field>
          <Field label="Slug">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={orgSlug}
                placeholder="acme-robotics"
                onChange={(e) => setOrgSlug(e.target.value)}
              />
            )}
          </Field>
        </div>
      </Dialog>

      {/* Create Shared Fleet Dialog */}
      <Dialog
        open={fleetDialogOpen}
        onClose={() => setFleetDialogOpen(false)}
        title="New Shared Agent Fleet / Squad"
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setFleetDialogOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" disabled={!fleetName.trim()} onClick={() => void handleCreateFleet()}>
              Create Fleet
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <Field label="Fleet / Squad name">
            {(control) => (
              <TextInput
                {...control}
                value={fleetName}
                placeholder="Security Review Squad"
                onChange={(e) => setFleetName(e.target.value)}
              />
            )}
          </Field>
          <div className={styles.formGrid}>
            <Field label="Slug">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={fleetSlug}
                  placeholder="security-review"
                  onChange={(e) => setFleetSlug(e.target.value)}
                />
              )}
            </Field>
            <Field label="Handoff mode">
              {(control) => (
                <Select
                  {...control}
                  value={fleetHandoff}
                  onChange={(e) => setFleetHandoff(e.target.value as FleetHandoffMode)}
                >
                  <option value="leader">Leader-coordinated</option>
                  <option value="direct">Direct peer handoff</option>
                </Select>
              )}
            </Field>
            <Field label="Visibility">
              {(control) => (
                <Select
                  {...control}
                  value={fleetVisibility}
                  onChange={(e) => setFleetVisibility(e.target.value as FleetVisibility)}
                >
                  <option value="org">Organization</option>
                  <option value="team">Teams only</option>
                  <option value="private">Private</option>
                </Select>
              )}
            </Field>
            <Field label="Execution policy">
              {(control) => (
                <Select {...control} value={fleetPolicy} onChange={(e) => setFleetPolicy(e.target.value)}>
                  <option value="ask">ask</option>
                  <option value="auto-edit">auto-edit</option>
                  <option value="sandbox-auto">sandbox-auto</option>
                </Select>
              )}
            </Field>
          </div>
          <Field label="Description">
            {(control) => (
              <TextArea
                {...control}
                rows={3}
                value={fleetDesc}
                placeholder="Reviews security boundaries, runs test suites, and verifies diffs."
                onChange={(e) => setFleetDesc(e.target.value)}
              />
            )}
          </Field>
        </div>
      </Dialog>

      {/* Import Fleet JSON Dialog */}
      <Dialog
        open={importDialogOpen}
        onClose={() => setImportDialogOpen(false)}
        title="Import veasel.fleet.json"
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setImportDialogOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" disabled={!importJson.trim()} onClick={() => void handleImportFleet()}>
              Import Fleet
            </Button>
          </ButtonRow>
        }
      >
        <Field label="Portable fleet JSON">
          {(control) => (
            <TextArea
              {...control}
              rows={8}
              value={importJson}
              placeholder='{"schema":"veasel.fleet.json","version":1,"fleet":{...}}'
              onChange={(e) => setImportJson(e.target.value)}
            />
          )}
        </Field>
      </Dialog>

      {/* Launch Fleet Dialog */}
      <Dialog
        open={Boolean(launchTarget)}
        onClose={() => setLaunchTarget(null)}
        title={launchTarget ? `Launch ${launchTarget.name}` : 'Launch Fleet'}
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setLaunchTarget(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!launchPrompt.trim()}
              onClick={() => void handleLaunchFleet()}
            >
              Launch Now
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <div className={styles.formGrid}>
            <Field label="Target project">
              {(control) => (
                <Select {...control} value={launchProjectId} onChange={(e) => setLaunchProjectId(e.target.value)}>
                  <option value="">Workspace root</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Execution target (Local or Remote Node)">
              {(control) => (
                <Select {...control} value={launchNodeId} onChange={(e) => setLaunchNodeId(e.target.value)}>
                  <option value="">Local server</option>
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name} ({n.status})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Field label="Goal prompt">
            {(control) => (
              <TextArea
                {...control}
                rows={4}
                value={launchPrompt}
                placeholder="Audit authentication boundaries and run regression tests..."
                onChange={(e) => setLaunchPrompt(e.target.value)}
              />
            )}
          </Field>
        </div>
      </Dialog>

      {/* Register Runner Node Dialog */}
      <Dialog
        open={nodeDialogOpen}
        onClose={() => setNodeDialogOpen(false)}
        title="Register Remote Runner Node"
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setNodeDialogOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" disabled={!nodeName.trim()} onClick={() => void handleRegisterNode()}>
              Register Node
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <Field label="Node name">
            {(control) => (
              <TextInput
                {...control}
                value={nodeName}
                placeholder="build-runner-eu-01"
                onChange={(e) => setNodeName(e.target.value)}
              />
            )}
          </Field>
          <div className={styles.formGrid}>
            <Field label="Labels (csv)">
              {(control) => (
                <TextInput {...control} mono value={nodeLabels} onChange={(e) => setNodeLabels(e.target.value)} />
              )}
            </Field>
            <Field label="Max concurrent runs">
              {(control) => (
                <TextInput {...control} mono value={nodeMaxRuns} onChange={(e) => setNodeMaxRuns(e.target.value)} />
              )}
            </Field>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
