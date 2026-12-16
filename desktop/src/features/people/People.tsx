import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAgents, useLibrarySkills, useMcpProviders, useProviders } from '../../data/catalog';
import { requireClient, useBackend } from '../../data/backend';
import { errorMessage, type Person, type PersonSession } from '../../lib/api';
import { qk } from '../../lib/query/keys';
import { useTerminalSessions } from '../../data/terminal';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  Button,
  ButtonRow,
  ConfirmAction,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  Panel,
  QueryView,
  Select,
  Stack,
  StatusBadge,
  TextInput,
  useReceipts,
} from '../../ui';
import styles from './people.module.css';
import { reviewMunderHire, type MunderReview } from './importMunder';
import { PersonStartDialog } from './PersonStartDialog';
import { personCharacter } from './avatar';
import { personSessionStatusLabel } from '../../data/personSessionStatus';
import { activePersonSessionsForWorkspace, selectActivePersonSession } from '../../data/personSessionScope';
import { ReferenceMultiSelect, type ReferenceOption } from './ReferenceMultiSelect';
import { CREATIVE_SOCIAL_TEAM_TEMPLATE } from './creativeTeamTemplates';

const blank: Person = {
  spec: 'agent-toolkit/person@1',
  id: '',
  name: '',
  role: '',
  goal: '',
  archived: false,
};

function optionalText(value: string): string | undefined {
  return value.trim() || undefined;
}

function isLivePersonSessionStatus(status: string): boolean {
  return status === 'running' || status === 'launching';
}

