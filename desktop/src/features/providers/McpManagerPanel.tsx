import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  authorizeMcpOAuth,
  completeMcpOAuth,
  fetchMcpCredentials,
  parseMcpRegistry,
  refreshMcpOAuth,
  removeMcpCredential,
  removeMcpServer,
  revokeMcpOAuthRefresh,
  setMcpServerEnabled,
  upsertMcpCredential,
  upsertMcpServer,
  validateMcpRegistry,
  type McpCatalog,
} from '../../data/workspace-capabilities';
import type {
  McpOAuthAuthorizeView,
  McpRegistryParseResult,
  McpRegistryValidationResult,
} from '../../lib/api/contracts';
import {
  Button,
  ButtonRow,
  ConfirmAction,
  EmptyState,
  ErrorState,
  Field,
  Mono,
  Panel,
  Select,
  Stack,
  StatusBadge,
  Table,
  TextArea,
  TextInput,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './providers.module.css';

function parseKeyValueLines(raw: string, separator: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(separator);
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx).trim();
    const value = trimmed.slice(idx + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

export default function McpManagerPanel({
  workspace,
  mcpData,
  isPending,
  isError,
  error,
  onRetry,
}: {
  workspace: string;
  mcpData: McpCatalog | undefined;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const queryClient = useQueryClient();
  const mcpServers = Array.isArray(mcpData?.servers) ? mcpData.servers : [];
  const mcpImportPaths = Array.isArray(mcpData?.import_paths) ? mcpData.import_paths : [];

  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Add MCP Server form state
  const [serverName, setServerName] = useState('');
  const [serverScope, setServerScope] = useState<'user' | 'project'>('user');
  const [serverTransport, setServerTransport] = useState<'stdio' | 'streamable-http'>('stdio');
  const [stdioCommand, setStdioCommand] = useState('');
  const [stdioArgs, setStdioArgs] = useState('');
  const [stdioCwd, setStdioCwd] = useState('');
  const [stdioEnv, setStdioEnv] = useState('');
  const [httpUrl, setHttpUrl] = useState('');
  const [httpCredential, setHttpCredential] = useState('');
  const [httpHeaders, setHttpHeaders] = useState('');

  // Registry validation & parse state
  const [registryName, setRegistryName] = useState('');
  const [registryVersion, setRegistryVersion] = useState('');
  const [registrySha, setRegistrySha] = useState('');
  const [registryJson, setRegistryJson] = useState('');
  const [validationResult, setValidationResult] = useState<McpRegistryValidationResult | null>(null);
  const [parseResult, setParseResult] = useState<McpRegistryParseResult | null>(null);

  // Credentials CRUD state
  const [credName, setCredName] = useState('');
  const [credHeaders, setCredHeaders] = useState('');

  // OAuth PKCE state
  const [oauthCred, setOauthCred] = useState('');
  const [oauthAuthEndpoint, setOauthAuthEndpoint] = useState('');
  const [oauthTokenEndpoint, setOauthTokenEndpoint] = useState('');
  const [oauthClientId, setOauthClientId] = useState('');
  const [oauthRedirectUri, setOauthRedirectUri] = useState('http://127.0.0.1:4097/oauth/callback');
  const [oauthScope, setOauthScope] = useState('');
  const [oauthPending, setOauthPending] = useState<McpOAuthAuthorizeView | null>(null);
  const [oauthCallbackUrl, setOauthCallbackUrl] = useState('');
  const [oauthCode, setOauthCode] = useState('');
  const [oauthState, setOauthState] = useState('');

  const credentialsQuery = useQuery({
    queryKey: ['veasel', 'mcp-credentials'],
    queryFn: () => fetchMcpCredentials(),
    retry: false,
  });
  const credentials = Array.isArray(credentialsQuery.data?.credentials) ? credentialsQuery.data.credentials : [];

  const invalidateMcp = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['veasel', 'mcp-servers'] }),
      queryClient.invalidateQueries({ queryKey: ['veasel', 'mcp-credentials'] }),
    ]);

  const toggleMcp = useMutation({
    mutationFn: ({ server, enabled }: { server: McpCatalog['servers'][number]; enabled: boolean }) =>
      setMcpServerEnabled(server, workspace, enabled),
    onSuccess: () => invalidateMcp(),
  });

  const addMcp = useMutation({
    mutationFn: () =>
      upsertMcpServer({
        name: serverName.trim(),
        scope: serverScope,
        ...(serverScope === 'project' ? { directory: workspace } : {}),
        transport: serverTransport,
        enabled: true,
        ...(serverTransport === 'stdio'
          ? {
              command: stdioCommand.trim(),
              args: stdioArgs.trim() ? stdioArgs.trim().split(/\s+/) : [],
              ...(stdioCwd.trim() ? { cwd: stdioCwd.trim() } : {}),
              env: parseKeyValueLines(stdioEnv, '='),
            }
          : {
              url: httpUrl.trim(),
              ...(httpCredential.trim() ? { credential: httpCredential.trim() } : {}),
              headers: parseKeyValueLines(httpHeaders, ':'),
            }),
      }),
    onSuccess: async (saved) => {
      setFormError(null);
      setNotice(`Saved MCP server "${saved.name || serverName.trim()}".`);
      setServerName('');
      setStdioCommand('');
      setStdioArgs('');
      setStdioCwd('');
      setStdioEnv('');
      setHttpUrl('');
      setHttpCredential('');
      setHttpHeaders('');
      await invalidateMcp();
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to save MCP server.');
    },
  });

  const deleteMcp = useMutation({
    mutationFn: (server: McpCatalog['servers'][number]) =>
      removeMcpServer(server.name, { scope: server.scope, directory: workspace }),
    onSuccess: async (res) => {
      setFormError(null);
      setNotice(`Removed MCP server "${res.removed}".`);
      await invalidateMcp();
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to remove MCP server.');
    },
  });

  const validateMutation = useMutation({
    mutationFn: () =>
      validateMcpRegistry({
        ...(httpUrl.trim() ? { url: httpUrl.trim() } : {}),
        ...(registryName.trim() ? { name: registryName.trim() } : {}),
        ...(registryVersion.trim() ? { version: registryVersion.trim() } : {}),
        ...(registrySha.trim() ? { expected_sha256: registrySha.trim() } : {}),
      }),
    onSuccess: (res) => {
      setFormError(null);
      setValidationResult(res);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'MCP registry validation failed.');
    },
  });

  const parseMutation = useMutation({
    mutationFn: () => parseMcpRegistry(registryJson.trim(), registrySha.trim() || undefined),
    onSuccess: (res) => {
      setFormError(null);
      setParseResult(res);
      if (res.server?.name && !serverName.trim()) {
        setServerName(res.server.name.split('/').pop() ?? res.server.name);
      }
      const firstRemote = res.server?.remotes?.[0];
      if (firstRemote?.url) {
        setServerTransport('streamable-http');
        setHttpUrl(firstRemote.url);
      }
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'MCP registry JSON parse failed.');
    },
  });

  const saveCredMutation = useMutation({
    mutationFn: () =>
      upsertMcpCredential({
        name: credName.trim(),
        headers: parseKeyValueLines(credHeaders, ':'),
      }),
    onSuccess: async (saved) => {
      setFormError(null);
      setNotice(`Saved MCP HTTP credential "${saved.name}".`);
      setCredName('');
      setCredHeaders('');
      await invalidateMcp();
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to save MCP credential.');
    },
  });

  const removeCredMutation = useMutation({
    mutationFn: (name: string) => removeMcpCredential(name),
    onSuccess: async (res) => {
      setFormError(null);
      setNotice(`Removed MCP credential "${res.removed}".`);
      await invalidateMcp();
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to remove MCP credential.');
    },
  });

  const oauthAuthorizeMutation = useMutation({
    mutationFn: () =>
      authorizeMcpOAuth({
        credential: oauthCred.trim(),
        authorization_endpoint: oauthAuthEndpoint.trim(),
        token_endpoint: oauthTokenEndpoint.trim(),
        client_id: oauthClientId.trim(),
        redirect_uri: oauthRedirectUri.trim(),
        ...(oauthScope.trim() ? { scope: oauthScope.trim() } : {}),
      }),
    onSuccess: (view) => {
      setFormError(null);
      setOauthPending(view);
      setOauthState(view.state);
      setNotice(`OAuth PKCE session created for "${view.credential}". Open the authorize URL and paste the callback.`);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'OAuth authorize failed.');
    },
  });

  const oauthCompleteMutation = useMutation({
    mutationFn: () =>
      completeMcpOAuth({
        credential: (oauthPending?.credential || oauthCred).trim(),
        ...(oauthCallbackUrl.trim()
          ? { callback_url: oauthCallbackUrl.trim() }
          : { code: oauthCode.trim(), state: oauthState.trim() }),
      }),
    onSuccess: async (view) => {
      setFormError(null);
      setOauthPending(null);
      setOauthCallbackUrl('');
      setOauthCode('');
      setNotice(`Completed OAuth PKCE token exchange for credential "${view.name}".`);
      await invalidateMcp();
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'OAuth completion failed.');
    },
  });

  const oauthRefreshMutation = useMutation({
    mutationFn: (credential: string) => refreshMcpOAuth(credential),
    onSuccess: async (view) => {
      setFormError(null);
      setNotice(`Refreshed OAuth token for "${view.name}".`);
      await invalidateMcp();
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'OAuth refresh failed.');
    },
  });

  const oauthRevokeMutation = useMutation({
    mutationFn: (credential: string) => revokeMcpOAuthRefresh(credential),
    onSuccess: async (res) => {
      setFormError(null);
      setNotice(`Cleared OAuth refresh token for "${res.cleared}".`);
      await invalidateMcp();
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'OAuth revoke failed.');
    },
  });

  const handleAddServerSubmit = (event: FormEvent) => {
    event.preventDefault();
    addMcp.mutate();
  };

  return (
    <Panel title="MCP servers" meta="Manage stdio and streamable-HTTP servers, credentials, OAuth PKCE, and registry">
      <Stack>
        {notice ? (
          <p className={styles.summary} role="status">
            {notice}
          </p>
        ) : null}
        {formError ? (
          <p className={styles.notice} role="alert">
            {formError}
          </p>
        ) : null}
        {toggleMcp.isError ? (
          <p className={styles.notice} role="alert">
            {toggleMcp.error.message}
          </p>
        ) : null}

        {isPending ? (
          <Stack>
            <Skeleton variant="row" label="Discovering MCP servers..." />
            <Skeleton variant="row" />
          </Stack>
        ) : null}
        {isError ? (
          <div className={styles.connectionState}>
            <ErrorState
              title="MCP configuration could not be discovered"
              error={error}
              guidance="The backend could not inspect MCP settings. No server was enabled or trusted. Retry when it is available."
              onRetry={onRetry}
              retryLabel="Retry discovery"
            />
          </div>
        ) : null}

        {mcpData ? (
          mcpServers.length > 0 ? (
            <Table caption="Discovered MCP server configuration">
              <thead>
                <tr>
                  <th scope="col">Server</th>
                  <th scope="col">Scope</th>
                  <th scope="col">Transport</th>
                  <th scope="col">State</th>
                  <th scope="col">Declared access</th>
                </tr>
              </thead>
              <tbody>
                {mcpServers.map((server) => {
                  const envKeys = Array.isArray(server.env_keys) ? server.env_keys : [];
                  const headerNames = Array.isArray(server.header_names) ? server.header_names : [];
                  return (
                    <tr key={`${server.scope}:${server.name}`}>
                      <th scope="row">{server.name}</th>
                      <td>{server.scope}</td>
                      <td>{server.transport}</td>
                      <td>
                        <StatusBadge
                          tone={server.enabled ? 'ok' : 'idle'}
                          label={server.enabled ? 'Enabled in config' : 'Disabled'}
                        />
                        {server.scope !== 'project-import' ? (
                          <div className={styles.serverAction}>
                            <ButtonRow>
                              <ConfirmAction
                                label={server.enabled ? 'Disable' : 'Enable'}
                                triggerVariant="ghost"
                                size="sm"
                                variant={server.enabled ? 'danger' : 'primary'}
                                title={`${server.enabled ? 'Disable' : 'Enable'} ${server.name}?`}
                                description={
                                  server.enabled
                                    ? 'This keeps the configuration but prevents this server from being offered to future sessions. Existing session permissions are unchanged.'
                                    : 'This makes the configured server available to future sessions. It does not approve or trust the server for any session.'
                                }
                                confirmLabel={server.enabled ? 'Disable server' : 'Enable server'}
                                busy={
                                  toggleMcp.isPending &&
                                  toggleMcp.variables?.server.name === server.name &&
                                  toggleMcp.variables.server.scope === server.scope
                                }
                                onConfirm={() => toggleMcp.mutate({ server, enabled: !server.enabled })}
                              />
                              <ConfirmAction
                                label="Remove"
                                triggerVariant="ghost"
                                size="sm"
                                variant="danger"
                                title={`Remove MCP server ${server.name}?`}
                                description={`Deletes ${server.name} from ${server.scope} MCP configuration.`}
                                confirmLabel="Remove server"
                                busy={deleteMcp.isPending && deleteMcp.variables?.name === server.name}
                                onConfirm={() => deleteMcp.mutate(server)}
                              />
                            </ButtonRow>
                          </div>
                        ) : null}
                      </td>
                      <td>
                        {server.transport === 'streamable-http'
                          ? (server.url_origin ?? 'Origin not reported')
                          : (server.command?.split(/[\\/]/).at(-1) ?? 'Command not reported')}
                        {server.credential ? (
                          <small className={styles.description}>Credential reference: {server.credential}</small>
                        ) : null}
                        {envKeys.length > 0 ? (
                          <small className={styles.description}>Environment names: {envKeys.join(', ')}</small>
                        ) : null}
                        {headerNames.length > 0 ? (
                          <small className={styles.description}>Header names: {headerNames.join(', ')}</small>
                        ) : null}
                        {server.scope === 'project-import' ? (
                          <small className={styles.description}>
                            Read-only import from {server.config_file ?? 'a supported project config'}
                          </small>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          ) : (
            <EmptyState icon="settings" title="No MCP servers were discovered." />
          )
        ) : null}
        {mcpImportPaths.length > 0 ? (
          <p className={styles.summary}>Read-only project sources: {mcpImportPaths.join(', ')}</p>
        ) : null}

        <details className={styles.mcpSubSection}>
          <summary>Add MCP server (stdio or streamable-HTTP)</summary>
          <form className={styles.policyLayout} onSubmit={handleAddServerSubmit}>
            <div className={styles.runtimeBudgetGrid}>
              <Field label="Server name">
                {(control) => (
                  <TextInput
                    {...control}
                    required
                    mono
                    value={serverName}
                    placeholder="docs-mcp"
                    onChange={(event) => setServerName(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Scope">
                {(control) => (
                  <Select
                    {...control}
                    value={serverScope}
                    onChange={(event) => setServerScope(event.target.value as 'user' | 'project')}
                  >
                    <option value="user">User (~/.local/share/veasel)</option>
                    <option value="project" disabled={!workspace}>
                      Project ({workspace || 'select workspace'})
                    </option>
                  </Select>
                )}
              </Field>
              <Field label="Transport">
                {(control) => (
                  <Select
                    {...control}
                    value={serverTransport}
                    onChange={(event) => setServerTransport(event.target.value as 'stdio' | 'streamable-http')}
                  >
                    <option value="stdio">stdio</option>
                    <option value="streamable-http">streamable-http</option>
                  </Select>
                )}
              </Field>
            </div>

            {serverTransport === 'stdio' ? (
              <div className={styles.runtimeBudgetGrid}>
                <Field label="Command">
                  {(control) => (
                    <TextInput
                      {...control}
                      required
                      mono
                      value={stdioCommand}
                      placeholder="npx"
                      onChange={(event) => setStdioCommand(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Arguments (space-separated)">
                  {(control) => (
                    <TextInput
                      {...control}
                      mono
                      value={stdioArgs}
                      placeholder="-y @modelcontextprotocol/server-filesystem /path"
                      onChange={(event) => setStdioArgs(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Working directory (optional)">
                  {(control) => (
                    <TextInput
                      {...control}
                      mono
                      value={stdioCwd}
                      placeholder={workspace || '/path/to/cwd'}
                      onChange={(event) => setStdioCwd(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Environment variables (KEY=VALUE per line)">
                  {(control) => (
                    <TextArea
                      {...control}
                      rows={2}
                      value={stdioEnv}
                      placeholder="API_TOKEN=..."
                      onChange={(event) => setStdioEnv(event.target.value)}
                    />
                  )}
                </Field>
              </div>
            ) : (
              <div className={styles.runtimeBudgetGrid}>
                <Field label="HTTPS Endpoint URL">
                  {(control) => (
                    <TextInput
                      {...control}
                      required
                      mono
                      value={httpUrl}
                      placeholder="https://mcp.example.com/sse"
                      onChange={(event) => setHttpUrl(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Named credential reference (optional)">
                  {(control) => (
                    <TextInput
                      {...control}
                      mono
                      value={httpCredential}
                      placeholder={credentials[0]?.name ?? 'my-mcp-cred'}
                      onChange={(event) => setHttpCredential(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Headers (Name: value per line)">
                  {(control) => (
                    <TextArea
                      {...control}
                      rows={2}
                      value={httpHeaders}
                      placeholder="X-Env: prod"
                      onChange={(event) => setHttpHeaders(event.target.value)}
                    />
                  )}
                </Field>
              </div>
            )}

            <ButtonRow>
              <Button
                type="submit"
                size="sm"
                variant="primary"
                busy={addMcp.isPending}
                disabled={!serverName.trim() || (serverTransport === 'stdio' ? !stdioCommand.trim() : !httpUrl.trim())}
              >
                Add / Save MCP Server
              </Button>
              {serverTransport === 'streamable-http' && httpUrl.trim() ? (
                <Button
                  size="sm"
                  variant="secondary"
                  busy={validateMutation.isPending}
                  onClick={() => validateMutation.mutate()}
                >
                  Validate URL via Registry
                </Button>
              ) : null}
            </ButtonRow>
          </form>
        </details>

        <details className={styles.mcpSubSection}>
          <summary>Named HTTP credentials &amp; OAuth PKCE ({credentials.length})</summary>
          <Stack>
            {credentials.length > 0 ? (
              <Table caption="Named MCP HTTP credentials">
                <thead>
                  <tr>
                    <th scope="col">Credential</th>
                    <th scope="col">Header names</th>
                    <th scope="col">OAuth</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {credentials.map((cred) => (
                    <tr key={cred.name}>
                      <th scope="row">
                        <Mono>{cred.name}</Mono>
                      </th>
                      <td>{(Array.isArray(cred.header_names) ? cred.header_names : []).join(', ') || 'None'}</td>
                      <td>{cred.oauth_refresh ? <StatusBadge tone="ok" label="Refresh ready" /> : 'Static'}</td>
                      <td>
                        <ButtonRow>
                          {cred.oauth_refresh ? (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                busy={oauthRefreshMutation.isPending}
                                onClick={() => oauthRefreshMutation.mutate(cred.name)}
                              >
                                Refresh OAuth
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                busy={oauthRevokeMutation.isPending}
                                onClick={() => oauthRevokeMutation.mutate(cred.name)}
                              >
                                Revoke OAuth
                              </Button>
                            </>
                          ) : null}
                          <ConfirmAction
                            label="Delete"
                            size="sm"
                            variant="danger"
                            title={`Delete MCP credential ${cred.name}?`}
                            description="Removes the stored credential headers and any associated OAuth refresh token."
                            confirmLabel="Delete credential"
                            onConfirm={() => removeCredMutation.mutate(cred.name)}
                          />
                        </ButtonRow>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <p className={styles.summary}>No named MCP HTTP credentials saved yet.</p>
            )}

            <div className={styles.runtimeBudgetGrid}>
              <Field label="Credential name">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={credName}
                    placeholder="github-mcp"
                    onChange={(event) => setCredName(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Write-only headers (Name: value per line)">
                {(control) => (
                  <TextArea
                    {...control}
                    rows={2}
                    value={credHeaders}
                    placeholder="Authorization: Bearer ..."
                    onChange={(event) => setCredHeaders(event.target.value)}
                  />
                )}
              </Field>
            </div>
            <ButtonRow>
              <Button
                size="sm"
                variant="secondary"
                disabled={!credName.trim() || !credHeaders.trim()}
                busy={saveCredMutation.isPending}
                onClick={() => saveCredMutation.mutate()}
              >
                Save HTTP Credential
              </Button>
            </ButtonRow>

            <div className={styles.runtimeSwitchRow}>
              <span className={styles.runtimeSwitchTitle}>OAuth 2.1 PKCE Authorize &amp; Complete</span>
            </div>
            <div className={styles.runtimeBudgetGrid}>
              <Field label="OAuth credential name">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={oauthCred}
                    placeholder="remote-oauth"
                    onChange={(event) => setOauthCred(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Authorization endpoint">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={oauthAuthEndpoint}
                    placeholder="https://auth.example.com/authorize"
                    onChange={(event) => setOauthAuthEndpoint(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Token endpoint">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={oauthTokenEndpoint}
                    placeholder="https://auth.example.com/token"
                    onChange={(event) => setOauthTokenEndpoint(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Client ID">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={oauthClientId}
                    placeholder="client_123"
                    onChange={(event) => setOauthClientId(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Redirect URI">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={oauthRedirectUri}
                    onChange={(event) => setOauthRedirectUri(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Scope (optional)">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={oauthScope}
                    placeholder="mcp:read mcp:tools"
                    onChange={(event) => setOauthScope(event.target.value)}
                  />
                )}
              </Field>
            </div>
            <ButtonRow>
              <Button
                size="sm"
                variant="secondary"
                disabled={
                  !oauthCred.trim() ||
                  !oauthAuthEndpoint.trim() ||
                  !oauthTokenEndpoint.trim() ||
                  !oauthClientId.trim() ||
                  !oauthRedirectUri.trim()
                }
                busy={oauthAuthorizeMutation.isPending}
                onClick={() => oauthAuthorizeMutation.mutate()}
              >
                Start OAuth PKCE
              </Button>
            </ButtonRow>

            {oauthPending ? (
              <div className={styles.policyCard} role="status">
                <p className={styles.summary}>
                  Authorize URL ({oauthPending.code_challenge_method}): <Mono>{oauthPending.authorize_url}</Mono>
                </p>
                <p className={styles.summary}>
                  State: <Mono>{oauthPending.state}</Mono>
                </p>
              </div>
            ) : null}

            <div className={styles.runtimeBudgetGrid}>
              <Field label="Callback URL (or enter code + state)">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={oauthCallbackUrl}
                    placeholder="http://127.0.0.1:4097/oauth/callback?code=...&state=..."
                    onChange={(event) => setOauthCallbackUrl(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Authorization code">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={oauthCode}
                    placeholder="auth_code"
                    onChange={(event) => setOauthCode(event.target.value)}
                  />
                )}
              </Field>
              <Field label="OAuth state">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={oauthState}
                    placeholder="state"
                    onChange={(event) => setOauthState(event.target.value)}
                  />
                )}
              </Field>
            </div>
            <ButtonRow>
              <Button
                size="sm"
                variant="primary"
                disabled={!oauthCred.trim() || (!oauthCallbackUrl.trim() && (!oauthCode.trim() || !oauthState.trim()))}
                busy={oauthCompleteMutation.isPending}
                onClick={() => oauthCompleteMutation.mutate()}
              >
                Complete OAuth PKCE
              </Button>
            </ButtonRow>
          </Stack>
        </details>

        <details className={styles.mcpSubSection}>
          <summary>MCP Registry validate &amp; parse server.json</summary>
          <Stack>
            <div className={styles.runtimeBudgetGrid}>
              <Field label="Registry server name">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={registryName}
                    placeholder="io.github.org/server"
                    onChange={(event) => setRegistryName(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Pinned version">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={registryVersion}
                    placeholder="1.2.0"
                    onChange={(event) => setRegistryVersion(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Expected SHA-256 (optional)">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={registrySha}
                    placeholder="64-hex digest"
                    onChange={(event) => setRegistrySha(event.target.value)}
                  />
                )}
              </Field>
            </div>
            <Field label="Registry server.json document">
              {(control) => (
                <TextArea
                  {...control}
                  rows={3}
                  value={registryJson}
                  placeholder='{"name":"io.example/server","version":"1.0.0","remotes":[{"transport_type":"streamable-http","url":"https://mcp.example.com/mcp"}]}'
                  onChange={(event) => setRegistryJson(event.target.value)}
                />
              )}
            </Field>
            <ButtonRow>
              <Button
                size="sm"
                variant="secondary"
                busy={validateMutation.isPending}
                onClick={() => validateMutation.mutate()}
              >
                Validate Registry Policy
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!registryJson.trim()}
                busy={parseMutation.isPending}
                onClick={() => parseMutation.mutate()}
              >
                Parse &amp; Prefill server.json
              </Button>
            </ButtonRow>
            {validationResult ? (
              <pre className={styles.manifestPre}>{JSON.stringify(validationResult, null, 2)}</pre>
            ) : null}
            {parseResult ? <pre className={styles.manifestPre}>{JSON.stringify(parseResult, null, 2)}</pre> : null}
          </Stack>
        </details>
      </Stack>
    </Panel>
  );
}