function PersonForm({
  initial,
  existing,
  onSave,
  onCancel,
  busy,
  error,
}: {
  initial: Person;
  existing: boolean;
  onSave: (person: Person) => void;
  onCancel: () => void;
  busy: boolean;
  error: unknown;
}) {
  const [draft, setDraft] = useState<Person>(initial);
  const agents = useAgents();
  const skills = useLibrarySkills();
  const mcpProviders = useMcpProviders();
  const providers = useProviders();
  const skillOptions: ReferenceOption[] = (skills.data?.skills ?? []).map((skill) => ({
    value: skill.id,
    label: skill.name,
    detail: `${skill.domain} · ${skill.id}`,
  }));
  const mcpOptions: ReferenceOption[] = (mcpProviders.data?.providers ?? []).map((provider) => ({
    value: provider.id,
    label: provider.display_name || provider.id,
    detail: provider.id,
  }));
  const editing = existing;
  const update = (patch: Partial<Person>) => setDraft((current) => ({ ...current, ...patch }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave(draft);
  };

  return (
    <form className={styles.form} onSubmit={submit}>
      <div className={styles.formGrid}>
        <Field label="Name">
          {(control) => (
            <TextInput
              {...control}
              required
              maxLength={128}
              value={draft.name}
              onChange={(event) => update({ name: event.target.value })}
            />
          )}
        </Field>
        <Field
          label="ID"
          hint={editing ? 'Identity stays stable after creation.' : 'Lowercase letters, numbers, hyphen or underscore.'}
        >
          {(control) => (
            <TextInput
              {...control}
              mono
              required
              maxLength={64}
              readOnly={editing}
              pattern="[a-z0-9][a-z0-9_-]*"
              value={draft.id}
              onChange={(event) => update({ id: event.target.value })}
            />
          )}
        </Field>
        <Field label="Role" hint="A durable description such as creative-director, community-manager, or reviewer.">
          {(control) => (
            <TextInput
              {...control}
              required
              maxLength={64}
              pattern="[a-z0-9][a-z0-9_-]*"
              value={draft.role}
              onChange={(event) => update({ role: event.target.value })}
            />
          )}
        </Field>
        <Field label="Agent definition" hint="Reusable toolkit template; this Person remains a separate identity.">
          {(control) => (
            <Select
              {...control}
              value={draft.definition_id ?? ''}
              onChange={(event) => update({ definition_id: optionalText(event.target.value) })}
            >
              <option value="">Choose later</option>
              {agents.data?.agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field label="Goal" hint="What this collaborator is configured to help with.">
        {(control) => (
          <textarea
            {...control}
            className={styles.textarea}
            required
            maxLength={2048}
            rows={3}
            value={draft.goal}
            onChange={(event) => update({ goal: event.target.value })}
          />
        )}
      </Field>
      <details className={styles.details}>
        <summary>Runner and appearance</summary>
        <div className={styles.formGrid}>
          <Field label="Preferred runner">
            {(control) => (
              <Select
                {...control}
                value={draft.preferred_provider ?? ''}
                onChange={(event) => update({ preferred_provider: optionalText(event.target.value) })}
              >
                <option value="">Choose when starting</option>
                {providers.data?.providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.id}
                    {provider.available ? '' : ' · unavailable'}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Preferred model">
            {(control) => (
              <TextInput
                {...control}
                value={draft.preferred_model ?? ''}
                onChange={(event) => update({ preferred_model: optionalText(event.target.value) })}
                placeholder="Model ID"
              />
            )}
          </Field>
          <Field label="Character" hint="Appearance is saved even while this Person is offline.">
            {(control) => (
              <Select
                {...control}
                value={draft.avatar?.character ?? ''}
                onChange={(event) =>
                  update({ avatar: { ...draft.avatar, character: optionalText(event.target.value) } })
                }
              >
                <option value="">Default</option>
                <option value="scout">Scout</option>
                <option value="maker">Maker</option>
                <option value="scholar">Scholar</option>
                <option value="keeper">Keeper</option>
              </Select>
            )}
          </Field>
          <Field label="Accent color">
            {(control) => (
              <TextInput
                {...control}
                type="color"
                value={draft.avatar?.accent ?? '#56a6a0'}
                onChange={(event) => update({ avatar: { ...draft.avatar, accent: event.target.value } })}
              />
            )}
          </Field>
        </div>
      </details>
      <details className={styles.details}>
        <summary>Capabilities and limits</summary>
        <div className={styles.formGrid}>
          <Field
            label="Capability references"
            hint="Adding a reference does not grant permissions or install anything."
          >
            {(control) => (
              <ReferenceMultiSelect
                control={control}
                values={draft.capabilities ?? []}
                options={[]}
                allowCustom
                emptyLabel="Add capability tags if needed."
                onChange={(capabilities) => update({ capabilities })}
              />
            )}
          </Field>
          <Field
            label="Skills"
            hint="Choose from the real Toolkit catalog. Selecting a Skill reference does not install it."
          >
            {(control) => (
              <ReferenceMultiSelect
                control={control}
                values={draft.skills ?? []}
                options={skillOptions}
                allowCustom
                groupLabel="Available Skills"
                loading={skills.isLoading}
                error={skills.isError ? errorMessage(skills.error) : undefined}
                emptyLabel="The Toolkit Skill catalog has no entries."
                onChange={(selectedSkills) => update({ skills: selectedSkills })}
              />
            )}
          </Field>
          <Field
            label="MCP servers"
            hint="Choose from known provider templates. Saving a reference never enables or starts an MCP server."
          >
            {(control) => (
              <ReferenceMultiSelect
                control={control}
                values={draft.mcp_servers ?? []}
                options={mcpOptions}
                allowCustom
                groupLabel="Available MCP servers"
                loading={mcpProviders.isLoading}
                error={mcpProviders.isError ? errorMessage(mcpProviders.error) : undefined}
                emptyLabel="No MCP provider templates are available."
                onChange={(mcp_servers) => update({ mcp_servers })}
              />
            )}
          </Field>
          <Field label="Isolation">
            {(control) => (
              <Select
                {...control}
                value={draft.isolation ?? 'inherited'}
                onChange={(event) => update({ isolation: event.target.value as Person['isolation'] })}
              >
                <option value="inherited">Inherited</option>
                <option value="worktree">Worktree</option>
                <option value="session">Session</option>
              </Select>
            )}
          </Field>
          <Field label="Max tokens" hint="Empty inherits the workspace limit.">
            {(control) => (
              <TextInput
                {...control}
                type="number"
                min={0}
                max={1000000000}
                value={draft.budget?.max_tokens ?? ''}
                onChange={(event) =>
                  update({
                    budget: {
                      ...draft.budget,
                      max_tokens: event.target.value ? Number(event.target.value) : undefined,
                    },
                  })
                }
              />
            )}
          </Field>
          <Field label="Max cost (USD)">
            {(control) => (
              <TextInput
                {...control}
                type="number"
                min={0}
                max={1000000}
                step="0.01"
                value={draft.budget?.max_cost_usd ?? ''}
                onChange={(event) =>
                  update({
                    budget: {
                      ...draft.budget,
                      max_cost_usd: event.target.value ? Number(event.target.value) : undefined,
                    },
                  })
                }
              />
            )}
          </Field>
          <Field label="Max seconds">
            {(control) => (
              <TextInput
                {...control}
                type="number"
                min={0}
                max={31536000}
                value={draft.budget?.max_seconds ?? ''}
                onChange={(event) =>
                  update({
                    budget: {
                      ...draft.budget,
                      max_seconds: event.target.value ? Number(event.target.value) : undefined,
                    },
                  })
                }
              />
            )}
          </Field>
        </div>
      </details>
      {error ? (
        <p role="alert" className={styles.error}>
          {errorMessage(error)}. Review the highlighted fields and try again.
        </p>
      ) : null}
      <div className={styles.formActions}>
        <ButtonRow>
          <Button type="submit" variant="primary" busy={busy} busyLabel="Saving…">
            {editing ? 'Save changes' : 'Create Person'}
          </Button>
          <Button onClick={onCancel}>Cancel</Button>
        </ButtonRow>
      </div>
    </form>
  );
}

export default function People() {
  const { backend, client } = useBackend();
  const { context, href } = useSessionContext();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const terminals = useTerminalSessions();
  const { push: pushReceipt } = useReceipts();
  const workspace = context.workspace || backend?.harness?.path || '';
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Person | null>(null);
  const [importDraft, setImportDraft] = useState<Person | null>(null);
  const [creating, setCreating] = useState(false);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [promoteName, setPromoteName] = useState('');
  const [promoteId, setPromoteId] = useState('');
  const [promoteRole, setPromoteRole] = useState('implementer');
  const [promoteGoal, setPromoteGoal] = useState('');
  const [promoteProvider, setPromoteProvider] = useState('');
  const [promoteModel, setPromoteModel] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [importReview, setImportReview] = useState<MunderReview | null>(null);
  const [importPromptOpen, setImportPromptOpen] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [starting, setStarting] = useState<Person | null>(null);
  const [startingFrom, setStartingFrom] = useState<PersonSession | null>(null);
  const [stoppingSessionId, setStoppingSessionId] = useState<string | null>(null);
  const [sessionActionError, setSessionActionError] = useState<string | null>(null);
  const importInput = useRef<HTMLInputElement>(null);

  const chooseImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 65536) throw new Error('Import file is too large');
      const raw = await file.text();
      if (client) {
        try {
          const preview = await client.previewMunderImport({ raw });
          setImportReview({ person: preview.person, ignored: preview.ignored });
        } catch {
          setImportReview(reviewMunderHire(raw));
        }
      } else {
        setImportReview(reviewMunderHire(raw));
      }
      setImportError(null);
      save.reset();
    } catch (error) {
      setImportReview(null);
      setImportError(errorMessage(error));
    }
  };

  const list = useQuery({
    queryKey: qk.people.list(workspace),
    queryFn: () => requireClient(client).people(workspace),
    enabled: client !== null && Boolean(workspace),
  });
  const sessionHistory = useQuery({
    queryKey: qk.people.sessions(workspace),
    queryFn: () => requireClient(client).personSessions(workspace),
    enabled: client !== null && Boolean(workspace),
    refetchInterval: 10_000,
  });
  const bindingsQuery = useQuery({
    queryKey: qk.people.bindings(workspace),
    queryFn: () => requireClient(client).personBindings(workspace),
    enabled: client !== null && Boolean(workspace),
    retry: false,
  });

  const save = useMutation({
    mutationFn: (person: Person) =>
      editing
        ? requireClient(client).updatePerson(workspace, person)
        : requireClient(client).createPerson(workspace, person),
    onSuccess: (response) => {
      void queryClient.invalidateQueries({ queryKey: qk.people.list(workspace) });
      setSelectedId(response.person.id);
      setCreating(false);
      setEditing(null);
      setImportDraft(null);
      setImportReview(null);
    },
  });

  const addCreativeTeam = useMutation({
    mutationFn: async () => {
      const api = requireClient(client);
      const existingIds = new Set((list.data?.people ?? []).map((p) => p.id));
      const added: string[] = [];
      for (const member of CREATIVE_SOCIAL_TEAM_TEMPLATE) {
        if (existingIds.has(member.id)) continue;
        await api.createPerson(workspace, member);
        added.push(member.name);
      }
      return added;
    },
    onSuccess: async (added) => {
      await queryClient.invalidateQueries({ queryKey: qk.people.list(workspace) });
      pushReceipt({
        tone: 'ok',
        title:
          added.length > 0
            ? `Added ${added.length} Creative & Social team roles`
            : 'Creative & Social team already present',
        detail: added.join(', ') || 'All template members already exist in this workspace.',
      });
    },
  });

  const promoteMutation = useMutation({
    mutationFn: () =>
      requireClient(client).promoteEphemeralPerson({
        workspace,
        ...(promoteId.trim() ? { id: promoteId.trim() } : {}),
        name: promoteName.trim(),
        role: promoteRole.trim() || 'implementer',
        ...(promoteGoal.trim() ? { goal: promoteGoal.trim() } : {}),
        ...(promoteProvider.trim() ? { preferred_provider: promoteProvider.trim() } : {}),
        ...(promoteModel.trim() ? { preferred_model: promoteModel.trim() } : {}),
      }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.people.list(workspace) });
      setPromoteOpen(false);
      setPromoteName('');
      setPromoteId('');
      setPromoteGoal('');
      setSelectedId(res.person.id);
      pushReceipt({
        tone: 'ok',
        title: `Promoted ${res.person.name} to Persistent Person`,
        detail: res.person.id,
      });
    },
  });

  const stopBackendSession = useMutation({
    mutationFn: async (session: PersonSession) => {
      const api = requireClient(client);
      if (session.pty_id && terminals.available) {
        await terminals.stop(session.pty_id).catch(() => false);
      }
      return api.stopPersonSession(session.id);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.people.sessions(workspace) });
      setStoppingSessionId(null);
    },
    onError: (err) => {
      setSessionActionError(errorMessage(err));
      setStoppingSessionId(null);
    },
  });

  const resetSave = save.reset;
  const archive = useMutation({
    mutationFn: (person: Person) =>
      person.archived
        ? requireClient(client).restorePerson(workspace, person.id)
        : requireClient(client).archivePerson(workspace, person.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.people.list(workspace) }),
  });

  const people = useMemo(() => list.data?.people ?? [], [list.data]);
  const selected = people.find((person) => person.id === selectedId) ?? people[0];
  const requestedSessionId = params.get('session');
  const workspacePersonSessions = useMemo(
    () => activePersonSessionsForWorkspace(terminals.sessions, workspace),
    [terminals.sessions, workspace],
  );
  const backendActiveSessions = useMemo(
    () => (sessionHistory.data?.sessions ?? []).filter((s) => isLivePersonSessionStatus(s.status)),
    [sessionHistory.data],
  );
  const selectedPtySession = selected
    ? selectActivePersonSession(workspacePersonSessions, selected.id, requestedSessionId)
    : undefined;
  const selectedBackendActiveSession = selected
    ? backendActiveSessions.find((s) => s.person_id === selected.id)
    : undefined;
  const selectedRecentSession = selected
    ? terminals.sessions
        .filter((session) => session.personId === selected.id && session.sessionWorkspace === workspace)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    : undefined;
  const selectedSessionHistory = selected
    ? (sessionHistory.data?.sessions.filter((session) => session.person_id === selected.id).slice(0, 5) ?? [])
    : [];
  const activePersonIds = useMemo(() => {
    const ids = new Set<string>();
    for (const s of workspacePersonSessions) {
      if (s.personId) ids.add(s.personId);
    }
    for (const s of backendActiveSessions) {
      if (s.person_id) ids.add(s.person_id);
    }
    return ids;
  }, [backendActiveSessions, workspacePersonSessions]);
  const formOpen = creating || editing !== null || importDraft !== null;

  useEffect(() => {
    const personId = params.get('person');
    if (personId) setSelectedId(personId);
  }, [params]);

  useEffect(() => {
    const action = params.get('action');
    if (action !== 'create' && action !== 'import') return;
    if (!workspace && (backend?.harness?.path || (window.atk && !backend))) return;
    if (!workspace) {
      setCreating(false);
      setImportPromptOpen(false);
    } else if (action === 'create') {
      resetSave();
      setCreating(true);
    } else {
      setImportPromptOpen(true);
    }
    const next = new URLSearchParams(params);
    next.delete('action');
    setParams(next, { replace: true });
  }, [backend, params, resetSave, setParams, workspace]);

  useEffect(() => {
    if (params.get('start') !== '1' || !list.isSuccess) return;
    const personId = params.get('person');
    const person = list.data?.people.find((candidate) => candidate.id === personId);
    if (person && !person.archived) {
      setStartingFrom(null);
      setStarting(person);
    }
    const next = new URLSearchParams(params);
    next.delete('start');
    setParams(next, { replace: true });
  }, [list.data, list.isSuccess, params, setParams]);

  const isSelectedActive = Boolean(selectedPtySession || selectedBackendActiveSession);

  return (
    <>
      <PageHeader
        eyebrow="Roster"
        title="People"
        lede="Durable collaborators in this workspace. Configuration alone stays idle and never fabricates runtime presence or world characters."
        actions={
          <ButtonRow>
            <input
              ref={importInput}
              className={styles.fileInput}
              type="file"
              accept="application/json,.json"
              aria-label="Choose Munder hire JSON"
              onChange={(event) => void chooseImport(event)}
            />
            <Button
              disabled={!workspace || addCreativeTeam.isPending}
              busy={addCreativeTeam.isPending}
              busyLabel="Adding team…"
              onClick={() => addCreativeTeam.mutate()}
            >
              Add Creative & Social Team
            </Button>
            <Button disabled={!workspace} onClick={() => importInput.current?.click()}>
              Import from Munder
            </Button>
            <Button
              disabled={!workspace}
              onClick={() => {
                promoteMutation.reset();
                setPromoteOpen(true);
              }}
            >
              Promote Ephemeral Specialist
            </Button>
            <Button
              variant="primary"
              disabled={!workspace}
              onClick={() => {
                save.reset();
                setCreating(true);
              }}
            >
              Create Person
            </Button>
          </ButtonRow>
        }
      />
      <Dialog
        open={importPromptOpen}
        onClose={() => setImportPromptOpen(false)}
        title="Import a Munder Difflin hire"
        description="Choose a hire JSON file to review its mapped fields before saving a Person. Import never starts a session, runs embedded commands, installs code, or enables live sync."
        footer={
          <ButtonRow>
            <Button onClick={() => setImportPromptOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!workspace}
              onClick={() => {
                setImportPromptOpen(false);
                importInput.current?.click();
              }}
            >
              Choose hire file
            </Button>
          </ButtonRow>
        }
      >
        <p>
          The file is read locally. You can inspect supported fields and ignored source data before creating a
          collaborator.
        </p>
      </Dialog>
      {!workspace ? (
        <EmptyState title="Choose a workspace first.">
          People belong to a workspace. Select or configure a workspace, then return here.
        </EmptyState>
      ) : (
        <Stack>
          {importError ? <ErrorState title="Could not review import" error={new Error(importError)} /> : null}
          {addCreativeTeam.error ? (
            <ErrorState title="Could not add team template" error={addCreativeTeam.error} />
          ) : null}
          <div className={styles.layout}>
            <Panel
              title="Roster"
              meta={list.isSuccess ? `${people.length} configured · ${activePersonIds.size} active` : undefined}
            >
              <QueryView query={list} loading="Loading People" errorTitle="Could not load People">
                {() =>
                  people.length === 0 ? (
                    <EmptyState title="No People yet.">
                      Create a reusable collaborator or add the Creative & Social Team template. Idle People do not
                      appear as active workers in the World.
                    </EmptyState>
                  ) : (
                    <div className={styles.roster}>
                      {people.map((person) => {
                        const isActive = activePersonIds.has(person.id);
                        return (
                          <button
                            key={person.id}
                            type="button"
                            className={styles.personCard}
                            data-selected={person.id === selected?.id}
                            onClick={() => setSelectedId(person.id)}
                          >
                            <span
                              className={styles.avatar}
                              style={
                                {
                                  '--person-accent': person.avatar?.accent ?? '#56a6a0',
                                  '--person-sprite': `url(/world/char-${personCharacter(person)}.png)`,
                                } as React.CSSProperties
                              }
                              aria-hidden="true"
                            />
                            <span className={styles.cardText}>
                              <strong>{person.name}</strong>
                              <small>{person.role}</small>
                            </span>
                            <StatusBadge
                              tone={isActive ? 'ok' : person.archived ? 'idle' : 'idle'}
                              label={
                                isActive
                                  ? person.archived
                                    ? 'Archived · active'
                                    : 'Active session'
                                  : person.archived
                                    ? 'Archived'
                                    : 'Idle'
                              }
                            />
                          </button>
                        );
                      })}
                    </div>
                  )
                }
              </QueryView>
            </Panel>
            {selected ? (
              <Panel
                title={selected.name}
                meta={selected.role}
                actions={
                  <StatusBadge
                    tone={isSelectedActive ? 'ok' : selected.archived ? 'idle' : 'idle'}
                    label={
                      isSelectedActive
                        ? selected.archived
                          ? 'Archived · active'
                          : 'Running'
                        : selected.archived
                          ? 'Archived'
                          : 'Idle'
                    }
                  />
                }
              >
                <div className={styles.profile}>
                  <p>{selected.goal}</p>
                  {selectedBackendActiveSession ? (
                    <p role="status">
                      Active runtime session{' '}
                      <code data-testid="active-person-session-id">{selectedBackendActiveSession.id}</code> (
                      {personSessionStatusLabel(selectedBackendActiveSession.status)})
                      {selectedBackendActiveSession.project_id ? ` in ${selectedBackendActiveSession.project_id}` : ''}.
                      Presence disappears immediately when stopped.
                    </p>
                  ) : selectedPtySession ? (
                    <p role="status">
                      A local PTY session is open in project {selectedPtySession.projectId || 'unassigned'} at{' '}
                      {selectedPtySession.cwd}. It leaves the World after its process exits.
                    </p>
                  ) : selectedRecentSession ? (
                    <p role="status">
                      {selectedRecentSession.exitReason === 'time-budget'
                        ? `Last local PTY stopped at its ${selectedRecentSession.maxSeconds}s runtime limit.`
                        : `Last local PTY exited with code ${selectedRecentSession.exitCode ?? 'unknown'}.`}
                    </p>
                  ) : null}

                  {selectedSessionHistory.length > 0 ? (
                    <section aria-label={`${selected.name} session history`}>
                      <h3>Sessions</h3>
                      <ul className={styles.sessionHistory}>
                        {selectedSessionHistory.map((session) => (
                          <li key={session.id}>
                            <span>{session.project_id || 'workspace'}</span>
                            <StatusBadge
                              tone={
                                session.status === 'running'
                                  ? 'ok'
                                  : session.status === 'failed'
                                    ? 'err'
                                    : session.status === 'timed_out' || session.status === 'interrupted'
                                      ? 'warn'
                                      : 'idle'
                              }
                              label={personSessionStatusLabel(session.status)}
                            />
                            <small>
                              {session.provider || 'default'}
                              {session.model ? ` · ${session.model}` : ''}
                              {session.session_id ? ` · Focus ${session.session_id}` : ''}
                            </small>
                            {isLivePersonSessionStatus(session.status) ? (
                              <ButtonRow>
                                {session.session_id ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => navigate(href('/focus', { thread: session.session_id! }))}
                                  >
                                    Open Focus
                                  </Button>
                                ) : null}
                                <Button
                                  size="sm"
                                  variant="danger"
                                  busy={stoppingSessionId === session.id}
                                  onClick={() => {
                                    setSessionActionError(null);
                                    setStoppingSessionId(session.id);
                                    stopBackendSession.mutate(session);
                                  }}
                                >
                                  Stop Session
                                </Button>
                              </ButtonRow>
                            ) : (
                              <Button
                                variant="secondary"
                                disabled={isSelectedActive || selected.archived}
                                onClick={() => {
                                  setStartingFrom(session);
                                  setStarting(selected);
                                }}
                              >
                                Start again
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  ) : sessionHistory.isError ? (
                    <ErrorState title="Session history is unavailable" error={sessionHistory.error} />
                  ) : null}

                  <dl>
                    <dt>Definition</dt>
                    <dd>{selected.definition_id || 'Choose when starting'}</dd>
                    <dt>Runner</dt>
                    <dd>{selectedBackendActiveSession?.provider || selected.preferred_provider || 'Default runner'}</dd>
                    <dt>Model</dt>
                    <dd>{selectedBackendActiveSession?.model || selected.preferred_model || 'Runner default'}</dd>
                    <dt>Isolation</dt>
                    <dd>{selected.isolation || 'Inherited'}</dd>
                    <dt>Capabilities</dt>
                    <dd>{selected.capabilities?.join(', ') || 'None configured'}</dd>
                    <dt>Skills</dt>
                    <dd>{selected.skills?.join(', ') || 'None configured'}</dd>
                    <dt>MCP</dt>
                    <dd>{selected.mcp_servers?.join(', ') || 'None configured'}</dd>
                    <dt>Budget</dt>
                    <dd>
                      {selected.budget
                        ? [
                            selected.budget.max_seconds ? `max ${selected.budget.max_seconds}s runtime` : null,
                            selected.budget.max_tokens
                              ? `max ${selected.budget.max_tokens.toLocaleString()} tokens`
                              : null,
                            selected.budget.max_cost_usd ? `max $${selected.budget.max_cost_usd.toFixed(2)}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'No limits configured'
                        : 'No limits configured'}
                    </dd>
                  </dl>
                  <ButtonRow>
                    {selectedBackendActiveSession ? (
                      <>
                        {selectedBackendActiveSession.session_id ? (
                          <Button
                            variant="primary"
                            onClick={() =>
                              navigate(href('/focus', { thread: selectedBackendActiveSession.session_id! }))
                            }
                          >
                            Open Focus Session
                          </Button>
                        ) : null}
                        <ConfirmAction
                          label="Stop session"
                          title={`Stop ${selected.name}'s session?`}
                          description="Marks the PersonSession stopped and signals any attached PTY so World presence clears immediately."
                          confirmLabel="Stop session"
                          busy={stoppingSessionId === selectedBackendActiveSession.id}
                          onConfirm={() => {
                            setSessionActionError(null);
                            setStoppingSessionId(selectedBackendActiveSession.id);
                            stopBackendSession.mutate(selectedBackendActiveSession);
                          }}
                        />
                      </>
                    ) : selectedPtySession ? (
                      <>
                        <Button
                          variant="primary"
                          onClick={() => navigate(href('/terminal', { pty: selectedPtySession.id }))}
                        >
                          Open session
                        </Button>
                        <ConfirmAction
                          label="Stop session"
                          title={`Stop ${selected.name}'s session?`}
                          description="Desktop sends a termination signal and keeps the real session visible until the process exits."
                          confirmLabel="Stop session"
                          disabled={stoppingSessionId === selectedPtySession.id}
                          onConfirm={() => {
                            setSessionActionError(null);
                            void terminals.stop(selectedPtySession.id).then((stopped) => {
                              if (stopped) setStoppingSessionId(selectedPtySession.id);
                              else
                                setSessionActionError(
                                  'Desktop could not signal this session. It may have already exited.',
                                );
                            });
                          }}
                        />
                      </>
                    ) : !selected.archived ? (
                      <Button
                        variant="primary"
                        onClick={() => {
                          setStartingFrom(null);
                          setStarting(selected);
                        }}
                      >
                        Start {selected.name}
                      </Button>
                    ) : null}
                    <Button
                      onClick={() => {
                        save.reset();
                        setEditing(selected);
                      }}
                    >
                      Edit Person
                    </Button>
                    <ConfirmAction
                      label={selected.archived ? 'Restore' : 'Archive'}
                      title={selected.archived ? `Restore ${selected.name}?` : `Archive ${selected.name}?`}
                      description={
                        selected.archived
                          ? 'Returns the Person to the active roster without starting a session.'
                          : 'Archives this Person while preserving configuration on disk.'
                      }
                      confirmLabel={selected.archived ? 'Restore' : 'Archive'}
                      onConfirm={() => archive.mutate(selected)}
                      busy={archive.isPending}
                    />
                  </ButtonRow>
                  {sessionActionError ? <ErrorState title="Could not stop session" error={sessionActionError} /> : null}
                  {archive.error ? <ErrorState title="Could not change archive state" error={archive.error} /> : null}
                </div>
              </Panel>
            ) : null}
          </div>

          {bindingsQuery.data && bindingsQuery.data.roles.length > 0 ? (
            <Panel title="Role Bindings (`people/bindings.yaml`)" meta={`${bindingsQuery.data.roles.length} roles`}>
              <ul className={styles.sessionHistory}>
                {bindingsQuery.data.roles.map((b) => (
                  <li key={b.role}>
                    <span>{b.role}</span>
                    <StatusBadge tone="info" label={b.person_id || 'Unassigned'} />
                    {b.preferred_people.length > 0 ? <small>Priority: {b.preferred_people.join(' → ')}</small> : null}
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </Stack>
      )}
      <Dialog
        open={formOpen}
        onClose={() => {
          setCreating(false);
          setEditing(null);
          setImportDraft(null);
        }}
        title={editing ? `Edit ${editing.name}` : 'Create Person'}
        description="A Person is a saved collaborator. Saving this form does not start a process."
        size="wide"
      >
        <PersonForm
          key={editing?.id ?? importDraft?.id ?? 'new'}
          initial={editing ?? importDraft ?? blank}
          existing={editing !== null}
          onSave={(person) => save.mutate(person)}
          onCancel={() => {
            setCreating(false);
            setEditing(null);
            setImportDraft(null);
          }}
          busy={save.isPending}
          error={save.error}
        />
      </Dialog>
      <PersonStartDialog
        person={starting}
        previousSession={startingFrom}
        onClose={() => {
          setStarting(null);
          setStartingFrom(null);
        }}
      />
      <Dialog
        open={importReview !== null}
        onClose={() => setImportReview(null)}
        title="Review Munder import"
        description="Review the mapped identity before saving. Import never starts a session, installs code, or enables live sync."
        size="wide"
      >
        {importReview ? (
          <div className={styles.importReview}>
            <dl>
              <dt>Name</dt>
              <dd>{importReview.person.name}</dd>
              <dt>Toolkit ID</dt>
              <dd>{importReview.person.id}</dd>
              <dt>Role</dt>
              <dd>{importReview.person.role}</dd>
              <dt>Goal</dt>
              <dd>{importReview.person.goal}</dd>
              <dt>Provider</dt>
              <dd>{importReview.person.preferred_provider || 'Choose later'}</dd>
              <dt>Model</dt>
              <dd>{importReview.person.preferred_model || 'Choose later'}</dd>
              <dt>Skills</dt>
              <dd>{importReview.person.skills?.join(', ') || 'None'}</dd>
              <dt>MCP references</dt>
              <dd>{importReview.person.mcp_servers?.join(', ') || 'None; never auto-enabled'}</dd>
              <dt>Ignored fields</dt>
              <dd>{importReview.ignored.join(', ') || 'None'}</dd>
            </dl>
            {save.error ? <ErrorState title="Could not save imported Person" error={save.error} /> : null}
            <ButtonRow>
              <Button
                variant="primary"
                busy={save.isPending}
                busyLabel="Saving…"
                onClick={() => save.mutate(importReview.person)}
              >
                Save Person
              </Button>
              <Button
                onClick={() => {
                  save.reset();
                  setImportReview(null);
                  setImportDraft(importReview.person);
                }}
              >
                Edit before saving
              </Button>
              <Button onClick={() => setImportReview(null)}>Cancel</Button>
            </ButtonRow>
          </div>
        ) : null}
      </Dialog>
      <Dialog
        open={promoteOpen}
        onClose={() => setPromoteOpen(false)}
        title="Promote Ephemeral Specialist to Persistent Person"
        description="Promotes an ad-hoc /teamwork specialist into a durable agent-toolkit/person@1 definition while stripping transient runtime/secret fields."
        footer={
          <ButtonRow>
            <Button onClick={() => setPromoteOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!promoteName.trim() || !promoteRole.trim()}
              busy={promoteMutation.isPending}
              busyLabel="Promoting…"
              onClick={() => promoteMutation.mutate()}
            >
              Promote to Person
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.form}>
          <div className={styles.formGrid}>
            <Field label="Specialist name">
              {(control) => (
                <TextInput
                  {...control}
                  required
                  value={promoteName}
                  placeholder="Audio Mastering Specialist"
                  onChange={(event) => setPromoteName(event.target.value)}
                />
              )}
            </Field>
            <Field label="Person ID (optional slug)">
              {(control) => (
                <TextInput
                  {...control}
                  value={promoteId}
                  placeholder="audio-mastering-specialist"
                  onChange={(event) => setPromoteId(event.target.value)}
                />
              )}
            </Field>
            <Field label="Role">
              {(control) => (
                <TextInput
                  {...control}
                  required
                  value={promoteRole}
                  placeholder="implementer"
                  onChange={(event) => setPromoteRole(event.target.value)}
                />
              )}
            </Field>
            <Field label="Preferred provider (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  value={promoteProvider}
                  placeholder="claude"
                  onChange={(event) => setPromoteProvider(event.target.value)}
                />
              )}
            </Field>
            <Field label="Preferred model (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  value={promoteModel}
                  placeholder="claude-sonnet"
                  onChange={(event) => setPromoteModel(event.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Goal (optional)">
            {(control) => (
              <TextInput
                {...control}
                value={promoteGoal}
                placeholder="Produce calibrated -14 LUFS video exports and QA artifacts"
                onChange={(event) => setPromoteGoal(event.target.value)}
              />
            )}
          </Field>
          {promoteMutation.error ? (
            <ErrorState title="Could not promote specialist" error={promoteMutation.error} />
          ) : null}
        </div>
      </Dialog>
    </>
  );
}
