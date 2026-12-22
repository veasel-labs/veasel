/**
 * Generated from docs/openapi.yaml - do not hand-edit.
 * Regenerate with: pnpm gen:api
 */
export interface paths {
    "/v1/goals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listAdmittedGoals"];
        put?: never;
        /** @description Records a Veasel Goal v1 or v2 manifest without scheduling work or verifying repository access. V2 permission declarations express intent only and do not grant access. V2 task dispatch currently fails closed until runtime permission enforcement is implemented. */
        post: operations["admitGoal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/goals/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getAdmittedGoal"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/goals/{id}/tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns an authenticated projection of an admitted goal's task graph, with tasks in a stable Kahn traversal. Initially ready tasks and children released by each completed task are enqueued in manifest order. Direct dependency lists retain manifest order. Task status and attempt history come from durable SQLite state. The 1 MiB admission limit bounds this projection. A running attempt whose owner process has exited or whose identity cannot be verified is reported as uncertain and is never replayed. This endpoint does not schedule, execute, or attach work. */
        get: operations["getAdmittedGoalTasks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/goals/{id}/tasks/{task_id}/accept": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Records an explicit local operator acceptance for the exact candidate SHA in a pass verification receipt. The bearer token identifies only the local API capability, not a named person. Veasel revalidates the immutable commit object, base ancestry, declared paths, and safe tree entries, then stores the acceptance record and transitions both task and attempt to succeeded in one transaction. This endpoint does not execute repository tests or prove free-text acceptance criteria; those remain part of the operator's review. It accepts a committed candidate SHA even if the mutable worktree HEAD has moved. */
        post: operations["acceptVerifiedGoalTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/goals/{id}/tasks/{task_id}/attempts/{attempt}/receipts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns a versioned safe API projection of evidence recorded for one durable task attempt. Full portable interoperability with Toolkit is not yet provided. The projection omits local repository and worktree filesystem paths. These receipts report Veasel's recorded reviewer result and operator acceptance; they are not independently verifiable proofs of repository contents or test execution. */
        get: operations["getGoalTaskAttemptReceipts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/goals/{id}/preflight": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Performs a read-only checkout readiness check on the stored Goal v1 or v2 manifest. It verifies each local canonical Git checkout root, matching GitHub origin fetch and push owner/name, exact full base commit IDs, and task paths against pinned-tree and working-tree symlink escapes. It makes no provider requests, does not access the network, and does not create worktrees or change repository state. The response is a point-in-time diagnostic, never durable dispatch authorization. An executor must revalidate immediately before creating a task worktree and verify the resulting worktree root before passing it to a worker. Goal v2 task dispatch remains disabled until its permission declarations are enforced by the runtime. Results contain only owner/name, counts, and bounded diagnostics; local paths, remotes, and credentials are never returned. It rejects elapsed deadlines, more than 128 attempts, more than 128 provider turns, or more than 86400 wall seconds. It validates checkouts only: runner and verifier identifiers are not resolved, and a successful result does not authorize dispatch. Git subprocesses receive an isolated environment that ignores inherited Git directory and configuration overrides, disables system and global Git configuration, and disallows SSH and non-file transport. Both raw and effective origin fetch/push URLs must identify the authorized GitHub repository. The endpoint never changes the parent process environment. Verification is bounded to 64 tasks, 64 paths per task, 128 total task paths, and 512 path components per goal. Git metadata checks share a 30-second deadline per preflight request. A 200 response may have checkouts_validated=false. */
        get: operations["preflightAdmittedGoal"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Liveness probe and the only unauthenticated route. Without a token it returns just {"healthy":true,"auth":"bearer","protocol":1}. The auth and protocol fields let a client tell a current backend from a legacy one that never enforced authentication (clients refuse to attach to a response without them). With a valid bearer token it also returns version and pid. */
        get: operations["getHealth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/readyz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Readiness probe returning {"ready":true,"self_hosted":bool} when SQLite and schema migrations are open, or 503 {"ready":false}. Unauthenticated in --self-hosted mode; leaks no pid or version. */
        get: operations["getReadiness"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auth/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Inspect the active self-hosted browser session (--self-hosted only). */
        get: operations["getBrowserSession"];
        put?: never;
        /** @description Exchange a bearer credential, OIDC token, or trusted-proxy identity for an HttpOnly SameSite=Lax veasel_session cookie (--self-hosted only). */
        post: operations["createBrowserSession"];
        /** @description Clear the veasel_session cookie (--self-hosted only). */
        delete: operations["deleteBrowserSession"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auth/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Replaces the API token. The new value is written to the api-token file in the data directory (never returned in the response); the previous token stops working immediately. Returns 409 when the token is managed by VEASEL_API_TOKEN. */
        post: operations["rotateApiToken"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auth/magic-code/request": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Request a passwordless 6-digit email login code in --self-hosted mode (dispatches via SMTP when VEASEL_SMTP_HOST is configured or logs to server stdout locally). */
        post: operations["requestMagicCodeAuth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auth/magic-code/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Verify a 6-digit email magic code, set an HttpOnly signed session cookie, and optionally mint a scoped CLI token. */
        post: operations["verifyMagicCodeAuth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auth/pkce/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Initiate a CLI PKCE (S256) remote pairing challenge for `veasel auth login --remote`. */
        post: operations["startPkceAuth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auth/pkce/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Approve an active PKCE CLI pairing user code from an authenticated browser session. */
        post: operations["approvePkceAuth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auth/pkce/exchange": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Poll or exchange an approved PKCE challenge using the S256 code_verifier for a scoped CLI token. */
        post: operations["exchangePkceAuth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/.well-known/agent-card.json": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns a read-only A2A AgentCard describing Veasel capabilities, skills, MCP, ACP v2, and ATIF-v1.8 eval support. */
        get: operations["getAgentCard"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/capabilities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getCapabilities"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/config/model": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns the active provider and saved model profiles. API keys are never returned; only api_key_saved is exposed. */
        get: operations["getModelSettings"];
        put?: never;
        /** @description Selects a provider and updates its model, endpoint, and optional API key. Empty api_key preserves an existing key; clear_api_key removes it. Provider keys are stored in the OS keychain by default (Linux Secret Service, macOS Keychain, Windows Credential Manager) and fail closed when it is unavailable or locked; the response reports `secret_store` and, when saved keys cannot be used, a secret-free `secret_store_error`. The explicit opt-in `VEASEL_SECRET_STORE=file` keeps keys in the owner-only (0600) settings file, plaintext at rest. */
        post: operations["updateModelSettings"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/config/models": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Fetches a bounded model list from the selected provider's configured endpoint. The request uses the provider credential held by the server; response bodies and credentials are not logged. Redirects and retries are disabled. */
        get: operations["listProviderModels"];
        put?: never;
        /** @description Fetches models before a profile is saved. Credentials and an optional endpoint override are accepted in the request body only; this operation never persists settings and never returns credentials. Saved and environment credentials are attached only when the effective endpoint is the provider's catalog endpoint, the endpoint already saved for that provider, or the operator-configured `VEASEL_MODEL_BASE_URL`; for any other `base_url` the request must include its own `api_key` (providers that need no key are unaffected), otherwise the request fails with 400 and no stored key is sent. Requests use bounded timeouts and response size, and redirects are disabled. */
        post: operations["discoverProviderModels"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/config/runtime": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns persisted and effective runtime settings, including skill discovery toggles and environment variable overrides. */
        get: operations["getRuntimeSettings"];
        put?: never;
        /** @description Updates persisted runtime settings such as include_legacy_user_skill_roots and legacy_skill_sources. */
        post: operations["updateRuntimeSettings"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/plugins": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Discovers bounded local Agent Plugins and standalone Agent Skills visible for the supplied project directory scope, returning metadata without instruction bodies. Standalone skills appear as synthetic catalog entries with origin=standalone. Operator-managed symlink packages appear with origin=link. */
        get: operations["listAgentPlugins"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/mcp-credentials": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists named HTTP header credential sets persisted in `$VEASEL_DATA_DIR/mcp-credentials.json`. Secret values are never returned; only credential names and header names are shown. Streamable HTTP configured MCP servers may reference a credential by name; literal server headers win on case-sensitive key conflicts at connect time. */
        get: operations["listMcpCredentials"];
        put?: never;
        /** @description Adds or replaces a named set of HTTP headers for Streamable HTTP MCP. Values are stored locally with owner-only file permissions when the platform supports chmod. Does not perform OAuth or interactive authorization discovery. */
        post: operations["upsertMcpCredential"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/mcp-credentials/{name}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** @description Removes a named MCP HTTP credential. Configured servers that still reference the name fail at connect/trust until updated. */
        delete: operations["removeMcpCredential"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/mcp-oauth/authorize": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Starts an MCP OAuth authorization-code + PKCE S256 flow. Persists the PKCE verifier in owner-only `$VEASEL_DATA_DIR/mcp-oauth-pending.json`. Returns the browser authorize URL and state; never returns the code verifier. `redirect_uri` must be loopback HTTP. Capability `mcp.oauth`. */
        post: operations["startMcpOauth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/mcp-oauth/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Completes a pending MCP OAuth flow with an authorization `code`+`state` or a full loopback `callback_url`. Exchanges the code at the token endpoint and upserts `Authorization: Bearer` into the named MCP credential. Secret token values are never returned. */
        post: operations["completeMcpOauth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/mcp-oauth/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Refreshes a named MCP credential that previously received a refresh_token during authorize/complete. Uses owner-only `$VEASEL_DATA_DIR/mcp-oauth-refresh.json` for refresh metadata, exchanges `grant_type=refresh_token`, upserts `Authorization: Bearer` on the credential, and rotates stored refresh tokens when the server returns a new one. Secret values are never returned. Loopback listen remains headless (`veasel mcp oauth authorize --listen`). */
        post: operations["refreshMcpOauth"];
        /** @description Clears owner-only refresh metadata for a named MCP credential without deleting the credential headers. Idempotent when metadata is already absent. Secret values are never returned. */
        delete: operations["clearMcpOauthRefresh"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/mcp-servers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists operator-configured MCP servers. User scope is always `$VEASEL_DATA_DIR/mcp-servers.json`. When `directory` is provided, also includes writable project-scope servers from `<directory>/.veasel/mcp-servers.json` and read-only imported portable `mcpServers` files (`.mcp.json`, `.cursor/mcp.json`). `.vscode/mcp.json` (`servers` key) is not imported. Secrets in headers are not returned; only header names, optional credential name, and URL origins are shown. Agent Plugin MCP servers remain listed under `/v1/plugins`. */
        get: operations["listConfiguredMcpServers"];
        put?: never;
        /** @description Adds or replaces a configured MCP server (stdio or streamable-http). Default scope is user (`$VEASEL_DATA_DIR/mcp-servers.json`). With `scope=project`, requires `directory` and writes `<directory>/.veasel/mcp-servers.json`. Does not download packages or run install scripts. Stdio commands must be a bare PATH name or absolute regular file; optional cwd must be an absolute directory. HTTP URLs follow the same origin/header rules as Agent Plugin MCP. Trust is separate (`POST /v1/sessions/{id}/mcp-servers` with `plugin_name=configured`). For a session workspace, a project-scoped server with the same name overrides the user-scoped entry in the plugin catalog. */
        post: operations["upsertConfiguredMcpServer"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/mcp-servers/{name}": {
        parameters: {
            query?: {
                scope?: "user" | "project";
                /** @description Required when scope is project. */
                directory?: string;
            };
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** @description Removes a configured MCP server from user or project scope. Does not delete PLUGIN_DATA under `plugin-data/configured/<name>`. */
        delete: operations["removeConfiguredMcpServer"];
        options?: never;
        head?: never;
        /** @description Enables or disables a configured MCP server without deleting it. Disabled servers are omitted from the plugin catalog and cannot be trusted until re-enabled. Use `scope` and `directory` query parameters for project-scope updates. */
        patch: operations["patchConfiguredMcpServer"];
        trace?: never;
    };
    "/v1/plugins/agents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists enabled plugin agents visible for the supplied project directory scope. When directory is omitted or unassigned, only global non-social plugin agents are returned. Instruction bodies are omitted. */
        get: operations["listPluginAgents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/plugins/components": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists durable per-plugin skill, MCP, and agent component enablement overrides persisted in `$VEASEL_DATA_DIR/plugin-components.json`. Absent entries default to enabled. Disabled components remain visible in `/v1/plugins` with `enabled=false` but cannot be trusted or session-activated. */
        get: operations["listPluginComponents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description Enables or disables one skill, MCP server, or agent inside an Agent Plugin package. Disabling refuses session skill activation, MCP trust, or plugin agent binding for that component. Enabling removes the override (default on). Does not delete PLUGIN_DATA. */
        patch: operations["patchPluginComponent"];
        trace?: never;
    };
    "/v1/plugins/links": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists operator-managed Agent Plugin directory links under the plugin directory. Also restores missing symlinks from `$VEASEL_DATA_DIR/plugin-links.json` when the registered package path still validates. Returns absolute package paths for link management only; ordinary catalog responses still omit filesystem paths for package contents. */
        get: operations["listPluginLinks"];
        put?: never;
        /** @description Validates an absolute local Agent Plugin package outside the plugin directory and creates a symlink named after the package. Idempotent when the same target is already linked. Optional `replace` updates an existing link that points elsewhere. Intended targets are also recorded in `$VEASEL_DATA_DIR/plugin-links.json` so a missing symlink can be restored on a later list. PLUGIN_DATA for that plugin name is preserved across relinks. Does not install from the network. */
        post: operations["addPluginLink"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/plugins/links/{name}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** @description Removes a managed plugin symlink by package name and drops the matching `$VEASEL_DATA_DIR/plugin-links.json` entry. Refuses to delete a non-link package directory. PLUGIN_DATA is left in place. */
        delete: operations["removePluginLink"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/plugins/links/{name}/scope": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description Updates the scope configuration (global, group, project, or social) for an existing managed plugin link without re-submitting its filesystem path. Enforces fail-closed social-visibility constraints for agent-toolkit-social-studio. */
        patch: operations["updatePluginLinkScope"];
        trace?: never;
    };
    "/v1/plugins/library": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists the integrated plugin Library from the generated catalog at `$VEASEL_CATALOG_PATH` (veasel-labs/agent-toolkit `generated/veasel-catalog.json`). Entries show trust, review state, the catalog-declared permission surface, and fail-closed installability; pending/revoked/experimental entries are never installable. Installed state comes from the existing plugin-link loader. */
        get: operations["listPluginLibrary"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/plugins/library/{id}/install": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Installs one reviewed Library entry through the existing plugin-link loader. Community entries require `allow_community`; entries declaring dangerous permissions require `accept_dangerous`. GitHub entries are cloned at the exact pinned commit and the resolved HEAD must equal the catalog sha. `update` replaces an existing link that points elsewhere. */
        post: operations["installPluginLibraryEntry"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/plugins/library/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** @description Removes an installed Library plugin link by catalog id. Refuses to delete a non-link package directory. */
        delete: operations["removePluginLibraryEntry"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/skills": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Discovers standalone SKILL.md packages from project and user agent skill roots without requiring plugin.json, honoring include_legacy_user_skill_roots and legacy_skill_sources runtime settings. Returns metadata only; instruction bodies stay on disk until a session enables the skill or the model loads one with agent_skill_load. */
        get: operations["listDiscoveredSkills"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSessions"];
        put?: never;
        post: operations["createSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSession"];
        put?: never;
        post?: never;
        /** @description Deletes the session, its chat history, and dependent session state (operations, workspace edits, shell commands, MCP calls, traces). Workspace files on disk are never touched. */
        delete: operations["deleteSession"];
        options?: never;
        head?: never;
        /** @description Renames the session and/or changes its server-persisted provider, model and permission mode. A preference change requires expected_prefs_version (optimistic concurrency): a stale value is a 409 carrying the current session, and so is any change while a turn is queued, running or cancelling. A target change always replaces provider and model together; provider+model together, or an installed-CLI provider alone, are accepted and a model alone is rejected (same rules as a per-turn target). Setting permission_mode bypass requires confirm_bypass true and writes a durable session.permission_bypass_confirmed audit event atomically with the change. Turns resolve explicit per-turn override, then this session preference, then the global default; the resolved values are stamped on the operation (resolved_provider, resolved_model, permission_mode, target_source). A stored provider that is no longer available fails the turn with 409 code session_provider_unavailable instead of running another provider. */
        patch: operations["updateSession"];
        trace?: never;
    };
    "/v1/providers/cli": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists installed-CLI providers (dual provider plane) with PATH install state, bounded version checks, and bounded non-mutating native auth checks only for CLIs with a verified status contract. Credential contents and raw command output are never returned. File presence alone remains unverified; quota and spend are never inferred. */
        get: operations["listCliProviders"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/usage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Aggregates provider-reported input and output tokens for completed turns across every session, with the same reported-only rules as the per-session summary. Includes groups by provider and model. Cost is a USD string when every usage-reported turn matches the pinned schedule; otherwise the literal unavailable. */
        get: operations["getUsage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/operations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists durable turn operations across all sessions, newest first. Pages are bounded to at most 100 rows and use the last operation id as the before cursor. Terminal rows follow the per-session retention bound; active jobs are included. The optional search term matches operation id, status, provider, model, error, or session title across retained history. A pruned cursor returns 400 so clients can restart from the newest page. */
        get: operations["listGlobalOperations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/operations/latest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists the newest durable turn operation for each session, newest first. Pages are bounded to at most 100 sessions and use the last operation id as the before cursor. Use this endpoint when projecting current session activity; unlike the history endpoint, older operations from a session are omitted. A pruned cursor returns 400 so clients can restart from the newest page. */
        get: operations["listLatestSessionOperations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/fork": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Duplicates the session and its chat history under a new id (title suffixed with " (fork)") so an alternative direction can be explored without losing the original conversation. Operations, usage, workspace edits, and tool state stay with the source session; the fork starts with a clean execution ledger. */
        post: operations["forkSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/handoff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Creates a fresh linked child session pre-seeded with a structured handoff summary (goal, touched files, verified receipts, remaining tasks, git branch/HEAD) so work continues cleanly in a fresh context window. */
        post: operations["createSessionHandoff"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/usage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Aggregates provider-reported input and output tokens for completed turns in this session. When adapters saw provider cache fields, also aggregates cache_read_tokens and cache_creation_tokens (provider-reported only; never estimated savings). Turns without adapter-reported usage are counted but do not contribute token totals. Cost is a USD string when every usage-reported turn matches the pinned schedule; otherwise the literal unavailable. Bytes/4 bounds elsewhere remain separate from these cache claims. */
        get: operations["getSessionUsage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/agent-budget": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Read-only cumulative parent/descendant token reservation and adapter-reported usage summary. Accounted tokens include conservative bounds retained for missing usage, retries, or interrupted calls; they are never labeled as actual usage. Aggregate USD is present only when every included provider call has adapter-reported actual cost. */
        get: operations["getSessionAgentBudget"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/subagents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists durable child agent runs delegated from this session. */
        get: operations["listSessionSubagents"];
        put?: never;
        /** @description Delegates an async child task in an isolated worktree. Only mode "async" and workspace "isolated-worktree" are accepted. */
        post: operations["createSessionSubagent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/subagents/{run_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSessionSubagent"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/subagents/{run_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["cancelSessionSubagent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/subagents/{run_id}/integrate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Creates ordinary parent workspace edit proposals from a terminal implementer child run. Never writes the parent checkout; each proposal still requires approval through the workspace edit API. */
        post: operations["integrateSessionSubagent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/teamwork": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists teamwork runs for this session along with the active non-terminal teamwork snapshot if present. */
        get: operations["listSessionTeamwork"];
        put?: never;
        /** @description Starts a native multi-agent teamwork run in this session, beginning with a scoping interview or launching planning directly when skip_interview is true. */
        post: operations["createSessionTeamwork"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/teamwork/{team_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns the complete live snapshot (run, interview, members, tasks, board) for a teamwork run. */
        get: operations["getSessionTeamwork"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/teamwork/{team_id}/interview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Submits scoping interview answers, launches with current brief, or skips the interview to start team planning immediately. */
        post: operations["answerSessionTeamworkInterview"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/teamwork/{team_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Requests cancellation of an active teamwork run and propagates cancellation to any running subagents. */
        post: operations["cancelSessionTeamwork"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/teamwork/{team_id}/integrate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Creates reviewable parent workspace edit proposals from terminal implementer worktrees in a teamwork run and reports cross-member path conflicts. */
        post: operations["integrateSessionTeamwork"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/context-handoffs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists retained bounded context handoff artifacts for provider switching. Hidden reasoning is never transferred. */
        get: operations["listSessionContextHandoffs"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/cli-approvals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists pending interactive approvals for installed-CLI tool calls in this session. `veasel tui` sets VEASEL_CLI_INTERACTIVE_APPROVALS=1 before spawning a new backend; a separately started backend must be launched with that setting to expose approvals. Otherwise CLI approvals deny immediately and never appear here. Requests are never auto-approved and each decision applies only to that request. */
        get: operations["listSessionCliApprovals"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/cli-approvals/{approval_id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Explicitly approves one pending CLI tool call. The blocked CLI turn resumes with the tool's own proposed input, verbatim. */
        post: operations["approveSessionCliApproval"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/cli-approvals/{approval_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Explicitly denies one pending CLI tool call. The CLI receives a deny and continues without that tool. */
        post: operations["rejectSessionCliApproval"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/messages": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Returns up to 100 persisted messages in chronological order, newest page first. Use the first message ID from a page as the exclusive before cursor to fetch the preceding page. Omitting before returns the latest page; limit defaults to 100. */
        get: operations["listSessionMessages"];
        put?: never;
        /** @description Completes and atomically stores a user and assistant turn in the session. Provider-native tool calls may list/read/search bounded workspace files and create durable single-file edit proposals. Requested workspace content is sent to the configured provider; proposed file contents are not written before explicit approval. Assistant text streams as durable assistant.delta events on /v1/events. Successful turns atomically persist history and a session.turn_completed event; failed or cancelled turns persist a terminal event with a safe public error. Send Prefer: respond-async to receive 202 immediately and follow that event or query the durable operation resource; without this preference the request waits and returns the full ChatExchange. Send a unique X-Veasel-Operation-ID UUID to allow cancellation; turns have a two-minute deadline. Set collect_trace true to opt into persisting an ATIF v1.8 trajectory for a successful operation; it includes the prompt and tool I/O, and should be treated as sensitive workspace content. */
        post: operations["sendSessionMessage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assistant/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Idempotently returns or creates the global veasel_assistant session along with its chat history and live Veasel state snapshot. */
        get: operations["getAssistantSession"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assistant/session/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Creates a fresh veasel_assistant session so history starts clean without breaking prior traces. Returns 409 if the current assistant session has an active turn. */
        post: operations["resetAssistantSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assistant/messages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Sends a user prompt or deterministic offline slash command (/overview, /projects, /project <id>, /sessions, /config, /sync-manifest, /help) to the global veasel_assistant session. Supports synchronous ChatExchange and Prefer respond-async (202 Accepted). */
        post: operations["sendAssistantMessage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assistant/state": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns a live non-secret snapshot of Veasel state (version, counts, manifest sync status, active provider/model, execution policy, and studios). */
        get: operations["getAssistantState"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assistant/manifest/sync": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Exports the SQLite clean-slate manifest atomically to VEASEL_MANIFEST_PATH or ~/.config/veasel/veasel.manifest.json. */
        post: operations["syncAssistantManifest"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/assistant/tools/execute": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Executes a single scoped veasel_* assistant tool against the active veasel_assistant session (used by the veasel assistant-mcp stdio bridge). */
        post: operations["executeAssistantTool"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/events": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Returns the retained message-created markers and durable turn-completion records for one session, in event order. Clients combine message markers with the persisted messages endpoint to reconstruct turn outcomes after reconnect or restart. Live assistant deltas are not replayed here. */
        get: operations["listSessionHistoryEvents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/operations": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists durable session turn operations newest-last. Includes queued jobs that survive restart and terminal statuses retained under the per-session bound. */
        get: operations["listSessionOperations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/operations/{operation_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        /** @description Returns durable async session turn status. The operation belongs to the session in the path. Queued jobs retain request payloads and resume after restart. A server restart classifies running or cancelling work as uncertain and never repeats provider or tool effects. */
        get: operations["getSessionOperation"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/operations/{operation_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Cancels an active session turn, including one waiting for its serialized session slot. The turn request returns 409; provider transports retain their provider slot until bounded network cleanup finishes. */
        post: operations["cancelSessionTurn"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/operations/{operation_id}/result": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        /** @description Returns the assistant text reconstructed from persisted deltas for this exact operation, avoiding ambiguity when turns share a session. */
        get: operations["getSessionOperationResult"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/operations/{operation_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operation_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Cancels an active direct chat completion. The completion request returns 409; provider transports retain their provider slot until bounded network cleanup finishes. */
        post: operations["cancelChatCompletion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/skills": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Returns the Agent Plugin skills enabled for this session. */
        get: operations["listSessionSkills"];
        put?: never;
        /** @description Enables or disables a validated Agent Plugin skill for the session. Enabled instructions are included as untrusted system context. */
        post: operations["setSessionSkill"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/skills/invoke": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Queues a one-shot skill body injection for the next session turn without lasting enablement. The TUI exposes `/skill run <source>/<skill>` and `$source/skill`. Explicit invoke is the trust act for project-scoped skills; content remains untrusted and is never executed. */
        post: operations["invokeSessionSkill"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/mcp-servers": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Returns MCP servers explicitly trusted for this session. */
        get: operations["listSessionMCPServers"];
        put?: never;
        /** @description Trusts or revokes a stdio or Streamable HTTP MCP server for this session. A trusted server connects or launches on the next model turn. Stdio uses the Veasel process user's OS privileges; HTTP is pinned to its configured origin and redirects are refused. */
        post: operations["setSessionMCPServerTrust"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/mcp-tool-calls": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists up to 50 recent MCP call proposals and outcomes without returning argument contents. Pending calls have not reached their MCP server; inspect one through the detail route. */
        get: operations["listMcpToolCallApprovals"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/mcp-tool-calls/{call_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        /** @description Returns the exact bounded MCP tool arguments and durably records inspection before approval. */
        get: operations["inspectMcpToolCallApproval"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/mcp-tool-calls/{call_id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Records one-time approval after inspection. The waiting model turn then invokes the exact MCP tool once; the API request does not execute the tool itself. */
        post: operations["approveMcpToolCall"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/mcp-tool-calls/{call_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Durably rejects a pending MCP call. The waiting provider turn receives a rejection error; Veasel does not retry the call. */
        post: operations["rejectMcpToolCall"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/files": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists at most 500 regular files beneath the session workspace. Common generated and dependency directories and all symbolic links are skipped. */
        get: operations["listWorkspaceFiles"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/file": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Reads one text file of at most 512000 bytes after resolving its path beneath the canonical session root. Outside-root symlinks, binary files, and parent traversal are rejected. */
        post: operations["readWorkspaceFile"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/search": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Searches literal, case-sensitive text beneath the session root, with bounded file, byte, and result counts. Binary and oversized files are skipped. */
        post: operations["searchWorkspace"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/git/diff": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getSessionGitDiff"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/git/worktrees": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists git worktrees for the session workspace by reading the repository git directory (no `git` subprocess). Includes the main checkout and linked worktrees under `.git/worktrees/`. Reports HEAD/branch when present, whether well-known git lock files exist, and `missing` when a linked worktree checkout directory is gone (stale admin entry). */
        get: operations["listSessionGitWorktrees"];
        put?: never;
        /** @description Adds a linked git worktree via `git worktree add` (argv only, no shell), or prunes stale worktree admin entries when `prune` is true (`git worktree prune`). Add requires an absolute unused path whose parent exists, and either `branch` (existing) or `new_branch` (`-b`). Prune must not combine with path/branch fields and returns the refreshed worktree catalog. Refuses when well-known git lock files are present. Runs with a bounded timeout against the repository main checkout. */
        post: operations["addSessionGitWorktree"];
        /** @description Removes a linked git worktree via `git worktree remove` (argv only, no shell). The main checkout cannot be removed. Optional `force` maps to `--force`. Refuses when well-known git lock files are present. */
        delete: operations["removeSessionGitWorktree"];
        options?: never;
        head?: never;
        /** @description Locks or unlocks a git worktree via `git worktree lock|unlock` (argv only, no shell). Optional `reason` is accepted only when locking. Refuses when well-known concurrent git lock files are present. */
        patch: operations["patchSessionGitWorktree"];
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/map": {
        parameters: {
            query?: {
                /** @description Optional UTF-8 ranking hint (paths or identifiers). Bounded to the workspace search query size. */
                hint?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Builds a deterministic extractive repository map for the session workspace. Ranking uses path/identifier hints when provided. The response reports measured UTF-8 bytes and a conservative bytes/4 token bound; it is not tree-sitter/PageRank parity with Aider and does not claim provider token savings. Map text is untrusted. */
        get: operations["getWorkspaceRepositoryMap"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/edits": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists recent workspace edit proposals and their durable review states. Proposal content is never applied by listing. */
        get: operations["listWorkspaceEdits"];
        put?: never;
        /** @description Stores a unified diff for one existing file or a new file in an existing directory. This operation never writes to the workspace. */
        post: operations["proposeWorkspaceEdit"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/edits/{edit_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        /** @description Returns one proposal diff and durably records that the review view was opened before approval. */
        get: operations["getWorkspaceEdit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/edits/{edit_id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Durably records approval, checks that the file still matches the reviewed snapshot, then applies the file replacement. An interrupted application is never replayed automatically. */
        post: operations["approveWorkspaceEdit"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/edits/{edit_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Durably rejects a pending proposal without changing the workspace. */
        post: operations["rejectWorkspaceEdit"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/commands": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists recent durable command proposals and outcomes. */
        get: operations["listShellCommandProposals"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/commands/{command_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        /** @description Returns the exact command, cwd and timeout, and durably records that the review view was opened. */
        get: operations["reviewShellCommandProposal"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/commands/{command_id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Durably records explicit approval before running the exact reviewed command. Shell execution defaults to the platform OS sandbox. An unset or invalid VEASEL_SHELL_SANDBOX fails closed if the backend is unavailable; auto and off also fail closed unless the explicit VEASEL_SHELL_ALLOW_UNSANDBOXED opt-in is set. Shell network is denied unless VEASEL_SHELL_SANDBOX_NETWORK=allow. Bounded timeout and output apply; execution is never retried after interruption. */
        post: operations["approveShellCommandProposal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/commands/{command_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Durably rejects a command proposal without executing it. */
        post: operations["rejectShellCommandProposal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/chat/completions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Sends bounded system, user, and assistant messages to the configured model provider. Send a unique X-Veasel-Operation-ID UUID and use /v1/operations/{operation_id}/cancel to cancel it. Turns have a two-minute deadline. */
        post: operations["createChatCompletion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Replays persisted events newer than Last-Event-ID, then streams new events. Catch-up reads return at most 500 events per poll so reconnect clients can drain a large backlog faster than the previous 100-event page. During quiet periods the stream emits `event: heartbeat` with `data: {}` about every 15 seconds so proxies and clients can detect a live connection without inventing session events. During session turns, assistant.delta events include data.operation_id and data.delta. Async turns begin with session.turn_started and end with session.turn_completed. Completion includes operation_id and status; successful events include provider and model, and when a provider adapter reported token counts they also include usage_reported with input_tokens and output_tokens. When the provider payload included cache fields, completion also includes cache_reported with cache_read_tokens and cache_creation_tokens (provider-reported only). Failed events include a safe public error, and uncertain events indicate the process stopped before a result was recorded. When measured UTF-8 provider-request payload pressure rises, session.compaction records measured bytes_before/bytes_after, a conservative bytes/4 token bound, summarizer mode (extractive, native, llm, or *_fallback_extractive), optional provider usage when a summarizer adapter reported it, and an untrusted summary preview; durable chat history rows are not deleted. When a turn injects a repository map into the system prompt, session.repository_map records measured map bytes, a bytes/4 token bound, file/symbol counts, and an untrusted preview. Cost is never estimated. */
        get: operations["streamEvents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/studios": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listStudios"];
        put?: never;
        post: operations["createStudio"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/studios/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getStudio"];
        put?: never;
        post?: never;
        delete: operations["deleteStudio"];
        options?: never;
        head?: never;
        patch: operations["patchStudio"];
        trace?: never;
    };
    "/v1/studios/{id}/doctor": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getStudioDoctor"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/studios/{id}/setup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["setupStudio"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/studios/{id}/uninstall": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["uninstallStudio"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listPeople"];
        put?: never;
        post: operations["createPerson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/bindings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getPeopleBindings"];
        put: operations["putPeopleBindings"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/import/munder-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["previewMunderImport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/import/munder": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["applyMunderImport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listPersonSessions"];
        put?: never;
        post: operations["createPersonSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/sessions/{id}/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["updatePersonSessionStatus"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/sessions/{id}/stop": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["stopPersonSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getPerson"];
        put: operations["updatePerson"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/{id}/archive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["archivePerson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/{id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["restorePerson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/{id}/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["startPersonSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/intents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listIntents"];
        put?: never;
        post: operations["createIntent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/intents/parse-diff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["parseIntentDiff"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/intents/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getIntent"];
        put?: never;
        post?: never;
        delete: operations["deleteIntent"];
        options?: never;
        head?: never;
        patch: operations["patchIntent"];
        trace?: never;
    };
    "/v1/intents/{id}/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["pauseIntent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/intents/{id}/resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["resumeIntent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/intents/{id}/reprioritize": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["reprioritizeIntent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/intents/{id}/apply-diff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["applyIntentDiff"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/creative/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listCreativeProjects"];
        put?: never;
        post: operations["createCreativeProject"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/creative/projects/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getCreativeProject"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch: operations["patchCreativeProject"];
        trace?: never;
    };
    "/v1/creative/projects/{id}/ingest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["ingestCreativeSource"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/creative/projects/{id}/render": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["startCreativeRender"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/creative/projects/{id}/render/{job_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getCreativeRenderJob"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/creative/projects/{id}/render/{job_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["cancelCreativeRenderJob"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/creative/projects/{id}/qa": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["runCreativeQa"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/creative/projects/{id}/media": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["streamCreativeMedia"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/creative/assets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["searchCreativeAssets"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/creative/assets/scan": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["scanCreativeAssets"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/adapters": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialAdapters"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/accounts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialAccounts"];
        put?: never;
        post: operations["upsertSocialAccount"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/accounts/{id}/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["verifySocialAccount"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/accounts/{id}/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["pauseSocialAccount"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/cost-estimate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["estimateSocialCost"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/brands": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialBrands"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/brands/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put: operations["putSocialBrand"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/brands/{id}/lint": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["lintSocialBrandCopy"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/brands/{id}/feedback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["recordSocialBrandFeedback"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSocialStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["pauseSocialGlobal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["resumeSocialGlobal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/campaigns": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialCampaigns"];
        put?: never;
        post: operations["createSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/campaigns/from-creative": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["createSocialCampaignFromCreative"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/campaigns/{id}/submit-review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["submitSocialCampaignReview"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/campaigns/{id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["approveSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/campaigns/{id}/schedule": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["scheduleSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/campaigns/{id}/publish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["publishSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/campaigns/{id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["cancelSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/campaigns/{id}/reconcile": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["reconcileSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/metrics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialMetrics"];
        put?: never;
        post: operations["recordSocialMetric"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/experiments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialExperiments"];
        put?: never;
        post: operations["createSocialExperiment"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/loops": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listLoops"];
        put?: never;
        post: operations["upsertLoop"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/loops/{id}/tick": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["tickLoop"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/loops/{id}/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["pauseLoop"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/loops/{id}/resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["resumeLoop"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/loops/{id}/lease": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getLoopLease"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listProjects"];
        put?: never;
        post: operations["createProject"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/sync": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["syncProjects"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getProject"];
        put?: never;
        post?: never;
        delete: operations["deleteProject"];
        options?: never;
        head?: never;
        patch: operations["patchProject"];
        trace?: never;
    };
    "/v1/projects/{id}/git/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectGitStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/git/diff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectGitDiff"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/git/stage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["stageProjectGitPaths"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/git/unstage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["unstageProjectGitPaths"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/git/log": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectGitLog"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/git/show": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectGitShow"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/git/stage-hunk": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["stageProjectGitHunk"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/git/commit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["commitProjectGit"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/artifacts": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["listProjectArtifacts"];
        put?: never;
        post: operations["createProjectArtifact"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/artifacts/{aid}/media": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["streamProjectArtifactMedia"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/people/promote-ephemeral": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["promoteEphemeralPerson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/goals/{id}/tasks/{task_id}/accept-artifact": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["acceptNonGitGoalTaskArtifact"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/attention": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listAttentionItems"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/attention/{id}/decide": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["decideAttentionItem"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/youtube/quota-estimate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["estimateYouTubeQuota"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/youtube/accounts/{id}/diagnostics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getYouTubeAccountDiagnostics"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/youtube/campaigns/{id}/upload": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["uploadYouTubeCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/social/youtube/campaigns/{id}/ingest-comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["ingestYouTubeComments"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/feedback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listFeedback"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/feedback/ingest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["ingestFeedback"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/feedback/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getFeedback"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/feedback/{id}/propose": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["decideFeedbackProposal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/feedback/{id}/draft-followup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["draftFeedbackFollowup"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listOrganizations"];
        put?: never;
        post: operations["createOrganization"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getOrganization"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch: operations["updateOrganization"];
        trace?: never;
    };
    "/v1/orgs/{id}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listOrgMembers"];
        put?: never;
        post: operations["createOrgMember"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{id}/members/{uid}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete: operations["deleteOrgMember"];
        options?: never;
        head?: never;
        patch: operations["updateOrgMember"];
        trace?: never;
    };
    "/v1/orgs/{id}/teams": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listOrgTeams"];
        put?: never;
        post: operations["createOrgTeam"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{id}/teams/{tid}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["addOrgTeamMember"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{id}/teams/{tid}/members/{uid}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete: operations["removeOrgTeamMember"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{id}/invites": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listOrgInvites"];
        put?: never;
        post: operations["createOrgInvite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/invites/{code}/accept": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["acceptOrgInvite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{id}/invites/{inv_id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["revokeOrgInvite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{id}/secrets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listOrgSecrets"];
        put?: never;
        post: operations["putOrgSecret"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/orgs/{id}/secrets/{secret_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete: operations["deleteOrgSecret"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/fleets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSharedFleets"];
        put?: never;
        post: operations["createSharedFleet"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/fleets/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSharedFleet"];
        put?: never;
        post?: never;
        delete: operations["deleteSharedFleet"];
        options?: never;
        head?: never;
        patch: operations["updateSharedFleet"];
        trace?: never;
    };
    "/v1/fleets/{id}/share": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["shareFleet"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/fleets/{id}/launch": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["launchSharedFleet"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/fleets/{id}/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["exportSharedFleet"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/fleets/import": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["importSharedFleet"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/sharing": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectSharing"];
        put: operations["updateProjectSharing"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listRunnerNodes"];
        put?: never;
        post: operations["registerRunnerNode"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSelfRunnerNode"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{id}/drain": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["drainRunnerNode"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete: operations["deleteRunnerNode"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{id}/heartbeat": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["heartbeatRunnerNode"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{id}/claim": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["claimRunnerLease"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{id}/leases/{lease_id}/progress": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["progressRunnerLease"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/nodes/{id}/leases/{lease_id}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["completeRunnerLease"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listEnterpriseAudit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/autopilots": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listAutopilots"];
        put?: never;
        post: operations["createAutopilot"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/autopilots/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getAutopilot"];
        put: operations["updateAutopilot"];
        post?: never;
        delete: operations["deleteAutopilot"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/autopilots/{id}/trigger": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["triggerAutopilot"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/autopilots/{id}/webhook": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Signed HMAC-SHA256 webhook ingress verified against X-Veasel-Signature-256 with optional webhook_filters evaluation. */
        post: operations["webhookAutopilot"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/autopilots/{id}/next-runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getAutopilotNextRuns"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/autopilots/{id}/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listAutopilotRuns"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/autopilots/{id}/runs/{run_id}/replay": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["replayAutopilotRun"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/autopilots/{id}/rotate-secret": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["rotateAutopilotSecret"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/governance/budgets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listGovernanceBudgets"];
        put: operations["updateGovernanceBudget"];
        post: operations["createGovernanceBudget"];
        delete: operations["deleteGovernanceBudget"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/governance/breakers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listGovernanceBreakers"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/governance/breakers/{id}/resolve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["resolveGovernanceBreaker"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/board/issues": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listBoardIssues"];
        put?: never;
        post: operations["createBoardIssue"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/board/issues/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getBoardIssue"];
        put?: never;
        post?: never;
        delete: operations["deleteBoardIssue"];
        options?: never;
        head?: never;
        patch: operations["updateBoardIssue"];
        trace?: never;
    };
    "/v1/board/issues/{id}/transition": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["transitionBoardIssue"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/board/issues/{id}/comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listBoardIssueComments"];
        put?: never;
        post: operations["createBoardIssueComment"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/board/issues/{id}/comments/{comment_id}/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["markBoardIssueCommentRead"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/board/issues/{id}/trigger-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["previewBoardIssueTrigger"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/board/issues/{id}/wakeup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["scheduleBoardIssueWakeup"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/board/wakeups/due": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listDueBoardWakeups"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/board/workflows/{project_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        get: operations["getBoardWorkflow"];
        put: operations["updateBoardWorkflow"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/analytics/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getAnalyticsSummary"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/providers/cli/quotas": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProviderCliQuotas"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sandbox/providers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSandboxProviders"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/activity": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listActivity"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/steer": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["listSessionSteerMessages"];
        put?: never;
        post: operations["enqueueSessionSteerMessage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectConfig"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/config/trust": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["trustProjectConfig"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/activity": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listProjectActivity"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/git/graph": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectGitGraph"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/git/push": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["pushProjectGitBranch"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/git/pr": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["createProjectGitPr"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/memories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listProjectMemories"];
        put?: never;
        post: operations["createProjectMemory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/memories/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["searchProjectMemories"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/memories/{memory_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                memory_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put: operations["updateProjectMemory"];
        post?: never;
        delete: operations["deleteProjectMemory"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/projects/{id}/memory-settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch: operations["updateProjectMemorySettings"];
        trace?: never;
    };
    "/v1/sessions/{id}/compact": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Persists a non-destructive manual compaction anchor and untrusted summary message for the session while keeping durable raw message rows and /rewind turn indices intact. Acquires the session turn lock and returns 409 Conflict when an operation is active. Emits a session.compaction event. */
        post: operations["compactSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/checkpoints": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists shadow checkpoints for the session workspace newest-first without modifying the repository .git directory. */
        get: operations["listSessionCheckpoints"];
        put?: never;
        /** @description Creates a manual shadow checkpoint for the session workspace. Acquires the session turn lock and per-workspace checkpoint lock. */
        post: operations["createSessionCheckpoint"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/checkpoints/prune": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Prunes older shadow checkpoints for the session workspace, keeping the newest N checkpoints. Acquires the session turn lock and per-workspace checkpoint lock. */
        post: operations["pruneSessionCheckpoints"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/checkpoints/{cp_id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                cp_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Captures an automatic pre-restore safety checkpoint and restores tracked workspace files to the specified shadow checkpoint. */
        post: operations["restoreSessionCheckpoint"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sessions/{id}/workspace/git/review": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Runs deterministic headless git diff inspection on the session repository and returns structured ReviewFinding items. */
        post: operations["reviewSessionGit"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/triage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Runs non-destructive runtime, OS sandbox containment, CLI harness, SQLite WAL, and self-hosted readiness diagnostics with all secrets redacted. Requires owner or admin role (or instance admin). */
        get: operations["getTriageReport"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/evals/inspect": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Inspects an ATIF-v1.8 trajectory from a confined workspace path or bounded inline JSON (max 16 MiB). */
        post: operations["inspectEvalTrajectory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/evals/grade": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Deterministically grades an ATIF-v1.8 trajectory against an eval-suite@1 case or explicit trajectory policy (max 16 MiB). */
        post: operations["gradeEvalTrajectory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/evals/score": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Computes unbiased pass@k, pass^k consistency, and promotion candidates across trial outcomes or confined workspace trace files (max 16 MiB). */
        post: operations["scoreEvalTrials"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/evals/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Converts an ATIF-v1.8 trajectory to credential-redacted OTLP GenAI JSON returned locally in the response body (outbound endpoint push disabled). */
        post: operations["exportEvalTrajectory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/goals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listAdmittedGoals"];
        put?: never;
        /** @description Records a Veasel Goal v1 or v2 manifest without scheduling work or verifying repository access. V2 permission declarations express intent only and do not grant access. V2 task dispatch currently fails closed until runtime permission enforcement is implemented. */
        post: operations["admitGoal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/goals/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getAdmittedGoal"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/goals/{id}/tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns an authenticated projection of an admitted goal's task graph, with tasks in a stable Kahn traversal. Initially ready tasks and children released by each completed task are enqueued in manifest order. Direct dependency lists retain manifest order. Task status and attempt history come from durable SQLite state. The 1 MiB admission limit bounds this projection. A running attempt whose owner process has exited or whose identity cannot be verified is reported as uncertain and is never replayed. This endpoint does not schedule, execute, or attach work. */
        get: operations["getAdmittedGoalTasks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/goals/{id}/tasks/{task_id}/accept": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Records an explicit local operator acceptance for the exact candidate SHA in a pass verification receipt. The bearer token identifies only the local API capability, not a named person. Veasel revalidates the immutable commit object, base ancestry, declared paths, and safe tree entries, then stores the acceptance record and transitions both task and attempt to succeeded in one transaction. This endpoint does not execute repository tests or prove free-text acceptance criteria; those remain part of the operator's review. It accepts a committed candidate SHA even if the mutable worktree HEAD has moved. */
        post: operations["acceptVerifiedGoalTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/goals/{id}/tasks/{task_id}/attempts/{attempt}/receipts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns a versioned safe API projection of evidence recorded for one durable task attempt. Full portable interoperability with Toolkit is not yet provided. The projection omits local repository and worktree filesystem paths. These receipts report Veasel's recorded reviewer result and operator acceptance; they are not independently verifiable proofs of repository contents or test execution. */
        get: operations["getGoalTaskAttemptReceipts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/goals/{id}/preflight": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Performs a read-only checkout readiness check on the stored Goal v1 or v2 manifest. It verifies each local canonical Git checkout root, matching GitHub origin fetch and push owner/name, exact full base commit IDs, and task paths against pinned-tree and working-tree symlink escapes. It makes no provider requests, does not access the network, and does not create worktrees or change repository state. The response is a point-in-time diagnostic, never durable dispatch authorization. An executor must revalidate immediately before creating a task worktree and verify the resulting worktree root before passing it to a worker. Goal v2 task dispatch remains disabled until its permission declarations are enforced by the runtime. Results contain only owner/name, counts, and bounded diagnostics; local paths, remotes, and credentials are never returned. It rejects elapsed deadlines, more than 128 attempts, more than 128 provider turns, or more than 86400 wall seconds. It validates checkouts only: runner and verifier identifiers are not resolved, and a successful result does not authorize dispatch. Git subprocesses receive an isolated environment that ignores inherited Git directory and configuration overrides, disables system and global Git configuration, and disallows SSH and non-file transport. Both raw and effective origin fetch/push URLs must identify the authorized GitHub repository. The endpoint never changes the parent process environment. Verification is bounded to 64 tasks, 64 paths per task, 128 total task paths, and 512 path components per goal. Git metadata checks share a 30-second deadline per preflight request. A 200 response may have checkouts_validated=false. */
        get: operations["preflightAdmittedGoal"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Liveness probe and the only unauthenticated route. Without a token it returns just {"healthy":true,"auth":"bearer","protocol":1}. The auth and protocol fields let a client tell a current backend from a legacy one that never enforced authentication (clients refuse to attach to a response without them). With a valid bearer token it also returns version and pid. */
        get: operations["getHealth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/readyz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Readiness probe returning {"ready":true,"self_hosted":bool} when SQLite and schema migrations are open, or 503 {"ready":false}. Unauthenticated in --self-hosted mode; leaks no pid or version. */
        get: operations["getReadiness"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Inspect the active self-hosted browser session (--self-hosted only). */
        get: operations["getBrowserSession"];
        put?: never;
        /** @description Exchange a bearer credential, OIDC token, or trusted-proxy identity for an HttpOnly SameSite=Lax veasel_session cookie (--self-hosted only). */
        post: operations["createBrowserSession"];
        /** @description Clear the veasel_session cookie (--self-hosted only). */
        delete: operations["deleteBrowserSession"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/rotate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Replaces the API token. The new value is written to the api-token file in the data directory (never returned in the response); the previous token stops working immediately. Returns 409 when the token is managed by VEASEL_API_TOKEN. */
        post: operations["rotateApiToken"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/magic-code/request": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Request a passwordless 6-digit email login code in --self-hosted mode (dispatches via SMTP when VEASEL_SMTP_HOST is configured or logs to server stdout locally). */
        post: operations["requestMagicCodeAuth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/magic-code/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Verify a 6-digit email magic code, set an HttpOnly signed session cookie, and optionally mint a scoped CLI token. */
        post: operations["verifyMagicCodeAuth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/pkce/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Initiate a CLI PKCE (S256) remote pairing challenge for `veasel auth login --remote`. */
        post: operations["startPkceAuth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/pkce/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Approve an active PKCE CLI pairing user code from an authenticated browser session. */
        post: operations["approvePkceAuth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/pkce/exchange": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Poll or exchange an approved PKCE challenge using the S256 code_verifier for a scoped CLI token. */
        post: operations["exchangePkceAuth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/capabilities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getCapabilities"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/config/model": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns the active provider and saved model profiles. API keys are never returned; only api_key_saved is exposed. */
        get: operations["getModelSettings"];
        put?: never;
        /** @description Selects a provider and updates its model, endpoint, and optional API key. Empty api_key preserves an existing key; clear_api_key removes it. Provider keys are stored in the OS keychain by default (Linux Secret Service, macOS Keychain, Windows Credential Manager) and fail closed when it is unavailable or locked; the response reports `secret_store` and, when saved keys cannot be used, a secret-free `secret_store_error`. The explicit opt-in `VEASEL_SECRET_STORE=file` keeps keys in the owner-only (0600) settings file, plaintext at rest. */
        post: operations["updateModelSettings"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/config/models": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Fetches a bounded model list from the selected provider's configured endpoint. The request uses the provider credential held by the server; response bodies and credentials are not logged. Redirects and retries are disabled. */
        get: operations["listProviderModels"];
        put?: never;
        /** @description Fetches models before a profile is saved. Credentials and an optional endpoint override are accepted in the request body only; this operation never persists settings and never returns credentials. Saved and environment credentials are attached only when the effective endpoint is the provider's catalog endpoint, the endpoint already saved for that provider, or the operator-configured `VEASEL_MODEL_BASE_URL`; for any other `base_url` the request must include its own `api_key` (providers that need no key are unaffected), otherwise the request fails with 400 and no stored key is sent. Requests use bounded timeouts and response size, and redirects are disabled. */
        post: operations["discoverProviderModels"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/config/runtime": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns persisted and effective runtime settings, including skill discovery toggles and environment variable overrides. */
        get: operations["getRuntimeSettings"];
        put?: never;
        /** @description Updates persisted runtime settings such as include_legacy_user_skill_roots and legacy_skill_sources. */
        post: operations["updateRuntimeSettings"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/plugins": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Discovers bounded local Agent Plugins and standalone Agent Skills visible for the supplied project directory scope, returning metadata without instruction bodies. Standalone skills appear as synthetic catalog entries with origin=standalone. Operator-managed symlink packages appear with origin=link. */
        get: operations["listAgentPlugins"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mcp-credentials": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists named HTTP header credential sets persisted in `$VEASEL_DATA_DIR/mcp-credentials.json`. Secret values are never returned; only credential names and header names are shown. Streamable HTTP configured MCP servers may reference a credential by name; literal server headers win on case-sensitive key conflicts at connect time. */
        get: operations["listMcpCredentials"];
        put?: never;
        /** @description Adds or replaces a named set of HTTP headers for Streamable HTTP MCP. Values are stored locally with owner-only file permissions when the platform supports chmod. Does not perform OAuth or interactive authorization discovery. */
        post: operations["upsertMcpCredential"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mcp-credentials/{name}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** @description Removes a named MCP HTTP credential. Configured servers that still reference the name fail at connect/trust until updated. */
        delete: operations["removeMcpCredential"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mcp-oauth/authorize": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Starts an MCP OAuth authorization-code + PKCE S256 flow. Persists the PKCE verifier in owner-only `$VEASEL_DATA_DIR/mcp-oauth-pending.json`. Returns the browser authorize URL and state; never returns the code verifier. `redirect_uri` must be loopback HTTP. Capability `mcp.oauth`. */
        post: operations["startMcpOauth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mcp-oauth/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Completes a pending MCP OAuth flow with an authorization `code`+`state` or a full loopback `callback_url`. Exchanges the code at the token endpoint and upserts `Authorization: Bearer` into the named MCP credential. Secret token values are never returned. */
        post: operations["completeMcpOauth"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mcp-oauth/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Refreshes a named MCP credential that previously received a refresh_token during authorize/complete. Uses owner-only `$VEASEL_DATA_DIR/mcp-oauth-refresh.json` for refresh metadata, exchanges `grant_type=refresh_token`, upserts `Authorization: Bearer` on the credential, and rotates stored refresh tokens when the server returns a new one. Secret values are never returned. Loopback listen remains headless (`veasel mcp oauth authorize --listen`). */
        post: operations["refreshMcpOauth"];
        /** @description Clears owner-only refresh metadata for a named MCP credential without deleting the credential headers. Idempotent when metadata is already absent. Secret values are never returned. */
        delete: operations["clearMcpOauthRefresh"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mcp-servers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists operator-configured MCP servers. User scope is always `$VEASEL_DATA_DIR/mcp-servers.json`. When `directory` is provided, also includes writable project-scope servers from `<directory>/.veasel/mcp-servers.json` and read-only imported portable `mcpServers` files (`.mcp.json`, `.cursor/mcp.json`). `.vscode/mcp.json` (`servers` key) is not imported. Secrets in headers are not returned; only header names, optional credential name, and URL origins are shown. Agent Plugin MCP servers remain listed under `/v1/plugins`. */
        get: operations["listConfiguredMcpServers"];
        put?: never;
        /** @description Adds or replaces a configured MCP server (stdio or streamable-http). Default scope is user (`$VEASEL_DATA_DIR/mcp-servers.json`). With `scope=project`, requires `directory` and writes `<directory>/.veasel/mcp-servers.json`. Does not download packages or run install scripts. Stdio commands must be a bare PATH name or absolute regular file; optional cwd must be an absolute directory. HTTP URLs follow the same origin/header rules as Agent Plugin MCP. Trust is separate (`POST /v1/sessions/{id}/mcp-servers` with `plugin_name=configured`). For a session workspace, a project-scoped server with the same name overrides the user-scoped entry in the plugin catalog. */
        post: operations["upsertConfiguredMcpServer"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/mcp-servers/{name}": {
        parameters: {
            query?: {
                scope?: "user" | "project";
                /** @description Required when scope is project. */
                directory?: string;
            };
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** @description Removes a configured MCP server from user or project scope. Does not delete PLUGIN_DATA under `plugin-data/configured/<name>`. */
        delete: operations["removeConfiguredMcpServer"];
        options?: never;
        head?: never;
        /** @description Enables or disables a configured MCP server without deleting it. Disabled servers are omitted from the plugin catalog and cannot be trusted until re-enabled. Use `scope` and `directory` query parameters for project-scope updates. */
        patch: operations["patchConfiguredMcpServer"];
        trace?: never;
    };
    "/api/v1/plugins/agents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists enabled plugin agents visible for the supplied project directory scope. When directory is omitted or unassigned, only global non-social plugin agents are returned. Instruction bodies are omitted. */
        get: operations["listPluginAgents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/plugins/components": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists durable per-plugin skill, MCP, and agent component enablement overrides persisted in `$VEASEL_DATA_DIR/plugin-components.json`. Absent entries default to enabled. Disabled components remain visible in `/v1/plugins` with `enabled=false` but cannot be trusted or session-activated. */
        get: operations["listPluginComponents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description Enables or disables one skill, MCP server, or agent inside an Agent Plugin package. Disabling refuses session skill activation, MCP trust, or plugin agent binding for that component. Enabling removes the override (default on). Does not delete PLUGIN_DATA. */
        patch: operations["patchPluginComponent"];
        trace?: never;
    };
    "/api/v1/plugins/links": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists operator-managed Agent Plugin directory links under the plugin directory. Also restores missing symlinks from `$VEASEL_DATA_DIR/plugin-links.json` when the registered package path still validates. Returns absolute package paths for link management only; ordinary catalog responses still omit filesystem paths for package contents. */
        get: operations["listPluginLinks"];
        put?: never;
        /** @description Validates an absolute local Agent Plugin package outside the plugin directory and creates a symlink named after the package. Idempotent when the same target is already linked. Optional `replace` updates an existing link that points elsewhere. Intended targets are also recorded in `$VEASEL_DATA_DIR/plugin-links.json` so a missing symlink can be restored on a later list. PLUGIN_DATA for that plugin name is preserved across relinks. Does not install from the network. */
        post: operations["addPluginLink"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/plugins/links/{name}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** @description Removes a managed plugin symlink by package name and drops the matching `$VEASEL_DATA_DIR/plugin-links.json` entry. Refuses to delete a non-link package directory. PLUGIN_DATA is left in place. */
        delete: operations["removePluginLink"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/plugins/links/{name}/scope": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** @description Updates the scope configuration (global, group, project, or social) for an existing managed plugin link without re-submitting its filesystem path. Enforces fail-closed social-visibility constraints for agent-toolkit-social-studio. */
        patch: operations["updatePluginLinkScope"];
        trace?: never;
    };
    "/api/v1/plugins/library": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists the integrated plugin Library from the generated catalog at `$VEASEL_CATALOG_PATH` (veasel-labs/agent-toolkit `generated/veasel-catalog.json`). Entries show trust, review state, the catalog-declared permission surface, and fail-closed installability; pending/revoked/experimental entries are never installable. Installed state comes from the existing plugin-link loader. */
        get: operations["listPluginLibrary"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/plugins/library/{id}/install": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Installs one reviewed Library entry through the existing plugin-link loader. Community entries require `allow_community`; entries declaring dangerous permissions require `accept_dangerous`. GitHub entries are cloned at the exact pinned commit and the resolved HEAD must equal the catalog sha. `update` replaces an existing link that points elsewhere. */
        post: operations["installPluginLibraryEntry"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/plugins/library/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** @description Removes an installed Library plugin link by catalog id. Refuses to delete a non-link package directory. */
        delete: operations["removePluginLibraryEntry"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/skills": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Discovers standalone SKILL.md packages from project and user agent skill roots without requiring plugin.json, honoring include_legacy_user_skill_roots and legacy_skill_sources runtime settings. Returns metadata only; instruction bodies stay on disk until a session enables the skill or the model loads one with agent_skill_load. */
        get: operations["listDiscoveredSkills"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSessions"];
        put?: never;
        post: operations["createSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSession"];
        put?: never;
        post?: never;
        /** @description Deletes the session, its chat history, and dependent session state (operations, workspace edits, shell commands, MCP calls, traces). Workspace files on disk are never touched. */
        delete: operations["deleteSession"];
        options?: never;
        head?: never;
        /** @description Renames the session and/or changes its server-persisted provider, model and permission mode. A preference change requires expected_prefs_version (optimistic concurrency): a stale value is a 409 carrying the current session, and so is any change while a turn is queued, running or cancelling. A target change always replaces provider and model together; provider+model together, or an installed-CLI provider alone, are accepted and a model alone is rejected (same rules as a per-turn target). Setting permission_mode bypass requires confirm_bypass true and writes a durable session.permission_bypass_confirmed audit event atomically with the change. Turns resolve explicit per-turn override, then this session preference, then the global default; the resolved values are stamped on the operation (resolved_provider, resolved_model, permission_mode, target_source). A stored provider that is no longer available fails the turn with 409 code session_provider_unavailable instead of running another provider. */
        patch: operations["updateSession"];
        trace?: never;
    };
    "/api/v1/providers/cli": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists installed-CLI providers (dual provider plane) with PATH install state, bounded version checks, and bounded non-mutating native auth checks only for CLIs with a verified status contract. Credential contents and raw command output are never returned. File presence alone remains unverified; quota and spend are never inferred. */
        get: operations["listCliProviders"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/usage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Aggregates provider-reported input and output tokens for completed turns across every session, with the same reported-only rules as the per-session summary. Includes groups by provider and model. Cost is a USD string when every usage-reported turn matches the pinned schedule; otherwise the literal unavailable. */
        get: operations["getUsage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/operations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists durable turn operations across all sessions, newest first. Pages are bounded to at most 100 rows and use the last operation id as the before cursor. Terminal rows follow the per-session retention bound; active jobs are included. The optional search term matches operation id, status, provider, model, error, or session title across retained history. A pruned cursor returns 400 so clients can restart from the newest page. */
        get: operations["listGlobalOperations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/operations/latest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists the newest durable turn operation for each session, newest first. Pages are bounded to at most 100 sessions and use the last operation id as the before cursor. Use this endpoint when projecting current session activity; unlike the history endpoint, older operations from a session are omitted. A pruned cursor returns 400 so clients can restart from the newest page. */
        get: operations["listLatestSessionOperations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/fork": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Duplicates the session and its chat history under a new id (title suffixed with " (fork)") so an alternative direction can be explored without losing the original conversation. Operations, usage, workspace edits, and tool state stay with the source session; the fork starts with a clean execution ledger. */
        post: operations["forkSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/handoff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Creates a fresh linked child session pre-seeded with a structured handoff summary (goal, touched files, verified receipts, remaining tasks, git branch/HEAD) so work continues cleanly in a fresh context window. */
        post: operations["createSessionHandoff"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/usage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Aggregates provider-reported input and output tokens for completed turns in this session. When adapters saw provider cache fields, also aggregates cache_read_tokens and cache_creation_tokens (provider-reported only; never estimated savings). Turns without adapter-reported usage are counted but do not contribute token totals. Cost is a USD string when every usage-reported turn matches the pinned schedule; otherwise the literal unavailable. Bytes/4 bounds elsewhere remain separate from these cache claims. */
        get: operations["getSessionUsage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/agent-budget": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Read-only cumulative parent/descendant token reservation and adapter-reported usage summary. Accounted tokens include conservative bounds retained for missing usage, retries, or interrupted calls; they are never labeled as actual usage. Aggregate USD is present only when every included provider call has adapter-reported actual cost. */
        get: operations["getSessionAgentBudget"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/subagents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists durable child agent runs delegated from this session. */
        get: operations["listSessionSubagents"];
        put?: never;
        /** @description Delegates an async child task in an isolated worktree. Only mode "async" and workspace "isolated-worktree" are accepted. */
        post: operations["createSessionSubagent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/subagents/{run_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSessionSubagent"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/subagents/{run_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["cancelSessionSubagent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/subagents/{run_id}/integrate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Creates ordinary parent workspace edit proposals from a terminal implementer child run. Never writes the parent checkout; each proposal still requires approval through the workspace edit API. */
        post: operations["integrateSessionSubagent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/teamwork": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists teamwork runs for this session along with the active non-terminal teamwork snapshot if present. */
        get: operations["listSessionTeamwork"];
        put?: never;
        /** @description Starts a native multi-agent teamwork run in this session, beginning with a scoping interview or launching planning directly when skip_interview is true. */
        post: operations["createSessionTeamwork"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/teamwork/{team_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns the complete live snapshot (run, interview, members, tasks, board) for a teamwork run. */
        get: operations["getSessionTeamwork"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/teamwork/{team_id}/interview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Submits scoping interview answers, launches with current brief, or skips the interview to start team planning immediately. */
        post: operations["answerSessionTeamworkInterview"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/teamwork/{team_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Requests cancellation of an active teamwork run and propagates cancellation to any running subagents. */
        post: operations["cancelSessionTeamwork"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/teamwork/{team_id}/integrate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Creates reviewable parent workspace edit proposals from terminal implementer worktrees in a teamwork run and reports cross-member path conflicts. */
        post: operations["integrateSessionTeamwork"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/context-handoffs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists retained bounded context handoff artifacts for provider switching. Hidden reasoning is never transferred. */
        get: operations["listSessionContextHandoffs"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/cli-approvals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Lists pending interactive approvals for installed-CLI tool calls in this session. `veasel tui` sets VEASEL_CLI_INTERACTIVE_APPROVALS=1 before spawning a new backend; a separately started backend must be launched with that setting to expose approvals. Otherwise CLI approvals deny immediately and never appear here. Requests are never auto-approved and each decision applies only to that request. */
        get: operations["listSessionCliApprovals"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/cli-approvals/{approval_id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Explicitly approves one pending CLI tool call. The blocked CLI turn resumes with the tool's own proposed input, verbatim. */
        post: operations["approveSessionCliApproval"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/cli-approvals/{approval_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Explicitly denies one pending CLI tool call. The CLI receives a deny and continues without that tool. */
        post: operations["rejectSessionCliApproval"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/messages": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Returns up to 100 persisted messages in chronological order, newest page first. Use the first message ID from a page as the exclusive before cursor to fetch the preceding page. Omitting before returns the latest page; limit defaults to 100. */
        get: operations["listSessionMessages"];
        put?: never;
        /** @description Completes and atomically stores a user and assistant turn in the session. Provider-native tool calls may list/read/search bounded workspace files and create durable single-file edit proposals. Requested workspace content is sent to the configured provider; proposed file contents are not written before explicit approval. Assistant text streams as durable assistant.delta events on /v1/events. Successful turns atomically persist history and a session.turn_completed event; failed or cancelled turns persist a terminal event with a safe public error. Send Prefer: respond-async to receive 202 immediately and follow that event or query the durable operation resource; without this preference the request waits and returns the full ChatExchange. Send a unique X-Veasel-Operation-ID UUID to allow cancellation; turns have a two-minute deadline. Set collect_trace true to opt into persisting an ATIF v1.8 trajectory for a successful operation; it includes the prompt and tool I/O, and should be treated as sensitive workspace content. */
        post: operations["sendSessionMessage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Idempotently returns or creates the global veasel_assistant session along with its chat history and live Veasel state snapshot. */
        get: operations["getAssistantSession"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/session/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Creates a fresh veasel_assistant session so history starts clean without breaking prior traces. Returns 409 if the current assistant session has an active turn. */
        post: operations["resetAssistantSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/messages": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Sends a user prompt or deterministic offline slash command (/overview, /projects, /project <id>, /sessions, /config, /sync-manifest, /help) to the global veasel_assistant session. Supports synchronous ChatExchange and Prefer respond-async (202 Accepted). */
        post: operations["sendAssistantMessage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/state": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Returns a live non-secret snapshot of Veasel state (version, counts, manifest sync status, active provider/model, execution policy, and studios). */
        get: operations["getAssistantState"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/manifest/sync": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Exports the SQLite clean-slate manifest atomically to VEASEL_MANIFEST_PATH or ~/.config/veasel/veasel.manifest.json. */
        post: operations["syncAssistantManifest"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/assistant/tools/execute": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Executes a single scoped veasel_* assistant tool against the active veasel_assistant session (used by the veasel assistant-mcp stdio bridge). */
        post: operations["executeAssistantTool"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/events": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Returns the retained message-created markers and durable turn-completion records for one session, in event order. Clients combine message markers with the persisted messages endpoint to reconstruct turn outcomes after reconnect or restart. Live assistant deltas are not replayed here. */
        get: operations["listSessionHistoryEvents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/operations": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists durable session turn operations newest-last. Includes queued jobs that survive restart and terminal statuses retained under the per-session bound. */
        get: operations["listSessionOperations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/operations/{operation_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        /** @description Returns durable async session turn status. The operation belongs to the session in the path. Queued jobs retain request payloads and resume after restart. A server restart classifies running or cancelling work as uncertain and never repeats provider or tool effects. */
        get: operations["getSessionOperation"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/operations/{operation_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Cancels an active session turn, including one waiting for its serialized session slot. The turn request returns 409; provider transports retain their provider slot until bounded network cleanup finishes. */
        post: operations["cancelSessionTurn"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/operations/{operation_id}/result": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        /** @description Returns the assistant text reconstructed from persisted deltas for this exact operation, avoiding ambiguity when turns share a session. */
        get: operations["getSessionOperationResult"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/operations/{operation_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operation_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Cancels an active direct chat completion. The completion request returns 409; provider transports retain their provider slot until bounded network cleanup finishes. */
        post: operations["cancelChatCompletion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/skills": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Returns the Agent Plugin skills enabled for this session. */
        get: operations["listSessionSkills"];
        put?: never;
        /** @description Enables or disables a validated Agent Plugin skill for the session. Enabled instructions are included as untrusted system context. */
        post: operations["setSessionSkill"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/skills/invoke": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Queues a one-shot skill body injection for the next session turn without lasting enablement. The TUI exposes `/skill run <source>/<skill>` and `$source/skill`. Explicit invoke is the trust act for project-scoped skills; content remains untrusted and is never executed. */
        post: operations["invokeSessionSkill"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/mcp-servers": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Returns MCP servers explicitly trusted for this session. */
        get: operations["listSessionMCPServers"];
        put?: never;
        /** @description Trusts or revokes a stdio or Streamable HTTP MCP server for this session. A trusted server connects or launches on the next model turn. Stdio uses the Veasel process user's OS privileges; HTTP is pinned to its configured origin and redirects are refused. */
        post: operations["setSessionMCPServerTrust"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/mcp-tool-calls": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists up to 50 recent MCP call proposals and outcomes without returning argument contents. Pending calls have not reached their MCP server; inspect one through the detail route. */
        get: operations["listMcpToolCallApprovals"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/mcp-tool-calls/{call_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        /** @description Returns the exact bounded MCP tool arguments and durably records inspection before approval. */
        get: operations["inspectMcpToolCallApproval"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/mcp-tool-calls/{call_id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Records one-time approval after inspection. The waiting model turn then invokes the exact MCP tool once; the API request does not execute the tool itself. */
        post: operations["approveMcpToolCall"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/mcp-tool-calls/{call_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Durably rejects a pending MCP call. The waiting provider turn receives a rejection error; Veasel does not retry the call. */
        post: operations["rejectMcpToolCall"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/files": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists at most 500 regular files beneath the session workspace. Common generated and dependency directories and all symbolic links are skipped. */
        get: operations["listWorkspaceFiles"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/file": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Reads one text file of at most 512000 bytes after resolving its path beneath the canonical session root. Outside-root symlinks, binary files, and parent traversal are rejected. */
        post: operations["readWorkspaceFile"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/search": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Searches literal, case-sensitive text beneath the session root, with bounded file, byte, and result counts. Binary and oversized files are skipped. */
        post: operations["searchWorkspace"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/git/diff": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getSessionGitDiff"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/git/worktrees": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists git worktrees for the session workspace by reading the repository git directory (no `git` subprocess). Includes the main checkout and linked worktrees under `.git/worktrees/`. Reports HEAD/branch when present, whether well-known git lock files exist, and `missing` when a linked worktree checkout directory is gone (stale admin entry). */
        get: operations["listSessionGitWorktrees"];
        put?: never;
        /** @description Adds a linked git worktree via `git worktree add` (argv only, no shell), or prunes stale worktree admin entries when `prune` is true (`git worktree prune`). Add requires an absolute unused path whose parent exists, and either `branch` (existing) or `new_branch` (`-b`). Prune must not combine with path/branch fields and returns the refreshed worktree catalog. Refuses when well-known git lock files are present. Runs with a bounded timeout against the repository main checkout. */
        post: operations["addSessionGitWorktree"];
        /** @description Removes a linked git worktree via `git worktree remove` (argv only, no shell). The main checkout cannot be removed. Optional `force` maps to `--force`. Refuses when well-known git lock files are present. */
        delete: operations["removeSessionGitWorktree"];
        options?: never;
        head?: never;
        /** @description Locks or unlocks a git worktree via `git worktree lock|unlock` (argv only, no shell). Optional `reason` is accepted only when locking. Refuses when well-known concurrent git lock files are present. */
        patch: operations["patchSessionGitWorktree"];
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/map": {
        parameters: {
            query?: {
                /** @description Optional UTF-8 ranking hint (paths or identifiers). Bounded to the workspace search query size. */
                hint?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Builds a deterministic extractive repository map for the session workspace. Ranking uses path/identifier hints when provided. The response reports measured UTF-8 bytes and a conservative bytes/4 token bound; it is not tree-sitter/PageRank parity with Aider and does not claim provider token savings. Map text is untrusted. */
        get: operations["getWorkspaceRepositoryMap"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/edits": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists recent workspace edit proposals and their durable review states. Proposal content is never applied by listing. */
        get: operations["listWorkspaceEdits"];
        put?: never;
        /** @description Stores a unified diff for one existing file or a new file in an existing directory. This operation never writes to the workspace. */
        post: operations["proposeWorkspaceEdit"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/edits/{edit_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        /** @description Returns one proposal diff and durably records that the review view was opened before approval. */
        get: operations["getWorkspaceEdit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/edits/{edit_id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Durably records approval, checks that the file still matches the reviewed snapshot, then applies the file replacement. An interrupted application is never replayed automatically. */
        post: operations["approveWorkspaceEdit"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/edits/{edit_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Durably rejects a pending proposal without changing the workspace. */
        post: operations["rejectWorkspaceEdit"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/commands": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists recent durable command proposals and outcomes. */
        get: operations["listShellCommandProposals"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/commands/{command_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        /** @description Returns the exact command, cwd and timeout, and durably records that the review view was opened. */
        get: operations["reviewShellCommandProposal"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/commands/{command_id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Durably records explicit approval before running the exact reviewed command. Shell execution defaults to the platform OS sandbox. An unset or invalid VEASEL_SHELL_SANDBOX fails closed if the backend is unavailable; auto and off also fail closed unless the explicit VEASEL_SHELL_ALLOW_UNSANDBOXED opt-in is set. Shell network is denied unless VEASEL_SHELL_SANDBOX_NETWORK=allow. Bounded timeout and output apply; execution is never retried after interruption. */
        post: operations["approveShellCommandProposal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/commands/{command_id}/reject": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Durably rejects a command proposal without executing it. */
        post: operations["rejectShellCommandProposal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/chat/completions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Sends bounded system, user, and assistant messages to the configured model provider. Send a unique X-Veasel-Operation-ID UUID and use /v1/operations/{operation_id}/cancel to cancel it. Turns have a two-minute deadline. */
        post: operations["createChatCompletion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Replays persisted events newer than Last-Event-ID, then streams new events. Catch-up reads return at most 500 events per poll so reconnect clients can drain a large backlog faster than the previous 100-event page. During quiet periods the stream emits `event: heartbeat` with `data: {}` about every 15 seconds so proxies and clients can detect a live connection without inventing session events. During session turns, assistant.delta events include data.operation_id and data.delta. Async turns begin with session.turn_started and end with session.turn_completed. Completion includes operation_id and status; successful events include provider and model, and when a provider adapter reported token counts they also include usage_reported with input_tokens and output_tokens. When the provider payload included cache fields, completion also includes cache_reported with cache_read_tokens and cache_creation_tokens (provider-reported only). Failed events include a safe public error, and uncertain events indicate the process stopped before a result was recorded. When measured UTF-8 provider-request payload pressure rises, session.compaction records measured bytes_before/bytes_after, a conservative bytes/4 token bound, summarizer mode (extractive, native, llm, or *_fallback_extractive), optional provider usage when a summarizer adapter reported it, and an untrusted summary preview; durable chat history rows are not deleted. When a turn injects a repository map into the system prompt, session.repository_map records measured map bytes, a bytes/4 token bound, file/symbol counts, and an untrusted preview. Cost is never estimated. */
        get: operations["streamEvents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/studios": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listStudios"];
        put?: never;
        post: operations["createStudio"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/studios/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getStudio"];
        put?: never;
        post?: never;
        delete: operations["deleteStudio"];
        options?: never;
        head?: never;
        patch: operations["patchStudio"];
        trace?: never;
    };
    "/api/v1/studios/{id}/doctor": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getStudioDoctor"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/studios/{id}/setup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["setupStudio"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/studios/{id}/uninstall": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["uninstallStudio"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listPeople"];
        put?: never;
        post: operations["createPerson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/bindings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getPeopleBindings"];
        put: operations["putPeopleBindings"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/import/munder-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["previewMunderImport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/import/munder": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["applyMunderImport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listPersonSessions"];
        put?: never;
        post: operations["createPersonSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/sessions/{id}/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["updatePersonSessionStatus"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/sessions/{id}/stop": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["stopPersonSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getPerson"];
        put: operations["updatePerson"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/{id}/archive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["archivePerson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/{id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["restorePerson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/{id}/start": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["startPersonSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/intents": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listIntents"];
        put?: never;
        post: operations["createIntent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/intents/parse-diff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["parseIntentDiff"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/intents/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getIntent"];
        put?: never;
        post?: never;
        delete: operations["deleteIntent"];
        options?: never;
        head?: never;
        patch: operations["patchIntent"];
        trace?: never;
    };
    "/api/v1/intents/{id}/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["pauseIntent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/intents/{id}/resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["resumeIntent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/intents/{id}/reprioritize": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["reprioritizeIntent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/intents/{id}/apply-diff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["applyIntentDiff"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/creative/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listCreativeProjects"];
        put?: never;
        post: operations["createCreativeProject"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/creative/projects/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getCreativeProject"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch: operations["patchCreativeProject"];
        trace?: never;
    };
    "/api/v1/creative/projects/{id}/ingest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["ingestCreativeSource"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/creative/projects/{id}/render": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["startCreativeRender"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/creative/projects/{id}/render/{job_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getCreativeRenderJob"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/creative/projects/{id}/render/{job_id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["cancelCreativeRenderJob"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/creative/projects/{id}/qa": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["runCreativeQa"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/creative/projects/{id}/media": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["streamCreativeMedia"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/creative/assets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["searchCreativeAssets"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/creative/assets/scan": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["scanCreativeAssets"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/adapters": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialAdapters"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/accounts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialAccounts"];
        put?: never;
        post: operations["upsertSocialAccount"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/accounts/{id}/verify": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["verifySocialAccount"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/accounts/{id}/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["pauseSocialAccount"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/cost-estimate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["estimateSocialCost"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/brands": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialBrands"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/brands/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put: operations["putSocialBrand"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/brands/{id}/lint": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["lintSocialBrandCopy"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/brands/{id}/feedback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["recordSocialBrandFeedback"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSocialStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["pauseSocialGlobal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["resumeSocialGlobal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/campaigns": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialCampaigns"];
        put?: never;
        post: operations["createSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/campaigns/from-creative": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["createSocialCampaignFromCreative"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/campaigns/{id}/submit-review": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["submitSocialCampaignReview"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/campaigns/{id}/approve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["approveSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/campaigns/{id}/schedule": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["scheduleSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/campaigns/{id}/publish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["publishSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/campaigns/{id}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["cancelSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/campaigns/{id}/reconcile": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["reconcileSocialCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/metrics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialMetrics"];
        put?: never;
        post: operations["recordSocialMetric"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/experiments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSocialExperiments"];
        put?: never;
        post: operations["createSocialExperiment"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/loops": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listLoops"];
        put?: never;
        post: operations["upsertLoop"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/loops/{id}/tick": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["tickLoop"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/loops/{id}/pause": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["pauseLoop"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/loops/{id}/resume": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["resumeLoop"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/loops/{id}/lease": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getLoopLease"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listProjects"];
        put?: never;
        post: operations["createProject"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/sync": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["syncProjects"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getProject"];
        put?: never;
        post?: never;
        delete: operations["deleteProject"];
        options?: never;
        head?: never;
        patch: operations["patchProject"];
        trace?: never;
    };
    "/api/v1/projects/{id}/git/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectGitStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/git/diff": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectGitDiff"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/git/stage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["stageProjectGitPaths"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/git/unstage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["unstageProjectGitPaths"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/git/log": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectGitLog"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/git/show": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectGitShow"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/git/stage-hunk": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["stageProjectGitHunk"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/git/commit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["commitProjectGit"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/artifacts": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["listProjectArtifacts"];
        put?: never;
        post: operations["createProjectArtifact"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/artifacts/{aid}/media": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["streamProjectArtifactMedia"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/people/promote-ephemeral": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["promoteEphemeralPerson"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/goals/{id}/tasks/{task_id}/accept-artifact": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["acceptNonGitGoalTaskArtifact"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/attention": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listAttentionItems"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/attention/{id}/decide": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["decideAttentionItem"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/youtube/quota-estimate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["estimateYouTubeQuota"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/youtube/accounts/{id}/diagnostics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getYouTubeAccountDiagnostics"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/youtube/campaigns/{id}/upload": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["uploadYouTubeCampaign"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/social/youtube/campaigns/{id}/ingest-comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["ingestYouTubeComments"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/feedback": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listFeedback"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/feedback/ingest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["ingestFeedback"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/feedback/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getFeedback"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/feedback/{id}/propose": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["decideFeedbackProposal"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/feedback/{id}/draft-followup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["draftFeedbackFollowup"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/orgs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listOrganizations"];
        put?: never;
        post: operations["createOrganization"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/orgs/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getOrganization"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch: operations["updateOrganization"];
        trace?: never;
    };
    "/api/v1/orgs/{id}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listOrgMembers"];
        put?: never;
        post: operations["createOrgMember"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/orgs/{id}/members/{uid}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete: operations["deleteOrgMember"];
        options?: never;
        head?: never;
        patch: operations["updateOrgMember"];
        trace?: never;
    };
    "/api/v1/orgs/{id}/teams": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listOrgTeams"];
        put?: never;
        post: operations["createOrgTeam"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/orgs/{id}/teams/{tid}/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["addOrgTeamMember"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/orgs/{id}/teams/{tid}/members/{uid}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete: operations["removeOrgTeamMember"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/orgs/{id}/invites": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listOrgInvites"];
        put?: never;
        post: operations["createOrgInvite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/orgs/invites/{code}/accept": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["acceptOrgInvite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/orgs/{id}/invites/{inv_id}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["revokeOrgInvite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/orgs/{id}/secrets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listOrgSecrets"];
        put?: never;
        post: operations["putOrgSecret"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/orgs/{id}/secrets/{secret_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete: operations["deleteOrgSecret"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/fleets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSharedFleets"];
        put?: never;
        post: operations["createSharedFleet"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/fleets/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSharedFleet"];
        put?: never;
        post?: never;
        delete: operations["deleteSharedFleet"];
        options?: never;
        head?: never;
        patch: operations["updateSharedFleet"];
        trace?: never;
    };
    "/api/v1/fleets/{id}/share": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["shareFleet"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/fleets/{id}/launch": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["launchSharedFleet"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/fleets/{id}/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["exportSharedFleet"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/fleets/import": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["importSharedFleet"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/sharing": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectSharing"];
        put: operations["updateProjectSharing"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/nodes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listRunnerNodes"];
        put?: never;
        post: operations["registerRunnerNode"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/nodes/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getSelfRunnerNode"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/nodes/{id}/drain": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["drainRunnerNode"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/nodes/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete: operations["deleteRunnerNode"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/nodes/{id}/heartbeat": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["heartbeatRunnerNode"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/nodes/{id}/claim": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["claimRunnerLease"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/nodes/{id}/leases/{lease_id}/progress": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["progressRunnerLease"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/nodes/{id}/leases/{lease_id}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["completeRunnerLease"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listEnterpriseAudit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/autopilots": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listAutopilots"];
        put?: never;
        post: operations["createAutopilot"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/autopilots/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getAutopilot"];
        put: operations["updateAutopilot"];
        post?: never;
        delete: operations["deleteAutopilot"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/autopilots/{id}/trigger": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["triggerAutopilot"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/autopilots/{id}/webhook": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Signed HMAC-SHA256 webhook ingress verified against X-Veasel-Signature-256 with optional webhook_filters evaluation. */
        post: operations["webhookAutopilot"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/autopilots/{id}/next-runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getAutopilotNextRuns"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/autopilots/{id}/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listAutopilotRuns"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/autopilots/{id}/runs/{run_id}/replay": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["replayAutopilotRun"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/autopilots/{id}/rotate-secret": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["rotateAutopilotSecret"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/governance/budgets": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listGovernanceBudgets"];
        put: operations["updateGovernanceBudget"];
        post: operations["createGovernanceBudget"];
        delete: operations["deleteGovernanceBudget"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/governance/breakers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listGovernanceBreakers"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/governance/breakers/{id}/resolve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["resolveGovernanceBreaker"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/board/issues": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listBoardIssues"];
        put?: never;
        post: operations["createBoardIssue"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/board/issues/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["getBoardIssue"];
        put?: never;
        post?: never;
        delete: operations["deleteBoardIssue"];
        options?: never;
        head?: never;
        patch: operations["updateBoardIssue"];
        trace?: never;
    };
    "/api/v1/board/issues/{id}/transition": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["transitionBoardIssue"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/board/issues/{id}/comments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listBoardIssueComments"];
        put?: never;
        post: operations["createBoardIssueComment"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/board/issues/{id}/comments/{comment_id}/read": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["markBoardIssueCommentRead"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/board/issues/{id}/trigger-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["previewBoardIssueTrigger"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/board/issues/{id}/wakeup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["scheduleBoardIssueWakeup"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/board/wakeups/due": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listDueBoardWakeups"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/board/workflows/{project_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        get: operations["getBoardWorkflow"];
        put: operations["updateBoardWorkflow"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/analytics/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getAnalyticsSummary"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/providers/cli/quotas": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProviderCliQuotas"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sandbox/providers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listSandboxProviders"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/activity": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listActivity"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/steer": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get: operations["listSessionSteerMessages"];
        put?: never;
        post: operations["enqueueSessionSteerMessage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/config": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectConfig"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/config/trust": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["trustProjectConfig"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/activity": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listProjectActivity"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/git/graph": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["getProjectGitGraph"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/git/push": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["pushProjectGitBranch"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/git/pr": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["createProjectGitPr"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/memories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["listProjectMemories"];
        put?: never;
        post: operations["createProjectMemory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/memories/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["searchProjectMemories"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/memories/{memory_id}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                memory_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put: operations["updateProjectMemory"];
        post?: never;
        delete: operations["deleteProjectMemory"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{id}/memory-settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch: operations["updateProjectMemorySettings"];
        trace?: never;
    };
    "/api/v1/sessions/{id}/compact": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Persists a non-destructive manual compaction anchor and untrusted summary message for the session while keeping durable raw message rows and /rewind turn indices intact. Acquires the session turn lock and returns 409 Conflict when an operation is active. Emits a session.compaction event. */
        post: operations["compactSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/checkpoints": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        /** @description Lists shadow checkpoints for the session workspace newest-first without modifying the repository .git directory. */
        get: operations["listSessionCheckpoints"];
        put?: never;
        /** @description Creates a manual shadow checkpoint for the session workspace. Acquires the session turn lock and per-workspace checkpoint lock. */
        post: operations["createSessionCheckpoint"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/checkpoints/prune": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Prunes older shadow checkpoints for the session workspace, keeping the newest N checkpoints. Acquires the session turn lock and per-workspace checkpoint lock. */
        post: operations["pruneSessionCheckpoints"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/checkpoints/{cp_id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                cp_id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Captures an automatic pre-restore safety checkpoint and restores tracked workspace files to the specified shadow checkpoint. */
        post: operations["restoreSessionCheckpoint"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sessions/{id}/workspace/git/review": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Runs deterministic headless git diff inspection on the session repository and returns structured ReviewFinding items. */
        post: operations["reviewSessionGit"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/triage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** @description Runs non-destructive runtime, OS sandbox containment, CLI harness, SQLite WAL, and self-hosted readiness diagnostics with all secrets redacted. Requires owner or admin role (or instance admin). */
        get: operations["getTriageReport"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/evals/inspect": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Inspects an ATIF-v1.8 trajectory from a confined workspace path or bounded inline JSON (max 16 MiB). */
        post: operations["inspectEvalTrajectory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/evals/grade": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Deterministically grades an ATIF-v1.8 trajectory against an eval-suite@1 case or explicit trajectory policy (max 16 MiB). */
        post: operations["gradeEvalTrajectory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/evals/score": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Computes unbiased pass@k, pass^k consistency, and promotion candidates across trial outcomes or confined workspace trace files (max 16 MiB). */
        post: operations["scoreEvalTrials"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/evals/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** @description Converts an ATIF-v1.8 trajectory to credential-redacted OTLP GenAI JSON returned locally in the response body (outbound endpoint push disabled). */
        post: operations["exportEvalTrajectory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        GoalAdmission: {
            /**
             * @description Goal v1 preserves legacy dispatch behavior; Goal v2 dispatch is fail-closed until permissions are enforced.
             * @enum {unknown}
             */
            schema_version: 1 | 2;
            id: string;
            title: string;
            authorized_repositories: {
                owner: string;
                name: string;
                path: string;
            }[];
            acceptance_criteria: {
                id: string;
                description: string;
                verification: string;
            }[];
            /** Format: date-time */
            deadline: string;
            budget: {
                /** @description Maximum total task attempts across the goal, including retries. */
                max_attempts: number;
                wall_seconds: number;
                provider_turns: number;
            };
            /** @enum {unknown} */
            delivery_mode: "report" | "draft";
            /** @description Required by Goal v2; declares the maximum requested effect set, but does not grant access. */
            policy_ceiling?: components["schemas"]["GoalPermissionEffect"][];
            tasks: ({
                id: string;
                title: string;
                repository: string;
                base_sha: string;
                paths: string[];
                depends_on: string[];
                /** @enum {unknown} */
                recipe: "research" | "bug" | "feature" | "migration" | "release";
                runner: string;
                verifier: string;
                verifier_provider?: string;
                verifier_model?: string;
                /** @description Required by Goal v2; requested effects are constrained by policy_ceiling and runtime policy. */
                permissions?: components["schemas"]["GoalPermissionEffect"][];
            } & (unknown & unknown))[];
        } & ({
            /** @constant */
            schema_version?: 1;
        } | {
            /** @constant */
            schema_version?: 2;
            policy_ceiling: unknown[];
            tasks?: unknown;
        });
        /** @enum {string} */
        GoalPermissionEffect: "repository.read" | "repository.write" | "workspace.read" | "workspace.write" | "creative.edit" | "creative.render" | "media.qa" | "research.fetch" | "social.draft" | "social.publish" | "process.execute" | "network.access" | "git.commit" | "git.push" | "github.read" | "github.issue.create" | "github.issue.update" | "github.pr.create" | "github.pr.update" | "github.comment.create" | "github.label.set" | "github.assign" | "github.close" | "github.merge" | "release.publish";
        GoalTasksProjection: {
            goal_id: string;
            /** @constant */
            status: "admitted";
            policy_ceiling?: components["schemas"]["GoalPermissionEffect"][];
            tasks: components["schemas"]["GoalTaskProjectionItem"][];
        };
        GoalTaskAcceptanceRequest: {
            attempt: string;
            candidate_sha: string;
            /** @constant */
            decision: "accept";
        };
        GoalTaskAcceptanceReceipt: {
            goal_id: string;
            task_id: string;
            attempt: number;
            repository: string;
            base_sha: string;
            candidate_sha: string;
            /** @constant */
            decision: "accept";
            /**
             * @description Capability label; not a named human identity.
             * @constant
             */
            actor: "local-api-bearer";
            integrity_checks: "candidate_commit_descendant_and_declared_paths"[];
            created_at: string;
        };
        GoalTaskReceiptProjection: {
            /** @constant */
            schema_version: 1;
            goal_id: string;
            task_id: string;
            attempt: number;
            verification_receipt?: components["schemas"]["GoalTaskVerificationEvidence"];
            acceptance_receipt?: components["schemas"]["GoalTaskAcceptanceEvidence"];
        };
        GoalTaskVerificationEvidence: {
            repository: string;
            base_sha: string;
            candidate_sha: string;
            verifier_id: string;
            verifier_version: string;
            reviewer_provider: string;
            reviewer_model: string;
            reviewer_run_id: string;
            lease_generation: number;
            /** @enum {unknown} */
            verdict: "pass" | "fail" | "uncertain";
            changed_paths: string[];
            created_at: string;
        };
        GoalTaskAcceptanceEvidence: {
            repository: string;
            base_sha: string;
            candidate_sha: string;
            /** @constant */
            decision: "accept";
            /**
             * @description Capability label; not a named human identity.
             * @constant
             */
            actor: "local-api-bearer";
            integrity_checks: string[];
            created_at: string;
        };
        GoalTaskProjectionItem: {
            id: string;
            title: string;
            repository: string;
            base_sha: string;
            paths: string[];
            depends_on: string[];
            recipe: string;
            runner: string;
            verifier: string;
            permissions?: components["schemas"]["GoalPermissionEffect"][];
            /** @enum {unknown} */
            status: "pending" | "running" | "verifying" | "verified" | "succeeded" | "failed" | "uncertain";
            verifier_provider: string;
            verifier_model: string;
            attempt_count: number;
            attempts: {
                attempt: number;
                /** @enum {unknown} */
                status: "running" | "verifying" | "succeeded" | "failed" | "uncertain";
                started_at: string;
                ended_at: string;
                effective_deadline: string;
                lease_expires_at: string;
                lease_generation: number;
            }[];
        };
        GoalPreflightReport: {
            goal_id: string;
            checkouts_validated: boolean;
            repositories: {
                owner: string;
                name: string;
                identity_verified: boolean;
                tasks_checked: number;
            }[];
            diagnostics: {
                /** @enum {string} */
                code: "manifest_invalid" | "deadline_elapsed" | "budget_limit" | "verification_limit" | "repository_has_no_tasks" | "repository_not_ready";
                message: string;
                repository?: string;
            }[];
        };
        Health: {
            healthy: boolean;
            /**
             * @description Caller-authentication scheme the server enforces. Absent on legacy backends.
             * @enum {string}
             */
            auth?: "bearer";
            /** @description Authentication protocol version (1 = bearer token on every route except GET /v1/health). */
            protocol?: number;
            /** @description Present only for authenticated callers. */
            version?: string;
            /** @description Present only for authenticated callers. */
            pid?: number;
            status?: string;
            self_hosted?: boolean;
        };
        ReadinessResponse: {
            ready: boolean;
            self_hosted?: boolean;
        };
        SessionAuthInfo: {
            ok: boolean;
            authenticated: boolean;
            auth_kind?: string;
            actor_id?: string;
            org_id?: string;
            user_id?: string;
            org_role?: string;
            is_instance_admin?: boolean;
            self_hosted: boolean;
        };
        Capabilities: {
            api_version: string;
            /** @description Includes mcp.stdio.sandbox.bubblewrap, mcp.stdio.sandbox.seatbelt, and mcp.stdio.sandbox.windows when VEASEL_MCP_STDIO_SANDBOX is require or auto and the platform wrap will run (every mode refuses to start without a backend unless the explicit VEASEL_SHELL_ALLOW_UNSANDBOXED opt-in is set, which is advertised as mcp.stdio.sandbox.unsandboxed_opt_in). Includes sessions.operations.list and sessions.operations.durable_queue for Prefer respond-async turns that persist as queued, resume after restart, and expose GET /v1/sessions/{id}/operations. sessions.operations.trace.atif_v1_8 covers opt-in successful operation trajectory export. Traces may contain prompt and workspace content. sessions.usage.prompt_cache means adapters persist provider-reported cache_read/cache_creation counters when present (OpenAI cached_tokens subset, Anthropic disjoint cache_*_input_tokens, Gemini cachedContentTokenCount); absent fields stay unreported and Veasel never invents savings. provider.anthropic.prompt_cache means Anthropic Messages requests emit cache_control markers (top-level automatic ephemeral plus system-block breakpoint when a system prompt is present); controlled by VEASEL_ANTHROPIC_PROMPT_CACHE (auto/1h/off). provider.openai.prompt_cache means OpenAI Chat Completions (catalog openai) and Responses (catalog openai-responses) requests emit prompt_cache_key (default veasel; override VEASEL_OPENAI_PROMPT_CACHE_KEY) and optional prompt_cache_retention when VEASEL_OPENAI_PROMPT_CACHE is 24h or in_memory; controlled by VEASEL_OPENAI_PROMPT_CACHE (auto/24h/in_memory/off). Not applied to Meta or generic openai-compatible gateways. provider.gemini.prompt_cache means Gemini generateContent requests emit cachedContent when VEASEL_GEMINI_CACHED_CONTENT names a resource and VEASEL_GEMINI_PROMPT_CACHE is not off; create/expire use explicit helpers (POST/DELETE cachedContents) and are not on the turn path. Request markers/keys enable caching attempts; they are not proof of cache hits—hits still require provider-reported cache fields. Also includes agent.tools.skill_load and agent.tools.skill_read_resource when model support is configured. skill_load lets the model fetch a discovered skill body without prior session enablement; skill_read_resource then reads bounded UTF-8 files from session-enabled or turn-loaded skill directories. Neither tool executes files. session.compaction is present when the runtime may replace older in-flight provider messages with an untrusted summary under measured UTF-8 payload pressure; it does not delete durable chat history or invent provider token savings. session.compaction.summarizer appears when VEASEL_SESSION_COMPACTION_SUMMARIZER is native or llm (structured local summary or one no-tools LLM completion with extractive fallback). workspace.repository_map and session.repository_map advertise the extractive repository map (GET /v1/sessions/{id}/workspace/map and optional turn injection); sizes are measured UTF-8 bytes plus a bytes/4 bound, not provider usage or tree-sitter/PageRank parity. */
            features: string[];
        };
        ModelSettingsInput: {
            /** @enum {string} */
            provider: "302-ai" | "302ai" | "abacus" | "abliteration-ai" | "above" | "agentrouter" | "agnes" | "ai-router" | "ai21" | "aiand" | "aimlapi" | "ainetcafe" | "aixy" | "aki-io" | "alibaba" | "alibaba-cn" | "alibaba-coding-plan" | "alibaba-coding-plan-cn" | "alibaba-token-plan" | "alibaba-token-plan-cn" | "ambient" | "amd" | "anthropic" | "anyapi" | "arcee" | "atomic-chat" | "auriko" | "bailing" | "baseten" | "bee" | "berget" | "blueclaw" | "bothub" | "cerebras" | "chutes" | "clarifai" | "claudinio" | "cline-pass" | "cloudferro-sherlock" | "cloudflare-workers-ai" | "coralbricks" | "cortecs" | "crof" | "crossmodel" | "crusoe" | "daoxe" | "dashscope" | "deepinfra" | "deepseek" | "digitalocean" | "dinference" | "drun" | "ebcloud" | "echo" | "edenai" | "empiriolabs" | "engy" | "evroc" | "fastrouter" | "fireworks" | "fireworks-ai" | "friendli" | "frogbot" | "gemini" | "github-copilot" | "gmi-cloud" | "gmicloud" | "greenpt" | "groq" | "helicone" | "hetzner" | "hpc-ai" | "huggingface" | "hyper" | "hyperbolic" | "iflowcn" | "impossibl" | "inception" | "inceptron" | "inco" | "inference" | "inferx" | "io-net" | "iteracompute" | "jalapeno" | "jiekou" | "kenari" | "kilo" | "kimi-code-plan-cn" | "kimi-code-plan-global" | "klokintegration" | "kosmik" | "kuae-cloud-coding-plan" | "lilac" | "llama" | "llama-cpp" | "llmgateway" | "llmgateway-providers" | "llmtech" | "llmtr" | "lmstudio" | "localai" | "longcat" | "lowrouter" | "lucidquery" | "meganova" | "melious" | "meta" | "minimax" | "mistral" | "mixlayer" | "moark" | "modal" | "model-oracle-ai" | "modelis" | "modelscope" | "moonshot" | "moonshotai" | "moonshotai-cn" | "morph" | "nan" | "nano-gpt" | "nearai" | "nebius" | "neuralwatt" | "nova" | "novita" | "novita-ai" | "nvidia" | "oci" | "ofox" | "ollama" | "ollama-cloud" | "openai" | "openai-compatible" | "openai-responses" | "opencode" | "opencode-go" | "openreason" | "openrouter" | "opper" | "orcarouter" | "ovhcloud" | "pareto" | "pendra" | "perplexity" | "pioneer" | "poe" | "poolside" | "prime" | "qihang-ai" | "qiniu-ai" | "regolo-ai" | "requesty" | "routing-run" | "runinfra" | "sakana" | "sambanova" | "sarvam" | "scaleway" | "scnet-token-plan" | "scx-ai" | "sensenova" | "siliconflow" | "siliconflow-cn" | "stackit" | "stepfun" | "stepfun-ai" | "stepfun-ai-step-plan" | "stepfun-step-plan" | "submodel" | "synthetic" | "tempr" | "tencent-coding-plan" | "tencent-token-plan" | "tencent-tokenhub" | "tensorx" | "the-grid-ai" | "tinfoil" | "together" | "tokengo" | "tokenrouter" | "trustedrouter" | "umans-ai" | "umans-ai-coding-plan" | "unorouter" | "upstage" | "vancine" | "venice" | "vercel" | "vispark" | "vllm" | "volcengine" | "volcengine-coding-plan" | "vultr" | "wallaby" | "wandb" | "xai" | "xiaomi" | "xiaomi-token-plan-ams" | "xiaomi-token-plan-cn" | "xiaomi-token-plan-sgp" | "xpersona" | "zai" | "zai-coding-plan" | "zeldoc" | "zenifra" | "zenmux" | "zhipuai" | "zhipuai-coding-plan";
            model: string;
            base_url: string;
            /** @description Omit or send an empty string to preserve the saved key. */
            api_key?: string;
            /** @default false */
            clear_api_key: boolean;
            /** @description Optional generated-token limit. Omit to preserve the saved setting; 0 selects Veasel's 4,096-token default, except Meta, where Veasel omits the Responses API field so Meta applies its own limit. */
            max_output_tokens?: 0 | number;
        };
        ModelSettingsView: {
            /** @enum {string} */
            active_provider: "302-ai" | "302ai" | "abacus" | "abliteration-ai" | "above" | "agentrouter" | "agnes" | "ai-router" | "ai21" | "aiand" | "aimlapi" | "ainetcafe" | "aixy" | "aki-io" | "alibaba" | "alibaba-cn" | "alibaba-coding-plan" | "alibaba-coding-plan-cn" | "alibaba-token-plan" | "alibaba-token-plan-cn" | "ambient" | "amd" | "anthropic" | "anyapi" | "arcee" | "atomic-chat" | "auriko" | "bailing" | "baseten" | "bee" | "berget" | "blueclaw" | "bothub" | "cerebras" | "chutes" | "clarifai" | "claudinio" | "cline-pass" | "cloudferro-sherlock" | "cloudflare-workers-ai" | "coralbricks" | "cortecs" | "crof" | "crossmodel" | "crusoe" | "daoxe" | "dashscope" | "deepinfra" | "deepseek" | "digitalocean" | "dinference" | "drun" | "ebcloud" | "echo" | "edenai" | "empiriolabs" | "engy" | "evroc" | "fastrouter" | "fireworks" | "fireworks-ai" | "friendli" | "frogbot" | "gemini" | "github-copilot" | "gmi-cloud" | "gmicloud" | "greenpt" | "groq" | "helicone" | "hetzner" | "hpc-ai" | "huggingface" | "hyper" | "hyperbolic" | "iflowcn" | "impossibl" | "inception" | "inceptron" | "inco" | "inference" | "inferx" | "io-net" | "iteracompute" | "jalapeno" | "jiekou" | "kenari" | "kilo" | "kimi-code-plan-cn" | "kimi-code-plan-global" | "klokintegration" | "kosmik" | "kuae-cloud-coding-plan" | "lilac" | "llama" | "llama-cpp" | "llmgateway" | "llmgateway-providers" | "llmtech" | "llmtr" | "lmstudio" | "localai" | "longcat" | "lowrouter" | "lucidquery" | "meganova" | "melious" | "meta" | "minimax" | "mistral" | "mixlayer" | "moark" | "modal" | "model-oracle-ai" | "modelis" | "modelscope" | "moonshot" | "moonshotai" | "moonshotai-cn" | "morph" | "nan" | "nano-gpt" | "nearai" | "nebius" | "neuralwatt" | "nova" | "novita" | "novita-ai" | "nvidia" | "oci" | "ofox" | "ollama" | "ollama-cloud" | "openai" | "openai-compatible" | "openai-responses" | "opencode" | "opencode-go" | "openreason" | "openrouter" | "opper" | "orcarouter" | "ovhcloud" | "pareto" | "pendra" | "perplexity" | "pioneer" | "poe" | "poolside" | "prime" | "qihang-ai" | "qiniu-ai" | "regolo-ai" | "requesty" | "routing-run" | "runinfra" | "sakana" | "sambanova" | "sarvam" | "scaleway" | "scnet-token-plan" | "scx-ai" | "sensenova" | "siliconflow" | "siliconflow-cn" | "stackit" | "stepfun" | "stepfun-ai" | "stepfun-ai-step-plan" | "stepfun-step-plan" | "submodel" | "synthetic" | "tempr" | "tencent-coding-plan" | "tencent-token-plan" | "tencent-tokenhub" | "tensorx" | "the-grid-ai" | "tinfoil" | "together" | "tokengo" | "tokenrouter" | "trustedrouter" | "umans-ai" | "umans-ai-coding-plan" | "unorouter" | "upstage" | "vancine" | "venice" | "vercel" | "vispark" | "vllm" | "volcengine" | "volcengine-coding-plan" | "vultr" | "wallaby" | "wandb" | "xai" | "xiaomi" | "xiaomi-token-plan-ams" | "xiaomi-token-plan-cn" | "xiaomi-token-plan-sgp" | "xpersona" | "zai" | "zai-coding-plan" | "zeldoc" | "zenifra" | "zenmux" | "zhipuai" | "zhipuai-coding-plan";
            profiles: {
                [key: string]: {
                    model: string;
                    base_url: string;
                    api_key_saved: boolean;
                    max_output_tokens: 0 | number;
                };
            };
            /** @description Built-in provider presets. OpenAI-compatible entries share Chat Completions; OpenAI Responses and Meta Model API use Responses. Endpoints can be overridden. */
            providers: {
                id: string;
                name: string;
                description: string;
                /** @enum {string} */
                protocol: "openai-compatible" | "openai-responses" | "anthropic" | "gemini";
                base_url: string;
                environment_key: string;
                documentation_url?: string;
                requires_api_key: boolean;
            }[];
            /**
             * @description Where saved provider keys live. `keychain` is the OS credential store; `file` is the explicit VEASEL_SECRET_STORE=file opt-in (owner-only file, plaintext at rest).
             * @enum {string}
             */
            secret_store: "keychain" | "file";
            /** @description Present only when saved keys cannot be used right now (locked or missing keychain, interrupted migration). Actionable and never contains a secret. Dependent providers report an error instead of falling back to another credential source. */
            secret_store_error?: string;
            /** @description Provider IDs with a saved or environment credential. Secret values are never included. */
            configured_providers?: string[];
            /** @description True when a chat turn could run immediately, resolving saved profiles and environment configuration exactly as turn execution does. */
            model_ready?: boolean;
        };
        ModelCatalogView: {
            provider: string;
            /** @description Chat-and-tool-compatible models exposed by the provider adapter. Unsupported output modalities may be omitted. */
            models: {
                id: string;
                name: string;
                /** @description Optional pinned USD per million input tokens from Veasel's cost schedule. Omitted when the model is unpriced. */
                input_per_mtok?: number;
                /** @description Optional pinned USD per million output tokens from Veasel's cost schedule. Omitted when the model is unpriced. */
                output_per_mtok?: number;
                /** @description Present with rate fields when pinned (usd_per_million_tokens). Never invents rates. */
                cost_unit?: string;
            }[];
        };
        ModelCatalogInput: {
            /** @description Provider catalog ID. */
            provider: string;
            /** @description Optional HTTPS or loopback HTTP endpoint override. */
            base_url?: string;
            /** @description Optional transient key used for this discovery request. Not persisted or returned. */
            api_key?: string;
            /**
             * @description Ignore an existing saved key during discovery; a provider environment key still takes precedence.
             * @default false
             */
            clear_api_key: boolean;
        };
        PluginCatalog: {
            plugins: components["schemas"]["PluginCatalogEntry"][];
            diagnostics: components["schemas"]["PluginDiagnostic"][];
        };
        PluginCatalogEntry: {
            name: string;
            version: string;
            description: string;
            skills: components["schemas"]["PluginSkillSummary"][];
            /** @description Validated declarations. Stdio and Streamable HTTP servers can be trusted per session; trusted servers may connect during the next model turn. Redirects are refused for HTTP servers. */
            mcp_servers: components["schemas"]["PluginMCPServerSummary"][];
            agents?: components["schemas"]["PluginAgentSummary"][];
            diagnostics: components["schemas"]["PluginDiagnostic"][];
            /** @description Present only when the package declares a valid Veasel client extension. Omitted otherwise. */
            veasel_extension?: components["schemas"]["VeaselCodeExtension"];
            /** @description Set to standalone for synthetic SKILL.md entries, link for operator-managed symlink packages, or configured for user-scoped MCP servers from `/v1/mcp-servers`; omitted for ordinary in-directory Agent Plugin packages. */
            origin?: string;
            scope?: components["schemas"]["PluginLinkScope"];
        };
        ConfiguredMCPCatalog: {
            /**
             * @description `user` when only `$VEASEL_DATA_DIR/mcp-servers.json` is considered; `mixed` when a workspace directory also contributes project or imported servers.
             * @enum {string}
             */
            scope: "user" | "mixed";
            /** @description Absolute path of the user-scope JSON file when available. */
            path?: string;
            /** @description Absolute path of `<workspace>/.veasel/mcp-servers.json` when a workspace directory was supplied. */
            project_path?: string;
            /** @description Absolute paths of read-only imported portable mcpServers files (`.mcp.json`, `.cursor/mcp.json`) when present. */
            import_paths?: string[];
            servers: components["schemas"]["ConfiguredMCPServerView"][];
        };
        ConfiguredMCPServerView: {
            name: string;
            /** @enum {string} */
            scope: "user" | "project" | "project-import";
            /** @description Relative or basename path of the file that defined this server (for example `.veasel/mcp-servers.json` or `.mcp.json`). */
            config_file?: string;
            enabled: boolean;
            /** @enum {string} */
            transport: "stdio" | "streamable-http";
            command?: string;
            args?: string[];
            cwd?: string;
            /** @description Environment variable names only; values are never returned. */
            env_keys?: string[];
            url_origin?: string;
            /** @description Literal header names only; values are never returned. Named credential header names are not duplicated here. */
            header_names?: string[];
            /** @description Optional name of a `/v1/mcp-credentials` entry merged into Streamable HTTP headers at connect time. */
            credential?: string;
        };
        ConfiguredMCPServerInput: {
            name: string;
            /** @enum {string} */
            transport: "stdio" | "streamable-http";
            /** @description Bare executable name or absolute file path for stdio. */
            command?: string;
            args?: string[];
            /** @description Optional absolute working directory for stdio. */
            cwd?: string;
            env?: {
                [key: string]: string;
            };
            /** @description Absolute HTTP(S) URL for streamable-http. */
            url?: string;
            headers?: {
                [key: string]: string;
            };
            /** @description Optional `/v1/mcp-credentials` name for streamable-http only. Stdio rejects credential. */
            credential?: string;
            /** @default true */
            enabled: boolean;
            /**
             * @default user
             * @enum {string}
             */
            scope: "user" | "project";
            /** @description Workspace directory required when scope is project. */
            directory?: string;
        };
        MCPCredentialCatalog: {
            /** @description Absolute path of mcp-credentials.json when available. */
            path?: string;
            credentials: components["schemas"]["MCPCredentialView"][];
        };
        MCPCredentialView: {
            name: string;
            /** @description Header names only; values are never returned. */
            header_names: string[];
            /** @description True when owner-only refresh metadata exists for this credential. Never exposes refresh token values. */
            oauth_refresh?: boolean;
        };
        MCPCredentialInput: {
            name: string;
            /** @description Validated HTTP headers stored locally; values are never returned by list/get views. */
            headers: {
                [key: string]: string;
            };
        };
        MCPCredentialRemoval: {
            removed: string;
        };
        MCPOAuthAuthorizeInput: {
            /** @description Named MCP credential that will receive Authorization Bearer after completion. */
            credential: string;
            authorization_endpoint: string;
            token_endpoint: string;
            client_id: string;
            /** @description Loopback HTTP redirect URI (127.0.0.1/localhost/::1). */
            redirect_uri: string;
            scope?: string;
            /** @description Optional RFC 8707 resource parameter. */
            resource?: string;
        };
        MCPOAuthAuthorizeView: {
            credential: string;
            state: string;
            authorize_url: string;
            redirect_uri: string;
            /** @enum {string} */
            code_challenge_method: "S256";
        };
        MCPOAuthCompleteInput: {
            credential: string;
            /** @description Required when callback_url is omitted. */
            state?: string;
            /** @description Required when callback_url is omitted. */
            code?: string;
            /** @description Full loopback redirect URL including query; alternative to code+state. */
            callback_url?: string;
        };
        ConfiguredMCPEnableInput: {
            enabled: boolean;
        };
        ConfiguredMCPRemoval: {
            removed: string;
        };
        PluginComponentCatalog: {
            /** @description Absolute path of plugin-components.json when available. */
            path?: string;
            components: components["schemas"]["PluginComponentView"][];
        };
        PluginComponentView: {
            plugin: string;
            /** @enum {string} */
            kind: "skill" | "mcp" | "agent";
            name: string;
            enabled: boolean;
        };
        PluginComponentToggleInput: {
            plugin: string;
            /** @enum {string} */
            kind: "skill" | "mcp" | "agent";
            name: string;
            enabled: boolean;
        };
        PluginLinkScope: {
            /**
             * @default global
             * @enum {string}
             */
            scope: "global" | "group" | "project" | "social";
            group_ids?: string[];
            project_ids?: string[];
            /** @default false */
            require_social_enabled: boolean;
        };
        PluginLinkScopeInput: {
            /** @enum {string} */
            scope?: "global" | "group" | "project" | "social";
            group_ids?: string[];
            project_ids?: string[];
            require_social_enabled?: boolean;
        };
        PluginAgentSummary: {
            name: string;
            description: string;
            kind?: string;
            tools?: string[];
            skills?: string[];
            model_tier?: string;
            effort?: string;
            enabled: boolean;
        };
        PluginAgentView: {
            /** @description Identifier formatted as <plugin_name>/<agent_name>. */
            id: string;
            plugin_name: string;
            name: string;
            description: string;
            kind?: string;
            tools?: string[];
            skills?: string[];
            model_tier?: string;
            effort?: string;
            scope: components["schemas"]["PluginLinkScope"];
            enabled: boolean;
        };
        PluginAgentCatalog: {
            ok: boolean;
            directory: string;
            agents: components["schemas"]["PluginAgentView"][];
        };
        RuntimeSettingsInput: {
            /** @enum {string} */
            shell_sandbox_network?: "deny" | "allow";
            /** @enum {string} */
            sandbox_provider?: "os" | "docker" | "podman" | "apple-container";
            /** @enum {string} */
            mcp_stdio_sandbox?: "auto" | false;
            architect_model?: string;
            editor_model?: string;
            prompt_caching?: boolean;
            session_compaction_summarizer?: boolean;
            parent_token_budget?: number;
            child_token_budget?: number;
            parent_cost_budget_usd?: number;
            child_cost_budget_usd?: number;
            allow_unpriced_models?: boolean;
            mcp_lazy_discovery?: boolean;
            mcp_lazy_threshold?: number;
            /** @enum {string} */
            exthost_runtime?: "auto" | "bun" | "node" | "disabled";
            /**
             * @description Whether legacy user-home skill roots (~/.agents, ~/.claude, ~/.codex, etc.) are included in skill discovery.
             * @default true
             */
            include_legacy_user_skill_roots: boolean;
            /** @description Optional allowlist of legacy user skill root sources; empty includes all sources when include_legacy_user_skill_roots is true. */
            legacy_skill_sources?: ("agents" | "claude" | "codex" | "cursor" | "opencode" | "gemini" | "pi" | "qwen" | "copilot")[];
        };
        RuntimeSettingsView: {
            shell_sandbox_network: string;
            sandbox_provider: string;
            mcp_stdio_sandbox: string;
            architect_model: string;
            editor_model: string;
            prompt_caching: boolean;
            session_compaction_summarizer: boolean;
            parent_token_budget: number;
            child_token_budget: number;
            parent_cost_budget_usd: number;
            child_cost_budget_usd: number;
            allow_unpriced_models: boolean;
            mcp_lazy_discovery: boolean;
            mcp_lazy_threshold: number;
            exthost_runtime: string;
            include_legacy_user_skill_roots: boolean;
            legacy_skill_sources: string[];
            effective_shell_sandbox_network: string;
            effective_sandbox_provider: string;
            effective_mcp_stdio_sandbox: string;
            effective_architect_model: string;
            effective_editor_model: string;
            effective_prompt_caching: boolean;
            effective_session_compaction_summarizer: boolean;
            effective_parent_token_budget: number;
            effective_child_token_budget: number;
            effective_parent_cost_budget_usd: number;
            effective_child_cost_budget_usd: number;
            effective_allow_unpriced_models: boolean;
            effective_mcp_lazy_discovery: boolean;
            effective_mcp_lazy_threshold: number;
            effective_exthost_runtime: string;
            effective_include_legacy_user_skill_roots: boolean;
            effective_legacy_skill_sources: string[];
            env_overrides: string[];
        };
        PluginLinkCatalog: {
            links: components["schemas"]["PluginLink"][];
            diagnostics: components["schemas"]["PluginDiagnostic"][];
        };
        PluginLink: {
            name: string;
            /** @description Absolute filesystem path of the linked Agent Plugin package. */
            path: string;
            /** @description Optional package version from plugin.json when present. */
            version?: string;
            /** @description Optional package description from plugin.json when present. */
            description?: string;
            /** @description Optional com.veasel.code display_name when present. */
            display_name?: string;
            /** @description Number of valid Skill components discovered in the package. */
            skill_count: number;
            /** @description Number of accepted MCP servers discovered in the package. */
            mcp_server_count: number;
            /** @description Number of valid Agent components discovered in the package. */
            agent_count?: number;
            scope?: components["schemas"]["PluginLinkScope"];
        };
        PluginLinkInput: {
            /** @description Absolute path to a local Agent Plugin package directory outside the plugin directory. */
            path: string;
            /**
             * @description When true, replace an existing managed link that already points at a different package path.
             * @default false
             */
            replace: boolean;
            /**
             * @description Optional visibility scope for this linked plugin.
             * @enum {string}
             */
            scope?: "global" | "group" | "project" | "social";
            group_ids?: string[];
            project_ids?: string[];
            /** @default false */
            require_social_enabled: boolean;
        };
        PluginLinkRemoval: {
            removed: string;
        };
        LibraryInstallInput: {
            /** @default false */
            allow_community: boolean;
            /** @default false */
            accept_dangerous: boolean;
            /** @default false */
            update: boolean;
        };
        LibraryEntryView: {
            id: string;
            version: string;
            license: string;
            trust: string;
            review: string;
            installable: boolean;
            installable_reason: string;
            opt_in_required: boolean;
            permissions_summary: string;
            installed: boolean;
            /** @description Whether approved external source review metadata is complete and bound to the pinned commit. Free-form reviewer text and evidence URLs are not exposed. */
            review_provenance_valid?: boolean;
        };
        LibraryCatalogView: {
            name: string;
            entries: components["schemas"]["LibraryEntryView"][];
        };
        SkillsCatalog: {
            skills: components["schemas"]["StandaloneSkillSummary"][];
            diagnostics: components["schemas"]["PluginDiagnostic"][];
            roots: components["schemas"]["StandaloneSkillRootSummary"][];
        };
        StandaloneSkillSummary: {
            /** @description source/name identifier used with session skill enablement */
            key: string;
            name: string;
            description: string;
            /** @description agents, claude, cursor, opencode, configured, ... */
            source: string;
            /** @description project, user, or configured */
            scope: string;
            /** @description Absolute discovery root that contained the skill */
            root: string;
            allowed_tools_declared: boolean;
            allowed_tools: string[];
        };
        StandaloneSkillRootSummary: {
            path: string;
            source: string;
            scope: string;
            label: string;
        };
        VeaselCodeExtension: {
            /** @description Optional label from extensions["com.veasel.code"]. It does not replace the plugin name used in commands. */
            display_name?: string;
            /** @description True when a com.veasel.code directory resolves inside the package. Contents are not returned or executed. */
            has_directory?: boolean;
        };
        PluginSkillSummary: {
            name: string;
            description: string;
            /** @description True when the skill declares the experimental Agent Skills allowed-tools field, including when its list is empty. */
            allowed_tools_declared: boolean;
            /** @description Sorted, deduplicated tool names declared by the skill. An empty list with allowed_tools_declared true restricts the skill to no tools. */
            allowed_tools: string[];
            /** @description Present for standalone discoveries; identifies the agent skill root family. */
            source?: string;
            /** @description Present for standalone discoveries; project, user, or configured. */
            scope?: string;
            /** @description False when an operator disabled this skill via `/v1/plugins/components`. */
            enabled: boolean;
        };
        PluginMCPServerSummary: {
            name: string;
            transport: string;
            /** @description Executable token declared by the plugin, or a resolved package path for a ./ command; empty for other transports. */
            command: string;
            /** @description Lowercase scheme and host with port, if present; path and query are omitted. */
            url_origin: string;
            /** @description Number of configured headers. */
            header_count: number;
            /** @description Sorted configured header names; header values are not returned. */
            header_names: string[];
        };
        PluginDiagnostic: {
            component: string;
            message: string;
        };
        SessionPluginSkill: {
            plugin_name: string;
            skill_name: string;
        };
        SessionPluginMCPServer: {
            plugin_name: string;
            server_name: string;
        };
        /** @description Computed at response time from VEASEL_SHELL_SANDBOX or VEASEL_MCP_STDIO_SANDBOX and platform backends. Not persisted. network is deny|allow for wrapped shell (VEASEL_SHELL_SANDBOX_NETWORK), shared for wrapped MCP stdio, and none when approval would be refused, and host when unsandboxed through the explicit VEASEL_SHELL_ALLOW_UNSANDBOXED opt-in. */
        ReviewSandboxPreview: {
            /** @enum {string} */
            mode: false | "auto" | "require";
            /** @description True only when the explicit VEASEL_SHELL_ALLOW_UNSANDBOXED opt-in will run approved shell with no OS sandbox. */
            unsandboxed?: boolean;
            /** @description True only when this process will wrap on the current platform. */
            will_wrap: boolean;
            /** @enum {string} */
            backend: "none" | "bubblewrap" | "seatbelt" | "windows";
            /**
             * @description Effective network posture for the reviewed process.
             * @enum {string}
             */
            network: "deny" | "allow" | "shared" | "host" | "none";
        };
        PluginMCPToolCallApproval: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            operation_id: string;
            plugin_name: string;
            server_name: string;
            tool_name: string;
            /** @description Exact JSON object sent by the model */
            arguments_json: string;
            /** @enum {string} */
            status: "pending" | "approved" | "running" | "completed" | "rejected" | "failed" | "cancelled" | "uncertain";
            /** @description Empty until the detail view records inspection. */
            reviewed_at: string;
            created_at: string;
            updated_at: string;
            /** @description Preview for trusted stdio MCP processes. Streamable HTTP ignores the wrap; default mode is off. */
            stdio_sandbox: components["schemas"]["ReviewSandboxPreview"];
        };
        PluginMCPToolCallSummary: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            operation_id: string;
            plugin_name: string;
            server_name: string;
            tool_name: string;
            /** @description UTF-8 byte length of the withheld tool arguments. Use the detail route to inspect them. */
            arguments_bytes: number;
            /** @enum {string} */
            status: "pending" | "approved" | "running" | "completed" | "rejected" | "failed" | "cancelled" | "uncertain";
            /** @description Empty until the detail view records inspection. */
            reviewed_at: string;
            created_at: string;
            updated_at: string;
            /** @description Preview for trusted stdio MCP processes. Streamable HTTP ignores the wrap; default mode is off. */
            stdio_sandbox: components["schemas"]["ReviewSandboxPreview"];
        };
        SetSessionPluginMCPServer: {
            plugin_name: string;
            server_name: string;
            trusted: boolean;
        };
        SetSessionPluginSkill: {
            plugin_name: string;
            skill_name: string;
            enabled: boolean;
        };
        WorkspaceFileList: {
            files: string[];
            truncated: boolean;
        };
        WorkspaceFileInput: {
            path: string;
        };
        WorkspaceFileContent: {
            path: string;
            content: string;
        };
        WorkspaceSearchInput: {
            query: string;
        };
        WorkspaceSearchMatch: {
            path: string;
            line: number;
            text: string;
        };
        WorkspaceSearchResult: {
            matches: components["schemas"]["WorkspaceSearchMatch"][];
            truncated: boolean;
        };
        WorkspaceGitWorktreeCatalog: {
            worktrees: components["schemas"]["WorkspaceGitWorktree"][];
        };
        WorkspaceGitWorktree: {
            /** @description Absolute worktree root path. */
            path: string;
            /** @description Raw HEAD contents (ref or detached SHA). */
            head?: string;
            /** @description Branch name when HEAD is refs/heads/*. */
            branch?: string;
            /** @description True when a well-known git lock file is present for this worktree. */
            locked: boolean;
            /** @description True when a linked worktree admin entry remains but the checkout directory is gone. */
            missing: boolean;
            /** @description True for the primary checkout that owns `.git/`. */
            is_main: boolean;
        };
        WorkspaceGitWorktreeAddInput: {
            /**
             * @description When true, run `git worktree prune` and return the refreshed WorkspaceGitWorktreeCatalog instead of adding a worktree. Must not be combined with path/branch/new_branch.
             * @default false
             */
            prune: boolean;
            /** @description Absolute unused directory path for the new worktree. Required unless prune is true. */
            path?: string;
            /** @description Existing branch to check out. Required when new_branch is omitted and prune is false. */
            branch?: string;
            /** @description Create and check out this branch (`git worktree add -b`). */
            new_branch?: string;
        };
        WorkspaceGitWorktreeRemoveInput: {
            /** @description Absolute path of a linked worktree (not the main checkout). */
            path: string;
            /**
             * @description Pass `--force` to git worktree remove.
             * @default false
             */
            force: boolean;
        };
        WorkspaceGitWorktreeRemoval: {
            removed: string;
            force?: boolean;
        };
        WorkspaceGitWorktreeLockInput: {
            /** @description Absolute path of a listed worktree. */
            path: string;
            /** @description True to lock */
            locked: boolean;
            /** @description Optional reason when locking (`git worktree lock --reason`). */
            reason?: string;
        };
        WorkspaceRepositoryMapResponse: {
            /** @description Untrusted extractive repository map text intended for model context. */
            text: string;
            /** @description Measured UTF-8 byte length of text. */
            bytes: number;
            /** @description Conservative ceil(bytes/4) bound */
            estimated_token_bound: number;
            budget_bytes: number;
            file_count: number;
            symbol_count: number;
            files_scanned: number;
            truncated: boolean;
            untrusted: boolean;
            ranked_paths: string[];
        };
        WorkspaceEditInput: {
            path: string;
            /** @description Complete proposed UTF-8 file contents. */
            content: string;
        };
        WorkspaceEditProposal: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            session_id: string;
            path: string;
            diff: string;
            /** @enum {string} */
            status: "pending" | "applying" | "applied" | "rejected" | "conflict" | "interrupted";
            created_at: string;
            updated_at: string;
        };
        WorkspaceEditSummary: {
            /** Format: uuid */
            id: string;
            path: string;
            /** @enum {string} */
            status: "pending" | "applying" | "applied" | "rejected" | "conflict" | "interrupted";
            created_at: string;
            updated_at: string;
        };
        WorkspaceEditAction: {
            /** Format: uuid */
            id: string;
            /** @enum {string} */
            status: "applied" | "rejected";
        };
        ShellCommand: {
            /** Format: uuid */
            id: string;
            command: string;
            cwd: string;
            timeout_seconds: number;
            /** @enum {string} */
            status: "pending" | "running" | "succeeded" | "failed" | "timed_out" | "output_limited" | "rejected" | "uncertain";
            exit_code: number;
            output: string;
            created_at: string;
            updated_at: string;
            /** @description Preview from VEASEL_SHELL_SANDBOX and platform backends (default require; missing backends fail closed). */
            sandbox: components["schemas"]["ReviewSandboxPreview"];
        };
        CreateSession: {
            /** @description Trimmed session label; rejects NUL, CR, and LF control bytes. */
            title: string;
            /** @description Existing workspace directory; the server stores its canonical path and rejects NUL bytes. */
            directory: string;
            /** @description Optional initial provider choice; same validation as a per-turn target. */
            preferred_provider?: string;
            /** @description Optional initial model; requires preferred_provider unless the provider is an installed CLI. */
            preferred_model?: string;
            /**
             * @default ask
             * @enum {string}
             */
            permission_mode: "ask" | "accept-edits" | "plan" | "bypass";
            /** @description Must be true to create a session in bypass mode; the choice is audited. */
            confirm_bypass?: boolean;
            /** @description Optional Person ID bound to this session. */
            person_id?: string;
            /** @enum {string} */
            harness?: "veasel" | "claude-code" | "codex" | "opencode" | "agy" | "copilot-cli" | "cursor-agent" | "muse" | "pi" | "goose" | "aider" | "qwen-code" | "custom";
            /** @description Single executable token when harness is custom. */
            custom_command?: string;
            cli_flags?: string[];
            system_prompt?: string;
            /** @description Optional scoped plugin agent reference (<plugin_name>/<agent_name>) resolved ephemerally into session system_prompt and scoped skills. */
            plugin_agent?: string;
            permissions?: components["schemas"]["PersonPermissions"];
            skills?: string[];
            mcp_servers?: string[];
            budget?: components["schemas"]["PersonBudget"];
        };
        /** @description At least one of title, preferred_provider/preferred_model, permission_mode. */
        UpdateSession: {
            title?: string;
            /** @description Empty string clears the choice (follow the global default). */
            preferred_provider?: string;
            preferred_model?: string;
            /** @enum {string} */
            permission_mode?: "ask" | "accept-edits" | "plan" | "bypass";
            confirm_bypass?: boolean;
            /** @description Required with any preference field; must equal the session prefs_version. */
            expected_prefs_version?: number;
        };
        SessionPreferencesConflict: {
            error: string;
            /** @enum {string} */
            code: "prefs_version_conflict" | "session_busy";
            session: components["schemas"]["Session"];
        };
        Session: {
            /** Format: uuid */
            id: string;
            title: string;
            directory: string;
            /** @description SQLite timestamp formatted as YYYY-MM-DD HH:MM:SS. */
            created_at: string;
            /** @description Provider chosen for this session; empty means the global default applies. */
            preferred_provider: string;
            /** @description Model chosen for this session; empty for the provider default. */
            preferred_model: string;
            /**
             * @description Persisted permission mode (default ask). bypass is never defaulted or inherited by forks.
             * @enum {string}
             */
            permission_mode: "ask" | "accept-edits" | "plan" | "bypass";
            /** @description Optimistic-concurrency token; increments on every preference change. */
            prefs_version: number;
            /** @description Provider of the latest completed turn (what actually ran); empty before the first completed turn. Never the preference. */
            last_provider: string;
            /** @description Model of the latest completed turn; empty before the first completed turn. */
            last_model: string;
            person_id?: string;
            harness?: string;
            custom_command?: string;
            cli_flags?: string[];
            system_prompt?: string;
            permissions?: components["schemas"]["PersonPermissions"];
            skills?: string[];
            mcp_servers?: string[];
            budget?: components["schemas"]["PersonBudget"];
            /**
             * @default workspace
             * @enum {string}
             */
            session_kind: "workspace" | "veasel_assistant";
        };
        ProviderCliStatus: {
            id: string;
            name: string;
            exec: string;
            binary_names: string[];
            version_args: string[];
            protocol: string;
            installed: boolean;
            version: string;
            auth_probe_present: boolean;
            auth_check: string[];
            /** @enum {string} */
            auth_state: "verified" | "signed-out" | "probe-present" | "probe-missing" | "unknown";
            /** @description Safe provider-native login method label; never an account identifier. */
            auth_method: string;
            /** @description Allowlisted provider-reported plan or account mode; never includes an email or account ID. */
            account_mode: string;
            /** @description Stable local status-check error code */
            auth_error: string;
            permission_modes: string[];
            session_resume_verified: boolean;
            supports_streaming_json: boolean;
            supports_session_resume: boolean;
            supports_mcp: boolean;
            supports_approvals: boolean;
            /** @enum {string} */
            status: "verified" | "experimental" | "blocked";
            usage_reporting: string;
            launchable: boolean;
            launch_reason: string;
        };
        GlobalUsageSummary: {
            sessions: number;
            completed_turns: number;
            reported_turns: number;
            input_tokens: number;
            output_tokens: number;
            usage_reported: boolean;
            cache_read_tokens: number;
            cache_creation_tokens: number;
            cache_reported: boolean;
            reasoning_tokens: number;
            reasoning_reported: boolean;
            /** @description Sum of provider-reported subscription allowance usage, when allowance_reported is true. */
            allowance_usd: number;
            allowance_reported: boolean;
            cost: string;
            /** @description Completed-operation usage grouped by provider and model, in lexical order. */
            models: components["schemas"]["GlobalUsageModelSummary"][];
        };
        GlobalUsageModelSummary: {
            provider: string;
            model: string;
            completed_turns: number;
            reported_turns: number;
            input_tokens: number;
            output_tokens: number;
            cache_read_tokens: number;
            cache_creation_tokens: number;
            /** @description True if any completed operation reported cache fields. */
            cache_reported: boolean;
            cache_reported_turns: number;
            reasoning_tokens: number;
            /** @description True if any completed operation reported reasoning tokens. */
            reasoning_reported: boolean;
            reasoning_reported_turns: number;
            cost: string;
        };
        SessionUsageSummary: {
            /** Format: uuid */
            session_id: string;
            completed_turns: number;
            reported_turns: number;
            input_tokens: number;
            output_tokens: number;
            /** @description True when at least one completed turn had provider-reported token counts. */
            usage_reported: boolean;
            /** @description Sum of provider-reported cache read/hit tokens across turns that set cache_reported. Not an estimated savings figure. */
            cache_read_tokens: number;
            /** @description Sum of provider-reported cache write/creation tokens across turns that set cache_reported. */
            cache_creation_tokens: number;
            /** @description True when at least one completed turn included provider cache fields (including explicit zeros). False when providers omitted cache keys. */
            cache_reported: boolean;
            /** @description Sum of provider-reported reasoning tokens across turns that set reasoning_reported. */
            reasoning_tokens: number;
            /** @description True when a provider reported reasoning token counts. */
            reasoning_reported: boolean;
            /** @description Sum of provider-reported subscription allowance usage, when allowance_reported is true. */
            allowance_usd: number;
            /** @description True when a provider reported allowance usage, including explicit zero. */
            allowance_reported: boolean;
            /** @description USD total using provider-reported request costs when available and pinned schedule prices otherwise. If a token-reported turn lacks a matching schedule rate, the literal unavailable. Provider amounts include explicit zero; Veasel never invents rates or token counts. */
            cost: string;
        };
        AgentTokenBudgetSummary: {
            /**
             * Format: uuid
             * @description Canonical parent conversation whose descendants share this aggregate ceiling.
             */
            root_session_id: string;
            per_child_token_limit: number;
            parent_token_limit: number;
            /** @description Currently in-flight reservations only. */
            reserved_tokens: number;
            /** @description Durable conservative admission total */
            accounted_tokens: number;
            /** @description Sum of adapter-reported token usage; may be incomplete when usage_complete is false. */
            actual_tokens: number;
            provider_calls: number;
            usage_reported_calls: number;
            /** @description True when every included provider call has complete adapter-reported token usage. */
            usage_complete: boolean;
            /** @description Present only when every included provider call has authoritative adapter-reported actual cost. */
            reported_cost_usd?: number;
            cost_reported_calls: number;
            /** @description True only when there is at least one call and every included call has adapter-reported actual cost. */
            cost_reported: boolean;
        };
        ChatMessage: {
            /** @enum {string} */
            role: "system" | "user" | "assistant";
            content: string;
        };
        CompletionInput: {
            messages: components["schemas"]["ChatMessage"][];
        };
        CompletionOutput: {
            provider: string;
            model: string;
            content: string;
        };
        SendMessage: {
            content: string;
            /** @description Per-turn provider override. Supply it with `model`, or alone for an installed-CLI provider (claude-code, codex, opencode, muse), which then runs with its configured or CLI default model. Omit both to inherit the session default. `model` without `provider` is rejected. */
            provider?: string;
            /** @description Per-turn model override; requires `provider`. */
            model?: string;
            /**
             * @description Opt into saving an ATIF v1.8 trajectory for this operation. It can contain sensitive prompt and workspace content; failed turns do not currently persist partial trajectories.
             * @default false
             */
            collect_trace: boolean;
        };
        ChatTurn: {
            id: number;
            /** Format: uuid */
            session_id: string;
            /** @enum {string} */
            role: "user" | "assistant";
            content: string;
            created_at: string;
        };
        SessionHistoryEvent: {
            id: number;
            /** @enum {string} */
            type: "message.created" | "session.turn_completed";
            /** Format: uuid */
            session_id: string;
            created_at: string;
            data: {
                /** Format: uuid */
                operation_id?: string;
                /** @enum {string} */
                status?: "completed" | "failed" | "cancelled" | "uncertain";
                /** @enum {string} */
                outcome?: "completed" | "completed_with_denials" | "partial" | "failed" | "cancelled" | "uncertain";
                /** @description Safe public completion summary or error; never command arguments. */
                error?: string;
                provider?: string;
                model?: string;
                usage_reported?: boolean;
                input_tokens?: number;
                output_tokens?: number;
                cache_read_tokens?: number;
            };
        };
        ChatExchange: {
            messages: components["schemas"]["ChatTurn"][];
            provider: string;
            model: string;
            /** @description Present only when the provider reported token usage for this turn. */
            input_tokens?: number;
            /** @description Present only when the provider reported token usage for this turn. */
            output_tokens?: number;
            /** @description True only when input_tokens and output_tokens came from the provider adapter. Cost remains unavailable. */
            usage_reported?: boolean;
            /** @description Provider-reported cache read/hit tokens when cache_reported is true. */
            cache_read_tokens?: number;
            /** @description Provider-reported cache write/creation tokens when cache_reported is true. */
            cache_creation_tokens?: number;
            /** @description True only when the provider payload included cache-related usage fields. Never invents hits or savings. */
            cache_reported?: boolean;
        };
        SessionTurnAccepted: {
            /** Format: uuid */
            operation_id: string;
            /**
             * @description Prefer respond-async returns queued until a worker claims the durable job.
             * @enum {string}
             */
            status: "queued" | "running";
        };
        SessionOperation: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            session_id: string;
            /**
             * @description queued means the turn request is durable and waiting for a worker. running/cancelling means a worker claimed it. After restart, queued jobs resume; running/cancelling become uncertain and are never replayed.
             * @enum {string}
             */
            status: "queued" | "running" | "cancelling" | "completed" | "failed" | "cancelled" | "uncertain";
            provider: string;
            model: string;
            error: string;
            /**
             * @description Durable, fact-derived outcome of the turn; empty for turns recorded before migration 32 (their truth is status alone). status stays the lifecycle. completed_with_denials: the turn finished but at least one approval was denied or expired. partial: the turn stopped early after edits or approved commands were already applied. uncertain: effects cannot be established. A turn that applied work is never reduced to failed, and applied work is never reported as verified.
             * @enum {string}
             */
            outcome?: "completed" | "completed_with_denials" | "partial" | "failed" | "cancelled" | "uncertain";
            /** @description Public text for the outcome (what was applied, which approvals were denied or expired, and that applied changes are not verified). Never contains command arguments. */
            outcome_summary?: string;
            outcome_facts?: components["schemas"]["TurnOutcomeFacts"];
            /** @description Provider admission resolved for this turn (empty when the global default applied); provider above is what executed. */
            resolved_provider?: string;
            resolved_model?: string;
            /** @description Permission mode admission resolved and stamped for this turn. */
            permission_mode?: string;
            /**
             * @description Which layer chose the target: explicit per-turn override, session preference, or global default.
             * @enum {string}
             */
            target_source?: "turn" | "session" | "default" | "";
            /** @description Present only when the provider reported token usage for this turn. */
            input_tokens?: number;
            /** @description Present only when the provider reported token usage for this turn. */
            output_tokens?: number;
            /** @description True only when input_tokens and output_tokens came from the provider adapter. Veasel does not estimate tokens or cost. */
            usage_reported?: boolean;
            /** @description Provider-reported cache read/hit tokens when cache_reported is true. */
            cache_read_tokens?: number;
            /** @description Provider-reported cache write/creation tokens when cache_reported is true. */
            cache_creation_tokens?: number;
            /** @description True only when the provider payload included cache-related usage fields. */
            cache_reported?: boolean;
            /** @description Provider-reported reasoning token count when reasoning_reported is true. */
            reasoning_tokens?: number;
            /** @description True only when the provider supplied a reasoning token counter. */
            reasoning_reported?: boolean;
            created_at: string;
            updated_at: string;
        };
        /** @description The recorded evidence behind an outcome. */
        TurnOutcomeFacts: {
            approvals_approved?: number;
            approvals_denied?: number;
            approvals_expired?: number;
            /** @description Edit-type tool calls the CLI reported as applied, e.g. "Edit math.js". */
            edits_applied?: string[];
            /** @description Approval-gated commands the CLI reported as run, by executable only. */
            commands_ran?: string[];
            expired_tools?: string[];
            denied_tools?: string[];
            /** @description True only when the provider protocol exposes tool results (Claude stream-json). When false, applied changes are unknown rather than zero. */
            effects_observed?: boolean;
            /**
             * @description Veasel does not run or read tests for CLI turns, so applied changes are never reported as verified.
             * @enum {string}
             */
            verification?: "not_reported";
        };
        SubagentTargetInput: {
            provider: string;
            model: string;
        };
        SubagentCreateInput: {
            /** Format: uuid */
            parent_operation_id?: string;
            request_id: string;
            agent_id: string;
            task: string;
            target?: components["schemas"]["SubagentTargetInput"];
            /**
             * @default async
             * @enum {string}
             */
            mode: "async";
            /**
             * @default isolated-worktree
             * @enum {string}
             */
            workspace: "isolated-worktree";
        };
        SubagentRun: {
            /** Format: uuid */
            id: string;
            request_id: string;
            /** Format: uuid */
            parent_session_id: string;
            parent_operation_id?: string;
            child_session_id?: string;
            child_operation_id?: string;
            agent_id: string;
            requested_title?: string;
            task: string;
            target_provider?: string;
            target_model?: string;
            provider?: string;
            model?: string;
            depth: number;
            status: string;
            /** @description Bounded to 65536 bytes. */
            result?: string;
            /** @description Bounded to 4096 bytes. */
            error?: string;
            cancel_requested: boolean;
            outcome_claimed: boolean;
            workspace_ready: boolean;
            workspace_started: boolean;
            workspace_base_commit?: string;
            input_tokens: number;
            output_tokens: number;
            /** @description True only when usage came from the provider adapter; never estimated. */
            usage_reported: boolean;
            cache_read_tokens: number;
            cache_creation_tokens: number;
            cache_reported: boolean;
            reasoning_tokens: number;
            reasoning_reported: boolean;
            /** @description Present only when the provider reported actual cost. */
            reported_cost_usd?: number;
            cost_reported: boolean;
        };
        SubagentIntegrationConflict: {
            path: string;
            reason: string;
        };
        SubagentIntegrationResponse: {
            /** Format: uuid */
            run_id: string;
            status: string;
            proposals: components["schemas"]["WorkspaceEditProposal"][];
            conflicts: components["schemas"]["SubagentIntegrationConflict"][];
        };
        ContextHandoffMessage: {
            message_id: number;
            role: string;
            content: string;
            truncated: boolean;
        };
        ContextHandoffArtifact: {
            /** Format: uuid */
            artifact_id: string;
            /** Format: uuid */
            session_id: string;
            source_operation_id: string;
            next_operation_id: string;
            source_provider: string;
            source_model: string;
            target_provider: string;
            target_model: string;
            context_mode: string;
            base_message_id?: number;
            first_message_id?: number;
            through_message_id?: number;
            transcript: components["schemas"]["ContextHandoffMessage"][];
            transcript_bytes: number;
            omitted_message_count: number;
            transcript_complete: boolean;
            fallback_reason?: string;
            workspace_snapshot_ref?: string;
            workspace_snapshot_scope?: string;
            permission_policy_source?: string;
            permission_policy_mode?: string;
            permission_interactive?: boolean;
            permissions_inherited?: boolean;
            /** @description Always false; hidden reasoning is never transferred. */
            hidden_reasoning_transferred: boolean;
            created_at: string;
        };
        CliToolApproval: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            session_id: string;
            /** @description CLI control-request id */
            request_id: string;
            tool_name: string;
            /** @description Exact tool input JSON proposed by the CLI; approved verbatim */
            input_json: string;
            /** @enum {string} */
            status: "pending" | "approved" | "denied" | "expired";
            created_at: string;
            updated_at: string;
        };
        GlobalSessionOperation: {
            operation: components["schemas"]["SessionOperation"];
            session_title: string;
        };
        GlobalSessionOperationsPage: {
            operations: components["schemas"]["GlobalSessionOperation"][];
            /**
             * Format: uuid
             * @description Present when another page is available.
             */
            next_before?: string;
        };
        SessionOperationResult: {
            /** Format: uuid */
            session_id: string;
            /** Format: uuid */
            operation_id: string;
            /** @constant */
            status: "completed";
            provider: string;
            model: string;
            content: string;
            /** @description Optional ATIF v1.8 JSON string, present only when collect_trace was requested and trajectory persistence succeeded. */
            trajectory?: string;
            /** @description Present only when the provider reported token usage for this turn. */
            input_tokens?: number;
            /** @description Present only when the provider reported token usage for this turn. */
            output_tokens?: number;
            /** @description True only when input_tokens and output_tokens came from the provider adapter. Cost remains unavailable. */
            usage_reported?: boolean;
            /** @description Provider-reported cache read/hit tokens when cache_reported is true. */
            cache_read_tokens?: number;
            /** @description Provider-reported cache write/creation tokens when cache_reported is true. */
            cache_creation_tokens?: number;
            /** @description True only when the provider payload included cache-related usage fields. */
            cache_reported?: boolean;
        };
        TeamworkTargetInput: {
            provider?: string;
            model?: string;
        };
        TeamworkCreateInput: {
            request_id?: string;
            prompt: string;
            /** @default false */
            skip_interview: boolean;
            /**
             * @default ask
             * @enum {string}
             */
            execution_policy: "ask" | "auto-edit" | "sandbox-auto";
            target?: components["schemas"]["TeamworkTargetInput"];
        };
        TeamworkInterviewOption: {
            label: string;
            description?: string;
        };
        TeamworkInterviewQuestion: {
            id: string;
            header: string;
            question: string;
            options?: components["schemas"]["TeamworkInterviewOption"][];
            allow_other?: boolean;
        };
        TeamworkInterviewAnswer: {
            question_id: string;
            answer: string;
        };
        TeamworkInterviewInput: {
            /** @enum {string} */
            action: "answer" | "launch" | "skip";
            answers?: components["schemas"]["TeamworkInterviewAnswer"][];
            additional_notes?: string;
        };
        TeamworkInterviewState: {
            generating: boolean;
            round: number;
            max_rounds: number;
            ready_to_launch: boolean;
            questions: components["schemas"]["TeamworkInterviewQuestion"][];
            answers: components["schemas"]["TeamworkInterviewAnswer"][];
            error?: string;
        };
        TeamworkMember: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            team_id: string;
            name: string;
            /** @enum {string} */
            role: "coordinator" | "explorer" | "implementer" | "reviewer";
            agent_id: string;
            subagent_run_id?: string;
            task_id?: string;
            /** @enum {string} */
            status: "queued" | "working" | "waiting" | "completed" | "failed" | "cancelled" | "uncertain";
            activity?: string;
            owned_paths: string[];
            provider?: string;
            model?: string;
            result_summary?: string;
            error?: string;
            created_at: string;
            updated_at: string;
        };
        TeamworkTask: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            team_id: string;
            seq: number;
            title: string;
            description: string;
            /** @enum {string} */
            role: "explorer" | "implementer" | "reviewer";
            assigned_member?: string;
            subagent_run_id?: string;
            owned_paths: string[];
            depends_on: string[];
            /** @enum {string} */
            status: "queued" | "running" | "verifying" | "completed" | "failed" | "cancelled" | "skipped";
            note?: string;
            created_at: string;
            updated_at: string;
        };
        TeamworkBoardPost: {
            id: number;
            /** Format: uuid */
            team_id: string;
            seq: number;
            author: string;
            /** @enum {string} */
            kind: "brief" | "status" | "checkpoint" | "done" | "review" | "stall" | "system" | "interview" | "answer";
            body: string;
            refs?: string[];
            created_at: string;
        };
        TeamworkRun: {
            /** Format: uuid */
            id: string;
            request_id: string;
            /** Format: uuid */
            session_id: string;
            goal: string;
            refined_brief: string;
            /** @enum {string} */
            status: "interviewing" | "planning" | "running" | "verifying" | "completed" | "failed" | "cancelled";
            phase_label: string;
            phase_index: number;
            phase_total: number;
            skip_interview: boolean;
            /** @enum {string} */
            execution_policy: "ask" | "auto-edit" | "sandbox-auto";
            target_provider?: string;
            target_model?: string;
            summary?: string;
            error?: string;
            cancel_requested: boolean;
            created_at: string;
            updated_at: string;
        };
        TeamworkRunSnapshot: {
            run: components["schemas"]["TeamworkRun"];
            interview: components["schemas"]["TeamworkInterviewState"];
            members: components["schemas"]["TeamworkMember"][];
            tasks: components["schemas"]["TeamworkTask"][];
            board: components["schemas"]["TeamworkBoardPost"][];
        };
        TeamworkListResponse: {
            /** Format: uuid */
            session_id: string;
            active?: components["schemas"]["TeamworkRunSnapshot"] | null;
            runs: components["schemas"]["TeamworkRun"][];
        };
        TeamworkIntegrateMemberResult: {
            member_name: string;
            /** Format: uuid */
            run_id: string;
            status: string;
            proposals: components["schemas"]["WorkspaceEditProposal"][];
            conflicts: components["schemas"]["SubagentIntegrationConflict"][];
        };
        TeamworkIntegrateResponse: {
            /** Format: uuid */
            team_id: string;
            results: components["schemas"]["TeamworkIntegrateMemberResult"][];
            total_proposals: number;
            total_conflicts: number;
        };
        AgentCardCapabilities: {
            streaming: boolean;
            pushNotifications: boolean;
            stateTransitionHistory: boolean;
            acpV2: boolean;
            mcpProtocolVersions: string[];
            atifEval: string;
        };
        AgentCardSkill: {
            id: string;
            name: string;
            description: string;
            tags: string[];
        };
        AgentCardSecurityScheme: {
            type: string;
            scheme: string;
        };
        AgentCard: {
            name: string;
            description: string;
            version: string;
            protocolVersion: string;
            url: string;
            capabilities: components["schemas"]["AgentCardCapabilities"];
            defaultInputModes: string[];
            defaultOutputModes: string[];
            securitySchemes: {
                [key: string]: components["schemas"]["AgentCardSecurityScheme"];
            };
            skills: components["schemas"]["AgentCardSkill"][];
        };
        SessionHandoffCreateInput: {
            title?: string;
            goal?: string;
            note?: string;
        };
        SessionHandoffCreateResponse: {
            /** Format: uuid */
            source_session_id: string;
            target_session: components["schemas"]["Session"];
            summary: string;
            goal: string;
            touched_files: string[];
            verified_receipts: string[];
            remaining_tasks: string[];
            git_branch: string;
            git_head: string;
            seeded_message_id: number;
        };
        Error: {
            error: string;
        };
        StudioProfile: {
            id: string;
            name: string;
            description: string;
            builtin: boolean;
            enabled: boolean;
            readiness?: string;
            plugin_refs?: string[];
            mcp_refs?: string[];
            team_template?: string;
            required_bins?: string[];
            optional_bins?: string[];
            surfaces?: string[];
            default_policy?: string;
            creative_root?: string;
            updated_at?: string;
        };
        StudioDoctorReport: {
            ok: boolean;
            studio_id: string;
            overall_state: string;
            checks: Record<string, never>[];
            hornero: Record<string, never>;
            checked_at: string;
        };
        StudioSetupResult: {
            ok: boolean;
            studio_id: string;
            applied: boolean;
            trust_gate: string;
            steps: Record<string, never>[];
        };
        PersonAvatar: {
            character?: string;
            accent?: string;
            sprite?: string;
            outfit?: string;
            hat?: string;
            accessory?: string;
        };
        PersonPermissions: {
            allow_tools?: string[];
            deny_tools?: string[];
            allow_auto_edit?: boolean;
            allow_autonomous?: boolean;
        };
        PersonBudget: {
            max_tokens?: number;
            max_cost_usd?: number;
            max_seconds?: number;
        };
        PersonImportSource: {
            spec: string;
            id?: string;
            review_required: boolean;
            auto_spawn: boolean;
            auto_install: boolean;
            live_sync: boolean;
            original_character?: string;
            original_accent?: string;
        };
        Person: {
            spec: string;
            id: string;
            name: string;
            role: string;
            goal: string;
            notes?: string;
            archived: boolean;
            definition_id?: string;
            avatar?: components["schemas"]["PersonAvatar"];
            /** @enum {string} */
            harness?: "veasel" | "claude-code" | "codex" | "opencode" | "agy" | "copilot-cli" | "cursor-agent" | "muse" | "pi" | "goose" | "aider" | "qwen-code" | "custom";
            custom_command?: string;
            cli_flags?: string[];
            system_prompt?: string;
            preferred_provider?: string;
            preferred_model?: string;
            /** @enum {string} */
            permission_mode?: "ask" | "accept-edits" | "plan" | "bypass";
            permissions?: components["schemas"]["PersonPermissions"];
            capabilities?: string[];
            skills?: string[];
            mcp_servers?: string[];
            studio_bindings?: string[];
            project_bindings?: string[];
            /** @enum {string} */
            isolation?: "inherited" | "worktree" | "session";
            budget?: components["schemas"]["PersonBudget"];
            import_source?: components["schemas"]["PersonImportSource"];
        };
        PersonBindings: {
            spec?: string;
            roles?: Record<string, never>;
            studios?: Record<string, never>;
        };
        PersonSession: {
            id: string;
            workspace: string;
            person_id: string;
            person: string;
            role: string;
            project_id: string;
            cwd: string;
            provider: string;
            model: string;
            session_id?: string;
            pty_id?: string;
            /** @enum {string} */
            status: "launching" | "running" | "completed" | "failed" | "stopped" | "timed_out" | "interrupted";
            started_at: string;
            ended_at: string;
            exit_code: number;
        };
        PersonStartRequest: {
            workspace?: string;
            directory?: string;
            project_id?: string;
            provider?: string;
            model?: string;
            harness?: string;
            custom_command?: string;
            cli_flags?: string[];
            system_prompt?: string;
            /** @enum {string} */
            permission_mode?: "ask" | "accept-edits" | "plan" | "bypass";
            permissions?: components["schemas"]["PersonPermissions"];
            skills?: string[];
            mcp_servers?: string[];
            budget?: components["schemas"]["PersonBudget"];
            /**
             * @default workspace
             * @enum {string}
             */
            session_kind: "workspace" | "veasel_assistant";
            confirm_bypass?: boolean;
            pty_id?: string;
        };
        PersonStartResponse: {
            ok: boolean;
            session: components["schemas"]["PersonSession"];
            veasel_session: components["schemas"]["Session"];
        };
        PersistentIntent: {
            id: string;
            workspace: string;
            studio_id?: string;
            title: string;
            priority: number;
            status: string;
            review_required?: boolean;
            auto_reply_enabled?: boolean;
        };
        CreativeProject: {
            schema_version: number;
            id: string;
            title: string;
            root_dir: string;
            status: string;
        };
        CreativeRenderJob: {
            id: string;
            project_id: string;
            durable_job_id?: string;
            status: string;
            output_path?: string;
        };
        CreativeAssetRecord: {
            id: string;
            sha256: string;
            path: string;
            kind: string;
            rights: string;
        };
        SocialAdapterCapability: {
            platform: string;
            tier: number;
            mode: string;
        };
        SocialAccount: {
            id: string;
            platform: string;
            handle?: string;
            verified: boolean;
            verification_label?: string;
            auto_reply_enabled: boolean;
            paused: boolean;
        };
        SocialCostEstimate: {
            platform: string;
            auth_mode: string;
            estimated_cost_usd: number;
            contains_url?: boolean;
            warnings: string[];
        };
        SocialBrandProfile: {
            id: string;
            voice: string;
            allow_em_dash?: boolean;
        };
        SocialBrandLintResult: {
            ok: boolean;
            violations: string[];
        };
        SocialCampaign: {
            id: string;
            platform: string;
            status: string;
            text: string;
            idempotency_key: string;
        };
        SocialMetricEntry: {
            id: string;
            campaign_id: string;
            platform: string;
            /** @enum {string} */
            source: "direct_api" | "estimate";
            impressions: number;
        };
        SocialExperiment: {
            id: string;
            hypothesis: string;
            variant_a: string;
            variant_b: string;
            status: string;
        };
        ContinuousLoopSpec: {
            id: string;
            workspace: string;
            kind: string;
            cadence_seconds: number;
            status: string;
        };
        LoopLeaseState: {
            fencing_token: number;
            host_id: string;
            pid: number;
        };
        UniversalProject: {
            id: string;
            name: string;
            target: string;
            status: string;
            kind: string;
            parent_project_id?: string;
            workspace?: string;
            repositories?: Record<string, never>[];
            directories?: string[];
            websites?: string[];
            brand_id?: string;
            social_accounts?: string[];
            knowledge_paths?: string[];
            goal_ids?: string[];
            intent_ids?: string[];
            person_ids?: string[];
            public_visibility: string;
            social_enabled: boolean;
            permission_scope?: string[];
            updated_at?: string;
        };
        ProjectListResponse: {
            ok: boolean;
            workspace?: string;
            projects: components["schemas"]["UniversalProject"][];
        };
        ProjectGitStatusResponse: {
            ok: boolean;
            project: string;
            branch: string;
            staged: Record<string, never>[];
            unstaged: Record<string, never>[];
            untracked: Record<string, never>[];
            detail: string;
        };
        WorkspaceGitDiff: {
            path: string;
            staged: boolean;
            scope?: string;
            merge_base?: string;
            diff: string;
            truncated: boolean;
        };
        ProjectGitDiffResponse: {
            ok: boolean;
            project: string;
            path: string;
            staged: boolean;
            scope?: string;
            merge_base?: string;
            diff: string;
            truncated: boolean;
            detail: string;
        };
        ArtifactRecord: {
            id?: string;
            project_id: string;
            kind: string;
            title: string;
            rel_path?: string;
            abs_path?: string;
            mime?: string;
            sha256?: string;
            size_bytes?: number;
        };
        AttentionItem: {
            id: string;
            kind: string;
            scope_id: string;
            item_id: string;
            project_id?: string;
            title: string;
            summary?: string;
            status: string;
            priority: number;
            revision_hash?: string;
            invalidated_reason?: string;
            source_route: string;
            created_at?: string;
        };
        FeedbackItemRecord: {
            id: string;
            project_id: string;
            source: string;
            author?: string;
            raw_summary: string;
            sanitized_payload: string;
            classification: string;
            duplicate_count?: number;
            status: string;
            linked_goal_id?: string;
            follow_up_draft_id?: string;
        };
        ExecutionPolicySettingsView: {
            allow_auto_edit: boolean;
            allow_autonomous: boolean;
            default_policy: string;
            effective_allow_auto_edit: boolean;
            effective_allow_autonomous: boolean;
            env_allow_auto_edit: boolean;
            env_allow_autonomous: boolean;
        };
        VeaselAssistantState: {
            version: string;
            data_dir: string;
            manifest_path: string;
            manifest_exists: boolean;
            manifest_in_sync: boolean;
            project_count: number;
            repo_count: number;
            session_count: number;
            group_count: number;
            preset_count: number;
            automation_count: number;
            attention_count: number;
            active_provider: string;
            active_model: string;
            model_ready: boolean;
            execution_policy: components["schemas"]["ExecutionPolicySettingsView"];
            studios: components["schemas"]["StudioProfile"][];
        };
        AssistantSessionResponse: {
            ok: boolean;
            session: components["schemas"]["Session"];
            messages: components["schemas"]["ChatTurn"][];
            state: components["schemas"]["VeaselAssistantState"];
        };
        AssistantResetResponse: {
            ok: boolean;
            session: components["schemas"]["Session"];
        };
        AssistantStateResponse: {
            ok: boolean;
            state: components["schemas"]["VeaselAssistantState"];
        };
        AssistantManifestSyncResponse: {
            ok: boolean;
            path: string;
            project_groups: number;
            projects: number;
            presets: number;
            automations: number;
        };
        AssistantToolExecuteInput: {
            name: string;
            arguments?: Record<string, never> | string;
            /** Format: uuid */
            session_id?: string;
        };
        AssistantToolExecuteResponse: {
            ok: boolean;
            name: string;
            result: string;
        };
        Organization: {
            id: string;
            slug: string;
            name: string;
            /** @enum {string} */
            sso_mode: "token" | "proxy_header" | "oidc";
            oidc_issuer?: string;
            oidc_client_id?: string;
            allow_member_fleet_create?: boolean;
            created_by?: string;
            created_at?: string;
            updated_at?: string;
        };
        OrgMember: {
            org_id: string;
            user_id: string;
            email?: string;
            display_name?: string;
            /** @enum {string} */
            role: "owner" | "admin" | "member" | "viewer" | "guest";
            /** @enum {string} */
            status: "active" | "disabled";
            token_prefix?: string;
        };
        SharedFleetMember: {
            preset_id?: string;
            name: string;
            role: string;
            specialty?: string;
            system_prompt?: string;
            harness?: string;
            provider?: string;
            model?: string;
            skills?: string[];
            mcp_servers?: string[];
            /** @enum {string} */
            execution_policy?: "ask" | "auto-edit" | "sandbox-auto";
            max_tokens?: number;
        };
        SharedFleet: {
            id: string;
            org_id: string;
            slug: string;
            name: string;
            description?: string;
            leader_preset_id?: string;
            /** @enum {string} */
            handoff_mode: "leader" | "direct";
            max_handoff_rounds?: number;
            /** @enum {string} */
            execution_policy: "ask" | "auto-edit" | "sandbox-auto";
            /** @enum {string} */
            visibility: "private" | "team" | "org";
            shared_team_ids?: string[];
            members: components["schemas"]["SharedFleetMember"][];
        };
        PortableFleetBundle: {
            schema_version: number;
            kind: string;
            slug: string;
            name: string;
            description?: string;
            leader_preset_id?: string;
            /** @enum {string} */
            handoff_mode: "leader" | "direct";
            max_handoff_rounds?: number;
            /** @enum {string} */
            execution_policy: "ask" | "auto-edit" | "sandbox-auto";
            workflow_template?: string;
            members: components["schemas"]["SharedFleetMember"][];
        };
        ProjectShare: {
            project_id: string;
            org_id?: string;
            /** @enum {string} */
            visibility: "private" | "team" | "org" | "public";
            shared_team_ids?: string[];
            shared_user_ids?: string[];
            default_fleet_id?: string;
            owner_user_id?: string;
            /** @enum {string} */
            share_role?: "owner" | "admin" | "member" | "viewer";
        };
        RunnerNode: {
            id: string;
            org_id: string;
            name: string;
            hostname?: string;
            os?: string;
            arch?: string;
            labels?: string[];
            capabilities?: string[];
            providers?: string[];
            /** @enum {string} */
            status: "online" | "busy" | "draining" | "offline";
            active_runs?: number;
            max_concurrent_runs?: number;
            last_heartbeat_at?: number;
        };
        NodeDispatchLease: {
            id: string;
            node_id?: string;
            org_id: string;
            project_id?: string;
            fleet_id?: string;
            session_id?: string;
            task_type?: string;
            payload_json: string;
            /** @enum {string} */
            status: "queued" | "leased" | "running" | "completed" | "failed" | "cancelled";
            lease_expires_at?: number;
            result_json?: string;
            error?: string;
        };
        MagicCodeRequestInput: {
            /** Format: email */
            email: string;
        };
        MagicCodeVerifyInput: {
            /** Format: email */
            email: string;
            code: string;
            issue_cli_token?: boolean;
        };
        PkceStartInput: {
            code_challenge: string;
        };
        PkceApproveInput: {
            user_code: string;
        };
        PkceExchangeInput: {
            challenge_id: string;
            code_verifier: string;
        };
        AutopilotTriggerSpec: {
            /** @enum {string} */
            kind: "cron" | "webhook" | "ci_failure" | "pr_comment" | "git" | "manual";
            cron_expr?: string;
            timezone?: string;
            event?: string;
        };
        AutopilotWebhookCondition: {
            path: string;
            /** @enum {string} */
            op: "equals" | "not_equals" | "contains" | "in" | "exists";
            value?: string;
            values?: string[];
        };
        AutopilotWebhookFilter: {
            event?: string;
            action?: string;
            conditions?: components["schemas"]["AutopilotWebhookCondition"][];
        };
        AutopilotCreateInput: {
            project_id?: string;
            name: string;
            /** @enum {string} */
            trigger_kind: "cron" | "webhook" | "ci_failure" | "pr_comment" | "git" | "manual";
            cron_expr?: string;
            timezone?: string;
            triggers?: components["schemas"]["AutopilotTriggerSpec"][];
            webhook_filters?: components["schemas"]["AutopilotWebhookFilter"];
            webhook_secret?: string;
            /** @enum {string} */
            mode?: "create_issue" | "run_only";
            prompt: string;
            preset_id?: string;
            max_runs_per_hour?: number;
            enabled?: boolean;
        };
        AutopilotDefinition: {
            id: string;
            project_id: string;
            name: string;
            trigger_kind: string;
            cron_expr?: string;
            timezone: string;
            triggers?: components["schemas"]["AutopilotTriggerSpec"][];
            webhook_filters?: components["schemas"]["AutopilotWebhookFilter"];
            has_webhook_secret?: boolean;
            mode: string;
            prompt: string;
            preset_id?: string;
            max_runs_per_hour: number;
            enabled: boolean;
            consecutive_failures?: number;
            auto_paused_reason?: string;
            last_triggered_at?: string;
            created_at?: string;
            updated_at?: string;
        };
        BudgetPolicyInput: {
            id?: string;
            /** @enum {string} */
            scope_kind: "global" | "project" | "preset" | "session";
            scope_id?: string;
            max_tokens?: number;
            max_usd_cents?: number;
            max_consecutive_errors?: number;
            max_identical_tool_calls?: number;
            max_output_tokens_per_min?: number;
            no_progress_minutes?: number;
            steer_first?: boolean;
            /** @enum {string} */
            action_on_trip?: "escalate_ask" | "pause" | "abort";
            enabled?: boolean;
        };
        SessionCompactInput: {
            keep_recent?: number;
        };
        SessionCompactionResponse: {
            compacted: boolean;
            bytes_before: number;
            bytes_after: number;
            summarized_messages: number;
            kept_messages: number;
            summary: string;
        };
        ShadowCheckpointInfo: {
            id: string;
            label: string;
            created_at: string;
            workspace: string;
        };
        ShadowCheckpointListResponse: {
            workspace: string;
            checkpoints: components["schemas"]["ShadowCheckpointInfo"][];
        };
        ShadowCheckpointCreateInput: {
            label?: string;
        };
        ShadowCheckpointRestoreResult: {
            restored_id: string;
            safety_checkpoint: string;
            workspace: string;
        };
        ShadowCheckpointPruneInput: {
            /** @default 20 */
            keep: number;
        };
        ShadowCheckpointPruneResult: {
            workspace: string;
            kept: number;
            pruned: number;
        };
        WorkspaceGitReviewInput: {
            /**
             * @default uncommitted
             * @enum {string}
             */
            scope: "uncommitted" | "unstaged" | "staged" | "branch" | "base" | "commit";
            base_ref?: string;
            commit?: string;
            directory?: string;
        };
        ReviewFinding: {
            severity: string;
            confidence: string;
            path: string;
            line: number;
            title: string;
            detail: string;
        };
        ReviewReport: {
            mode: string;
            target?: string;
            workspace: string;
            files_changed: string[];
            additions: number;
            deletions: number;
            truncated: boolean;
            findings: components["schemas"]["ReviewFinding"][];
            summary: string;
        };
        TriageSandboxReport: {
            platform: string;
            default_provider: string;
            selected_provider: string;
            os_native_available: boolean;
            os_native_provider: string;
            os_native_executable?: string;
            shell_sandbox_mode: string;
            mcp_sandbox_mode: string;
            shell_network_policy: string;
            fail_closed: boolean;
            container_providers: string[];
            status: string;
            detail: string;
        };
        TriageHarnessItem: {
            id: string;
            name: string;
            exec: string;
            protocol: string;
            status: string;
            installed: boolean;
            version?: string;
            auth_state: string;
            launchable: boolean;
            launch_reason?: string;
        };
        TriageHarnessesReport: {
            total_registered: number;
            verified_count: number;
            experimental_count: number;
            blocked_count: number;
            installed_count: number;
            ready_count: number;
            probes_skipped: boolean;
            api_keys_configured: {
                [key: string]: boolean;
            };
            harnesses: components["schemas"]["TriageHarnessItem"][];
        };
        TriageSqliteReport: {
            db_path: string;
            exists: boolean;
            db_bytes: number;
            wal_bytes: number;
            shm_bytes: number;
            journal_mode: string;
            integrity_ok: boolean;
            schema_version: number;
            expected_schema: number;
            sessions_count: number;
            status: string;
            detail: string;
        };
        TriageSelfHostedReport: {
            self_hosted_enabled: boolean;
            data_dir: string;
            data_dir_exists: boolean;
            api_token_configured: boolean;
            api_token_file_private: boolean;
            master_key_configured: boolean;
            public_url?: string;
            allow_hosts_configured: boolean;
            allow_origins_configured: boolean;
            magic_code_enabled: boolean;
            smtp_configured: boolean;
            oidc_configured: boolean;
            trusted_proxies_configured: boolean;
            web_dir_ready: boolean;
            issues: string[];
        };
        TriageAudienceStatus: {
            id: string;
            label: string;
            ready: boolean;
            status: string;
            summary: string;
            next_steps: string[];
        };
        TriageReport: {
            ok: boolean;
            version: string;
            os: string;
            checked_at: string;
            sandbox: components["schemas"]["TriageSandboxReport"];
            harnesses: components["schemas"]["TriageHarnessesReport"];
            sqlite: components["schemas"]["TriageSqliteReport"];
            self_hosted: components["schemas"]["TriageSelfHostedReport"];
            audiences: components["schemas"]["TriageAudienceStatus"][];
            redaction_guard: string;
        };
        EvalToolCallInfo: {
            name: string;
            signature: string;
            errored: boolean;
            has_exit: boolean;
            exit_code: number;
            command_text: string;
        };
        EvalTraceSummary: {
            schema_version: string;
            session_id: string;
            agent_name: string;
            agent_version: string;
            model_name: string;
            outcome: string;
            step_count: number;
            tool_call_count: number;
            tool_sequence: string[];
            tool_errors: number;
            max_consecutive_repeat_calls: number;
            tokens_reported: boolean;
            prompt_tokens: number;
            completion_tokens: number;
            assistant_messages: string[];
            tool_calls: components["schemas"]["EvalToolCallInfo"][];
        };
        EvalInspectInput: {
            session_id?: string;
            project_id?: string;
            workspace?: string;
            trace_path?: string;
            trace_json?: string;
        };
        EvalGradeInput: {
            session_id?: string;
            project_id?: string;
            workspace?: string;
            trace_path?: string;
            trace_json?: string;
            suite_path?: string;
            suite_json?: string;
            case_id?: string;
            require_completed?: boolean;
            required_tools?: string[];
            forbidden_tools?: string[];
            ordered_tools?: string[];
            max_steps?: number;
            max_tool_errors?: number;
            max_repeat_tool_calls?: number;
            max_prompt_tokens?: number;
            max_completion_tokens?: number;
            require_verified_claims?: boolean;
        };
        EvalGradeReport: {
            trace_path: string;
            suite_id: string;
            case_id: string;
            passed: boolean;
            failures: string[];
            summary: components["schemas"]["EvalTraceSummary"];
        };
        EvalTrialOutcomeInput: {
            case_id: string;
            passed: boolean;
        };
        EvalScoreInput: {
            session_id?: string;
            project_id?: string;
            workspace?: string;
            paths?: string[];
            outcomes?: components["schemas"]["EvalTrialOutcomeInput"][];
            traces?: string[];
            suite_path?: string;
            suite_json?: string;
            case_id?: string;
            k?: number;
            min_pass_at_k?: number;
            min_pass_pow_k?: number;
            promote_threshold?: number;
        };
        EvalCaseScore: {
            case_id: string;
            trials: number;
            passes: number;
            raw_pass_rate: number;
            k: number;
            pass_at_k: number;
            pass_pow_k: number;
            ready_for_regression_promotion: boolean;
        };
        EvalScoreReport: {
            suite_id: string;
            suite_type: string;
            k: number;
            cases_total: number;
            mean_pass_at_k: number;
            mean_pass_pow_k: number;
            promotion_candidates: string[];
            gate_passed: boolean;
            gate_failures: string[];
            cases: components["schemas"]["EvalCaseScore"][];
        };
        EvalExportInput: {
            session_id?: string;
            project_id?: string;
            workspace?: string;
            trace_path?: string;
            trace_json?: string;
        };
        EvalOtlpExportResponse: {
            trace_path: string;
            trace_id: string;
            span_count: number;
            format: string;
            exported_to: string;
            otlp: {
                [key: string]: unknown;
            };
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    listAdmittedGoals: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The 100 most recent goal admission summaries. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    admitGoal: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GoalAdmission"];
            };
        };
        responses: {
            /** @description The same manifest was already admitted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Manifest recorded. The response contains the admitted manifest. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Invalid manifest. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description The goal ID already belongs to a different manifest. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAdmittedGoal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Stored goal manifest. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalAdmission"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description No goal has the requested ID. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAdmittedGoalTasks: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Read-only task graph and durable execution state projection. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalTasksProjection"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description No goal has the requested ID. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description The stored goal could not be read or projected. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    acceptVerifiedGoalTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                task_id: string;
            };
            cookie?: never;
        };
        /** @description Exact candidate-bound explicit acceptance decision; maximum 4 KiB. */
        requestBody: {
            content: {
                "application/json": components["schemas"]["GoalTaskAcceptanceRequest"];
            };
        };
        responses: {
            /** @description Acceptance recorded, or an identical request replayed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalTaskAcceptanceReceipt"];
                };
            };
            /** @description Invalid or oversized acceptance request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description No goal or task exists for the request. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description No acceptance-ready attempt exists, or the candidate does not match its pass receipt. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Stored goal or acceptance state could not be read or committed. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getGoalTaskAttemptReceipts: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                task_id: string;
                attempt: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Evidence projection for the requested attempt. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalTaskReceiptProjection"];
                };
            };
            /** @description Invalid attempt number. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description No goal, task, or attempt exists for the request. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Stored evidence could not be read or decoded. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    preflightAdmittedGoal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Checkout preflight result. A failed check is reported as checkouts_validated=false. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalPreflightReport"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Goal not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Stored Goal could not be read. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getHealth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Server is ready. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Health"];
                };
            };
        };
    };
    getReadiness: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Database and schema migrations are ready. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadinessResponse"];
                };
            };
            /** @description Store is not ready. */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getBrowserSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Active session info. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionAuthInfo"];
                };
            };
            /** @description Authentication required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createBrowserSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session established. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionAuthInfo"];
                };
            };
            /** @description Authentication required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteBrowserSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session cleared. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    rotateApiToken: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Token rotated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        rotated: boolean;
                    };
                };
            };
            /** @description The token is managed by VEASEL_API_TOKEN and cannot be rotated in place. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    requestMagicCodeAuth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MagicCodeRequestInput"];
            };
        };
        responses: {
            /** @description Magic code issued and dispatched. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Magic code authentication disabled by VEASEL_AUTH_MAGIC_CODE_ENABLED=0. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Only enabled with --self-hosted. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Rate limited. */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    verifyMagicCodeAuth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MagicCodeVerifyInput"];
            };
        };
        responses: {
            /** @description Authenticated session established. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Invalid or expired magic code. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Only enabled with --self-hosted. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    startPkceAuth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PkceStartInput"];
            };
        };
        responses: {
            /** @description Challenge ID */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Only enabled with --self-hosted. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    approvePkceAuth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PkceApproveInput"];
            };
        };
        responses: {
            /** @description PKCE challenge approved for exchange. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Challenge not found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    exchangePkceAuth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PkceExchangeInput"];
            };
        };
        responses: {
            /** @description Pending status or approved scoped CLI token. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description PKCE code_verifier mismatch. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Only enabled with --self-hosted. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAgentCard: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A2A AgentCard metadata. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgentCard"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getCapabilities: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Implemented server capabilities. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Capabilities"];
                };
            };
        };
    };
    getModelSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sanitized provider profiles. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelSettingsView"];
                };
            };
        };
    };
    updateModelSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ModelSettingsInput"];
            };
        };
        responses: {
            /** @description Updated sanitized provider profiles. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelSettingsView"];
                };
            };
            /** @description Invalid provider, model, endpoint, or request body. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listProviderModels: {
        parameters: {
            query: {
                provider: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Chat-and-tool-compatible provider model IDs and display names; unsupported model families may be omitted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelCatalogView"];
                };
            };
            /** @description Provider is invalid or credentials are not configured. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Provider endpoint did not return a supported model catalog. */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    discoverProviderModels: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ModelCatalogInput"];
            };
        };
        responses: {
            /** @description Chat-and-tool-compatible provider model IDs and display names; unsupported model families may be omitted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelCatalogView"];
                };
            };
            /** @description Provider, endpoint, credentials, or request body is invalid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Provider endpoint did not return a supported model catalog. */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getRuntimeSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Current runtime settings view. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RuntimeSettingsView"];
                };
            };
        };
    };
    updateRuntimeSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RuntimeSettingsInput"];
            };
        };
        responses: {
            /** @description Updated runtime settings view. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RuntimeSettingsView"];
                };
            };
            /** @description Invalid runtime setting value or allowlist entry. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listAgentPlugins: {
        parameters: {
            query?: {
                /** @description Optional project directory used for plugin scope filtering and ancestor skill-root traversal; when omitted, scoped plugins are excluded and no server working directory fallback is applied. */
                directory?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Available plugins, standalone skill sources, and non-fatal discovery diagnostics. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginCatalog"];
                };
            };
            /** @description Plugin directory could not be read. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listMcpCredentials: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Named MCP HTTP credentials (header names only). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPCredentialCatalog"];
                };
            };
        };
    };
    upsertMcpCredential: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MCPCredentialInput"];
            };
        };
        responses: {
            /** @description Created or updated credential view (header names only). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPCredentialView"];
                };
            };
            /** @description Invalid name or headers. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removeMcpCredential: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Credential removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPCredentialRemoval"];
                };
            };
            /** @description Name is invalid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Credential not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    startMcpOauth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MCPOAuthAuthorizeInput"];
            };
        };
        responses: {
            /** @description Authorize URL and public session fields. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPOAuthAuthorizeView"];
                };
            };
            /** @description Invalid endpoints, client_id, or redirect_uri. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    completeMcpOauth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MCPOAuthCompleteInput"];
            };
        };
        responses: {
            /** @description Credential view after token upsert (header names only). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPCredentialView"];
                };
            };
            /** @description Invalid callback, exchange failure, or credential name. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Pending OAuth session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    refreshMcpOauth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    credential: string;
                };
            };
        };
        responses: {
            /** @description Credential view after refresh (header names only). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPCredentialView"];
                };
            };
            /** @description Invalid credential or refresh exchange failure. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Refresh metadata not found for the credential. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    clearMcpOauthRefresh: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    credential: string;
                };
            };
        };
        responses: {
            /** @description Refresh metadata cleared (or already absent). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        cleared: string;
                    };
                };
            };
            /** @description Invalid credential name. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listConfiguredMcpServers: {
        parameters: {
            query?: {
                /** @description Absolute or resolvable workspace directory. When set, project-scope and imported servers are included; `project_path` and `import_paths` are reported. */
                directory?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configured MCP servers (user, optional project, and optional project-import scopes). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfiguredMCPCatalog"];
                };
            };
        };
    };
    upsertConfiguredMcpServer: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConfiguredMCPServerInput"];
            };
        };
        responses: {
            /** @description Created or updated configured MCP server (secrets omitted). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfiguredMCPServerView"];
                };
            };
            /** @description Invalid name, transport, command, URL, headers, scope, or directory. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removeConfiguredMcpServer: {
        parameters: {
            query?: {
                scope?: "user" | "project";
                /** @description Required when scope is project. */
                directory?: string;
            };
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Server removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfiguredMCPRemoval"];
                };
            };
            /** @description Name, scope, or directory is invalid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Configured MCP server not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    patchConfiguredMcpServer: {
        parameters: {
            query?: {
                scope?: "user" | "project";
                /** @description Required when scope is project. */
                directory?: string;
            };
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConfiguredMCPEnableInput"];
            };
        };
        responses: {
            /** @description Updated configured MCP server view. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfiguredMCPServerView"];
                };
            };
            /** @description Invalid name, body, scope, or directory. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Configured MCP server not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listPluginAgents: {
        parameters: {
            query?: {
                /** @description Optional project directory used to evaluate plugin link scopes. */
                directory?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Scoped plugin agents. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginAgentCatalog"];
                };
            };
            /** @description Unable to list plugin agents. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listPluginComponents: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Component overrides (disabled entries and restored enabled removals). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginComponentCatalog"];
                };
            };
        };
    };
    patchPluginComponent: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PluginComponentToggleInput"];
            };
        };
        responses: {
            /** @description Updated component view. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginComponentView"];
                };
            };
            /** @description Invalid plugin, kind, name, or body. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listPluginLinks: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Managed plugin links and non-fatal diagnostics. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLinkCatalog"];
                };
            };
            /** @description Plugin directory could not be read. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    addPluginLink: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PluginLinkInput"];
            };
        };
        responses: {
            /** @description Created or existing managed plugin link. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLink"];
                };
            };
            /** @description Invalid path, package, or conflicting entry. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removePluginLink: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Link removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLinkRemoval"];
                };
            };
            /** @description Name is invalid or the entry is not a managed link. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Link not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    updatePluginLinkScope: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PluginLinkScopeInput"];
            };
        };
        responses: {
            /** @description Updated managed plugin link. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLink"];
                };
            };
            /** @description Invalid scope configuration or social-visibility constraint violation. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Plugin link not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listPluginLibrary: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Library catalog entries. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LibraryCatalogView"];
                };
            };
            /** @description Catalog not configured or unreadable. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    installPluginLibraryEntry: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["LibraryInstallInput"];
            };
        };
        responses: {
            /** @description Installed plugin link. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLink"];
                };
            };
            /** @description Entry not installable, opt-in or acknowledgement missing, or package invalid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Library entry not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removePluginLibraryEntry: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Link removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLinkRemoval"];
                };
            };
            /** @description Link not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listDiscoveredSkills: {
        parameters: {
            query?: {
                /** @description Optional project directory used for ancestor skill-root traversal; when omitted, no server working directory fallback is applied. */
                directory?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Discovered standalone skills, scanned roots, and diagnostics. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SkillsCatalog"];
                };
            };
        };
    };
    listSessions: {
        parameters: {
            query?: {
                /** @description Filter sessions by session_kind (workspace by default, veasel_assistant, or all). */
                kind?: "workspace" | "veasel_assistant" | "all";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Stored sessions, newest first. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"][];
                };
            };
            /** @description Invalid kind query parameter. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateSession"];
            };
        };
        responses: {
            /** @description Session and session.created event were stored atomically. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description Invalid JSON or request fields. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session details. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    deleteSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted session id. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        deleted: string;
                    };
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to delete session. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    updateSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateSession"];
            };
        };
        responses: {
            /** @description Updated session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description Invalid JSON, title, preference values, or missing expected_prefs_version. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description prefs_version_conflict or session_busy; the body carries the current session. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionPreferencesConflict"];
                };
            };
        };
    };
    listCliProviders: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Registry-ordered installed-CLI provider statuses. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProviderCliStatus"][];
                };
            };
        };
    };
    getUsage: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Global token usage summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GlobalUsageSummary"];
                };
            };
            /** @description Unable to read usage summary. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listGlobalOperations: {
        parameters: {
            query?: {
                limit?: number;
                /** @description Operation id returned as next_before by the preceding page. */
                before?: string;
                /** @description Case-insensitive substring over operation id, status, provider, model, error, and session title; maximum 160 characters. */
                search?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Bounded global operation history page. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GlobalSessionOperationsPage"];
                };
            };
            /** @description Invalid limit/cursor or cursor no longer retained. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to list global operations. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listLatestSessionOperations: {
        parameters: {
            query?: {
                limit?: number;
                /** @description Operation id returned as next_before by the preceding page. */
                before?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Bounded page of the latest operation for each session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GlobalSessionOperationsPage"];
                };
            };
            /** @description Invalid limit/cursor or cursor no longer retained. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to list latest session operations. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    forkSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Forked session. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description Invalid fork request or veasel_assistant sessions cannot be forked. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to fork session. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createSessionHandoff: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["SessionHandoffCreateInput"];
            };
        };
        responses: {
            /** @description Linked handoff session created and seeded. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionHandoffCreateResponse"];
                };
            };
            /** @description Invalid handoff request body. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to create handoff session. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionUsage: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session token usage summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionUsageSummary"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionAgentBudget: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cumulative agent token budget and actual-usage provenance. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgentTokenBudgetSummary"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionSubagents: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Child agent runs for the session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubagentRun"][];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createSessionSubagent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SubagentCreateInput"];
            };
        };
        responses: {
            /** @description Child agent run accepted. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubagentRun"];
                };
            };
            /** @description Invalid request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Child task could not be delegated. */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Child agent capacity or limit reached. */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionSubagent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The child agent run. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubagentRun"];
                };
            };
            /** @description Invalid request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    cancelSessionSubagent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The cancelled child agent run. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubagentRun"];
                };
            };
            /** @description Invalid request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    integrateSessionSubagent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Integration proposals and conflicts. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubagentIntegrationResponse"];
                };
            };
            /** @description Invalid request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Child run is not in a terminal state or is not an implementer run. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionTeamwork: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Teamwork runs and optional active snapshot. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkListResponse"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createSessionTeamwork: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TeamworkCreateInput"];
            };
        };
        responses: {
            /** @description Idempotent replay of an existing teamwork run. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Teamwork run accepted and started. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Invalid teamwork request payload. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Requested execution policy is forbidden by server configuration. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active teamwork run conflict or request_id parameter mismatch. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Model provider target is unconfigured or unavailable. */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionTeamwork: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                team_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Teamwork run snapshot. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Invalid teamwork UUID. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or teamwork run not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    answerSessionTeamworkInterview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                team_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TeamworkInterviewInput"];
            };
        };
        responses: {
            /** @description Interview answers recorded and brief ready to launch. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Next interview round or team planning launched asynchronously. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Invalid interview payload or empty answers. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or teamwork run not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Run is not interviewing or questions are still being generated. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    cancelSessionTeamwork: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                team_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Teamwork run was already in a terminal state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Cancellation requested or applied. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Invalid teamwork UUID. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or teamwork run not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    integrateSessionTeamwork: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                team_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Integration proposals and conflicts per implementer member. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkIntegrateResponse"];
                };
            };
            /** @description Invalid teamwork UUID. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or teamwork run not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Teamwork run is not yet in a terminal state. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionContextHandoffs: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Retained context handoffs for the session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ContextHandoffArtifact"][];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionCliApprovals: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pending CLI tool approvals. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CliToolApproval"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    approveSessionCliApproval: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                approval_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The decided approval. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CliToolApproval"];
                };
            };
            /** @description Session or approval not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Approval already decided or expired. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    rejectSessionCliApproval: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                approval_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The decided approval. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CliToolApproval"];
                };
            };
            /** @description Session or approval not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Approval already decided or expired. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionMessages: {
        parameters: {
            query?: {
                /** @description Positive message ID; return messages with lower IDs. */
                before?: number;
                /** @description Page size, default 100. */
                limit?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session chat history. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChatTurn"][];
                };
            };
            /** @description Invalid cursor or page size. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    sendSessionMessage: {
        parameters: {
            query?: never;
            header?: {
                /** @description Caller-generated UUID used by the session cancellation endpoint. Reusing an active ID returns 409. */
                "X-Veasel-Operation-ID"?: string;
                /** @description Use respond-async (case-insensitive per RFC 7240) to return an operation ID immediately. Follow its terminal event or query /v1/sessions/{id}/operations/{operation_id}. Omit to wait for a ChatExchange response. */
                Prefer?: string;
            };
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SendMessage"];
            };
        };
        responses: {
            /** @description Persisted exchange and the provider/model that answered it. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChatExchange"];
                };
            };
            /** @description The turn is persisted as queued with its request payload before the response. Query the session operation resource, list operations, or follow session.turn_queued / session.turn_started / session.turn_completed. Queued jobs resume after restart. Running or cancelling work is classified uncertain and is never replayed. */
            202: {
                headers: {
                    /** @description Confirms that respond-async was applied. */
                    "Preference-Applied"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionTurnAccepted"];
                };
            };
            /** @description Invalid or oversized message. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The active turn was cancelled or the operation identifier is already in use. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Configured model provider request failed. */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Provider is not configured or all provider slots are occupied; retry after one second when Retry-After is present. */
            503: {
                headers: {
                    /** @description Seconds to wait before retrying an overloaded provider request. */
                    "Retry-After"?: number;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The two-minute turn deadline expired. */
            504: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getAssistantSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Global assistant session, recent messages, and live Veasel state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantSessionResponse"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to load assistant session. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    resetAssistantSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Fresh assistant session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantResetResponse"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active assistant turn is queued, running, or cancelling. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to reset assistant session. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    sendAssistantMessage: {
        parameters: {
            query?: never;
            header?: {
                /** @description Optional caller-generated UUID for cancellation. */
                "X-Veasel-Operation-ID"?: string;
                /** @description Use respond-async to return 202 immediately with an operation_id. */
                Prefer?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SendMessage"];
            };
        };
        responses: {
            /** @description Persisted exchange from synchronous model turn or deterministic slash command. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChatExchange"];
                };
            };
            /** @description Turn queued for asynchronous execution. */
            202: {
                headers: {
                    "Preference-Applied"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionTurnAccepted"];
                };
            };
            /** @description Invalid or oversized message. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Execution policy forbids the requested mode. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Operation cancelled or operation ID already in use. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Model provider request failed. */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Provider not configured or busy. */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Turn deadline exceeded. */
            504: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getAssistantState: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Live Veasel assistant state snapshot. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantStateResponse"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    syncAssistantManifest: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Manifest synced successfully. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantManifestSyncResponse"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to write manifest file. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    executeAssistantTool: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AssistantToolExecuteInput"];
            };
        };
        responses: {
            /** @description Tool execution output. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantToolExecuteResponse"];
                };
            };
            /** @description Invalid or unknown assistant tool request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Write tool disabled in plan mode or invalid session_kind. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionHistoryEvents: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Retained session history markers and outcomes. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionHistoryEvent"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionOperations: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session operations in creation order. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionOperation"][];
                };
            };
            /** @description Session was not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionOperation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Current operation status and safe terminal metadata. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionOperation"];
                };
            };
            /** @description Session or operation was not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    cancelSessionTurn: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cancellation was signaled. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        operation_id: string;
                        /** @enum {string} */
                        status: "cancelling" | "completed" | "cancelled" | "failed" | "uncertain";
                    };
                };
            };
            /** @description Session or active operation not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionOperationResult: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Completed assistant result. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionOperationResult"];
                };
            };
            /** @description Session operation was not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Operation has not completed. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    cancelChatCompletion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cancellation was signaled. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        operation_id: string;
                        /** @constant */
                        status: "cancelling";
                    };
                };
            };
            /** @description Active operation not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionSkills: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Active skill identifiers. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionPluginSkill"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    setSessionSkill: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetSessionPluginSkill"];
            };
        };
        responses: {
            /** @description Updated active skill identifiers. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionPluginSkill"][];
                };
            };
            /** @description Invalid request or skill instructions cannot be safely loaded. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or plugin skill not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    invokeSessionSkill: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    plugin_name: string;
                    skill_name: string;
                };
            };
        };
        responses: {
            /** @description Queued one-shot invoke and current pending queue. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        plugin_name: string;
                        skill_name: string;
                        pending: components["schemas"]["SessionPluginSkill"][];
                    };
                };
            };
            /** @description Invalid request or skill instructions cannot be safely loaded. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or plugin skill not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Pending one-shot invoke queue is full. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionMCPServers: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Trusted MCP server identifiers. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionPluginMCPServer"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    setSessionMCPServerTrust: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetSessionPluginMCPServer"];
            };
        };
        responses: {
            /** @description Updated trusted MCP server identifiers. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listMcpToolCallApprovals: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Durable MCP tool call history. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginMCPToolCallSummary"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    inspectMcpToolCallApproval: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Exact tool arguments and durable call state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginMCPToolCallApproval"];
                };
            };
            /** @description Session or call not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    approveMcpToolCall: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The waiting call is approved and may begin. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginMCPToolCallApproval"];
                };
            };
            /** @description Session or call not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Call has not been inspected or is no longer pending. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    rejectMcpToolCall: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The call is rejected and will not reach its MCP server. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginMCPToolCallApproval"];
                };
            };
            /** @description Invalid request or unsupported MCP transport. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or MCP server not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Call is no longer pending. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionPluginMCPServer"][];
                };
            };
        };
    };
    listWorkspaceFiles: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sorted relative workspace paths; truncated is true if any configured listing limit was reached. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceFileList"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    readWorkspaceFile: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceFileInput"];
            };
        };
        responses: {
            /** @description Relative file path and UTF-8 text content. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceFileContent"];
                };
            };
            /** @description Invalid, oversized, binary, or out-of-root path. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    searchWorkspace: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceSearchInput"];
            };
        };
        responses: {
            /** @description Matching paths, one-based line numbers, and bounded line excerpts. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceSearchResult"];
                };
            };
            /** @description Invalid or oversized search query. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionGitDiff: {
        parameters: {
            query: {
                path: string;
                staged?: string;
                /** @description Compare scope (working or merge-base). */
                scope?: "working" | "merge-base";
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Unified diff for session workspace path. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceGitDiff"];
                };
            };
        };
    };
    listSessionGitWorktrees: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Discovered worktrees (capped). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceGitWorktreeCatalog"];
                };
            };
            /** @description Workspace is not a readable git checkout. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    addSessionGitWorktree: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceGitWorktreeAddInput"];
            };
        };
        responses: {
            /** @description Created worktree metadata. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceGitWorktree"];
                };
            };
            /** @description Invalid path/branch, git unavailable, lock held, or git failed. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removeSessionGitWorktree: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceGitWorktreeRemoveInput"];
            };
        };
        responses: {
            /** @description Worktree removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceGitWorktreeRemoval"];
                };
            };
            /** @description Invalid path, lock held, or git failed. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or linked worktree not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    patchSessionGitWorktree: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceGitWorktreeLockInput"];
            };
        };
        responses: {
            /** @description Updated worktree metadata after lock or unlock. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceGitWorktree"];
                };
            };
            /** @description Invalid path/reason, lock held, or git failed. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or worktree not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getWorkspaceRepositoryMap: {
        parameters: {
            query?: {
                /** @description Optional UTF-8 ranking hint (paths or identifiers). Bounded to the workspace search query size. */
                hint?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Measured repository map text and ranking metadata. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceRepositoryMapResponse"];
                };
            };
            /** @description Hint exceeds the size limit. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The workspace could not be scanned. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listWorkspaceEdits: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recent review proposals. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditSummary"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    proposeWorkspaceEdit: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceEditInput"];
            };
        };
        responses: {
            /** @description Diff saved for explicit user review. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditProposal"];
                };
            };
            /** @description Invalid path, text, or proposal. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The session has reached its pending proposal limit. */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getWorkspaceEdit: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Diff and durable proposal state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditProposal"];
                };
            };
            /** @description Session or proposal not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    approveWorkspaceEdit: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The approved file edit was applied and recorded. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditAction"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Proposal has not been reviewed or is no longer pending, or the file changed or became unsafe since review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write outcome is uncertain. Inspect the workspace before proceeding. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    rejectWorkspaceEdit: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The proposal was rejected. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditAction"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Proposal is not pending. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listShellCommandProposals: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recent command proposals. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShellCommand"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    reviewShellCommandProposal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Exact command awaiting approval or its persisted outcome. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShellCommand"];
                };
            };
            /** @description Session or proposal not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    approveShellCommandProposal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Command outcome and bounded output. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShellCommand"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Proposal has not been reviewed or is no longer pending. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The bounded command execution capacity is full. */
            429: {
                headers: {
                    "Retry-After"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    rejectShellCommandProposal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The command was rejected. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditAction"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Proposal is not pending. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createChatCompletion: {
        parameters: {
            query?: never;
            header?: {
                /** @description Caller-generated UUID used by the direct completion cancellation endpoint. Reusing an active ID returns 409. */
                "X-Veasel-Operation-ID"?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CompletionInput"];
            };
        };
        responses: {
            /** @description Completed model response. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CompletionOutput"];
                };
            };
            /** @description Invalid or oversized request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The active turn was cancelled or the operation identifier is already in use. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Configured model provider request failed. */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Provider is not configured or all provider slots are occupied; retry after one second when Retry-After is present. */
            503: {
                headers: {
                    /** @description Seconds to wait before retrying an overloaded provider request. */
                    "Retry-After"?: number;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The two-minute turn deadline expired. */
            504: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    streamEvents: {
        parameters: {
            query?: never;
            header?: {
                /** @description Digit-only non-negative event ID cursor (no sign, spaces, or leading zeros except `0`); defaults to `0` when omitted. */
                "Last-Event-ID"?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Server-sent event stream using event IDs as resumable cursors. Each event data field is a JSON Event object; assistant.delta carries operation_id and delta, session.turn_started announces a durable operation, session.compaction reports measured request-payload compaction, session.repository_map reports an injected extractive workspace map, and session.turn_completed carries its final status. Quiet streams also emit heartbeat events (`event: heartbeat`, `data: {}`) about every 15 seconds. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/event-stream": string;
                };
            };
            /** @description Last-Event-ID is not a digit-only non-negative integer. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listStudios: {
        parameters: {
            query?: {
                workspace?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Built-in and custom studio profiles with readiness state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        workspace?: string;
                        studios: components["schemas"]["StudioProfile"][];
                    };
                };
            };
        };
    };
    createStudio: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Created custom studio profile. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        studio: components["schemas"]["StudioProfile"];
                    };
                };
            };
        };
    };
    getStudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Studio profile details. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteStudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted custom studio profile. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    patchStudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated studio profile (live zero-restart, emits studio.updated SSE event). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getStudioDoctor: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Host and HorneroOS diagnostic report for the studio. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StudioDoctorReport"];
                };
            };
        };
    };
    setupStudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Guided studio setup plan or applied result. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StudioSetupResult"];
                };
            };
        };
    };
    uninstallStudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Non-destructive studio disable and managed MCP cleanup (preserves user data). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listPeople: {
        parameters: {
            query?: {
                workspace?: string;
                directory?: string;
                include_archived?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Durable people in the workspace. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        people: components["schemas"]["Person"][];
                    };
                };
            };
        };
    };
    createPerson: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    directory?: string;
                    confirm_bypass?: boolean;
                    person?: components["schemas"]["Person"];
                };
            };
        };
        responses: {
            /** @description Created person record. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        person: components["schemas"]["Person"];
                    };
                };
            };
        };
    };
    getPeopleBindings: {
        parameters: {
            query?: {
                workspace?: string;
                directory?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Role and studio bindings from people/bindings.yaml. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putPeopleBindings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonBindings"];
            };
        };
        responses: {
            /** @description Updated people/bindings.yaml. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    previewMunderImport: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Reviewed one-way Munder import preview. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    applyMunderImport: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Imported person record with review_required=true and auto_spawn=false. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listPersonSessions: {
        parameters: {
            query?: {
                workspace?: string;
                person_id?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Truthful local person runtime sessions. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        sessions: components["schemas"]["PersonSession"][];
                    };
                };
            };
        };
    };
    createPersonSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Recorded person runtime session. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        session: components["schemas"]["PersonSession"];
                    };
                };
            };
        };
    };
    updatePersonSessionStatus: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated person runtime session status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    stopPersonSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Stopped person runtime session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getPerson: {
        parameters: {
            query?: {
                workspace?: string;
                directory?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Single durable person definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        person: components["schemas"]["Person"];
                    };
                };
            };
        };
    };
    updatePerson: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    directory?: string;
                    confirm_bypass?: boolean;
                    person?: components["schemas"]["Person"];
                };
            };
        };
        responses: {
            /** @description Updated durable person definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        person: components["schemas"]["Person"];
                    };
                };
            };
        };
    };
    archivePerson: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Archived person definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        person: components["schemas"]["Person"];
                    };
                };
            };
        };
    };
    restorePerson: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Restored archived person definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        person: components["schemas"]["Person"];
                    };
                };
            };
        };
    };
    startPersonSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["PersonStartRequest"];
            };
        };
        responses: {
            /** @description Registered live person runtime session bound to an explicit canonical Veasel session. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonStartResponse"];
                };
            };
            /** @description Invalid person session launch preferences. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Selected provider or permission mode is unavailable or unsupported. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listIntents: {
        parameters: {
            query?: {
                workspace?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Persistent intents ordered by priority descending. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createIntent: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Created persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    parseIntentDiff: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Fail-closed preview diff for a natural-language intent mutation. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Single persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    patchIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated persistent intent (fail-closed against invariant weakening). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    pauseIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Paused persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    resumeIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Resumed persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    reprioritizeIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Reprioritized persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    applyIntentDiff: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Applied validated intent diff. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listCreativeProjects: {
        parameters: {
            query?: {
                root?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Creative projects discovered under root. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createCreativeProject: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Initialized schema v2 creative project manifest. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getCreativeProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Creative project manifest (auto-migrated from v1 if needed). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    patchCreativeProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated mutable creative project fields (immutable sources[] protected). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    ingestCreativeSource: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Verified and recorded immutable SHA-256 creative source file. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    startCreativeRender: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Enqueued durable render job after disk-space and lock checks. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getCreativeRenderJob: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                job_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Creative render job state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    cancelCreativeRenderJob: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                job_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cancelled creative render job and its process group. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    runCreativeQa: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Creative render output QA verification summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    streamCreativeMedia: {
        parameters: {
            query: {
                path: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Full media stream within project confinement. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Byte-range media slice for scrubbing. */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    searchCreativeAssets: {
        parameters: {
            query?: {
                q?: string;
                rights?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description FTS5-indexed creative assets. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    scanCreativeAssets: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Bounded non-recursive asset index scan summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSocialAdapters: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Registered Tier 1 and Tier 2 social platform adapters. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSocialAccounts: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configured social accounts. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    upsertSocialAccount: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Saved social account (auto_reply_enabled hard-clamped false). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    verifySocialAccount: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Live identity verification or Unverified / Draft-Only status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    pauseSocialAccount: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Paused or resumed social account. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    estimateSocialCost: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Pre-flight X Pay-Per-Use / API cost estimate with URL cost warnings. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SocialCostEstimate"];
                };
            };
        };
    };
    listSocialBrands: {
        parameters: {
            query?: {
                workspace?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Brand voice profiles under workspace/brands/*.yaml. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putSocialBrand: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SocialBrandProfile"];
            };
        };
        responses: {
            /** @description Saved brand voice YAML profile. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    lintSocialBrandCopy: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Deterministic brand voice and private-repo leakage lint report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SocialBrandLintResult"];
                };
            };
        };
    };
    recordSocialBrandFeedback: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Recorded human preference / rejection example into the brand profile. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getSocialStatus: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Global social pause state and pending review queue counts. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    pauseSocialGlobal: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Activated global social kill-switch pause. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    resumeSocialGlobal: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cleared global social kill-switch pause. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSocialCampaigns: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Social campaigns in Review Inbox and publish pipeline. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Created social campaign draft after brand & source lint checks. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createSocialCampaignFromCreative: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Created social campaign linked to a creative project artifact. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    submitSocialCampaignReview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Moved campaign to review_pending. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    approveSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Approved campaign with human reviewer record. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    scheduleSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Scheduled approved campaign. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    publishSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Published or draft-only previewed campaign (blocked if global/account paused). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    cancelSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Atomically cancelled campaign or marked uncertain if publish already in flight. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    reconcileSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Reconciled an uncertain social campaign using explicit publish receipt or failure. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSocialMetrics: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recorded direct_api and estimate social metrics. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    recordSocialMetric: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SocialMetricEntry"];
            };
        };
        responses: {
            /** @description Recorded metric entry. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSocialExperiments: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Social A/B experiments. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createSocialExperiment: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SocialExperiment"];
            };
        };
        responses: {
            /** @description Saved social A/B experiment. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listLoops: {
        parameters: {
            query?: {
                workspace?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Continuous bounded loops in SQLite runtime state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    upsertLoop: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ContinuousLoopSpec"];
            };
        };
        responses: {
            /** @description Registered continuous bounded loop. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    tickLoop: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Executed or deferred one loop step with lease fencing and time-skew safety. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    pauseLoop: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Paused continuous loop. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    resumeLoop: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Resumed continuous loop. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getLoopLease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Current workspace atomic lease.json fencing state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LoopLeaseState"];
                };
            };
        };
    };
    listProjects: {
        parameters: {
            query?: {
                workspace?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Universal projects reconciled from workspace and SQLite (backward-compatible ProjectListResponse). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectListResponse"];
                };
            };
        };
    };
    createProject: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UniversalProject"];
            };
        };
        responses: {
            /** @description Created universal project. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    syncProjects: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Reconciled workspace projects.yaml and projects/*.json. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Universal project details. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted universal project. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    patchProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated universal project. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectGitStatus: {
        parameters: {
            query?: {
                workspace?: string;
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Working tree status for project repository. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectGitStatusResponse"];
                };
            };
        };
    };
    getProjectGitDiff: {
        parameters: {
            query: {
                workspace?: string;
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
                path: string;
                staged?: string;
                /** @description Compare scope (working or merge-base). */
                scope?: "working" | "merge-base";
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Unified diff for project repository file. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectGitDiffResponse"];
                };
            };
        };
    };
    stageProjectGitPaths: {
        parameters: {
            query?: {
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    repo?: string;
                    paths: string[];
                };
            };
        };
        responses: {
            /** @description Staged paths and returned updated Git status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    unstageProjectGitPaths: {
        parameters: {
            query?: {
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    repo?: string;
                    paths: string[];
                };
            };
        };
        responses: {
            /** @description Unstaged paths and returned updated Git status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectGitLog: {
        parameters: {
            query?: {
                workspace?: string;
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
                limit?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recent commits for project repository. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectGitShow: {
        parameters: {
            query: {
                workspace?: string;
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
                hash: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Commit patch details. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    stageProjectGitHunk: {
        parameters: {
            query?: {
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    repo?: string;
                    path: string;
                    staged: boolean;
                    hunk: number;
                };
            };
        };
        responses: {
            /** @description Staged/unstaged specific hunk and returned updated Git status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    commitProjectGit: {
        parameters: {
            query?: {
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    repo?: string;
                    message: string;
                };
            };
        };
        responses: {
            /** @description Created Git commit and returned updated Git status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listProjectArtifacts: {
        parameters: {
            query?: {
                kind?: string;
                q?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Multidisciplinary artifacts registered to the project (FTS5 searchable). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createProjectArtifact: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ArtifactRecord"];
            };
        };
        responses: {
            /** @description Registered project artifact. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    streamProjectArtifactMedia: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                aid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Full artifact media stream. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Partial byte-range artifact stream. */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    promoteEphemeralPerson: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Promoted ephemeral specialist into durable workspace people/<id>.json. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Person slug collision. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    acceptNonGitGoalTaskArtifact: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                task_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Accepted non-git goal deliverable via SHA-256 artifact digest and domain receipt. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listAttentionItems: {
        parameters: {
            query?: {
                project_id?: string;
                kind?: string;
                status?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Unified attention and approval inbox across all domains. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    decideAttentionItem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Atomically delegated decision and emitted attention.updated SSE event. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Stale expected_revision_hash conflict. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    estimateYouTubeQuota: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Pre-flight YouTube Data API v3 daily quota calculation (10k/day, 1,600 video insert). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getYouTubeAccountDiagnostics: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description YouTube OAuth and unverified-app visibility diagnostic. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    uploadYouTubeCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Advanced resumable YouTube upload with per-step checkpoints and TOCTOU verification. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    ingestYouTubeComments: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Ingested YouTube comments into untrusted feedback triage. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listFeedback: {
        parameters: {
            query?: {
                project_id?: string;
                status?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Triaged community feedback items. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    ingestFeedback: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Sanitized, wrapped, classified, and deduplicated pending_review proposal. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getFeedback: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Feedback item and end-to-end traceability links. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    decideFeedbackProposal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Approved or rejected feedback proposal. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    draftFeedbackFollowup: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Generated brand-linted review_pending follow-up social draft. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listOrganizations: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description List organizations visible to the caller. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createOrganization: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization created with initial owner member and token. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getOrganization: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization record. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateOrganization: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Updated organization record. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listOrgMembers: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization members. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createOrgMember: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Member added. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteOrgMember: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                uid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Member removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateOrgMember: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                uid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Member updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listOrgTeams: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization teams. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createOrgTeam: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Team created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    addOrgTeamMember: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                tid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Team member added. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    removeOrgTeamMember: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                tid: string;
                uid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Team member removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listOrgInvites: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization invites. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createOrgInvite: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Invite created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    acceptOrgInvite: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Invite accepted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    revokeOrgInvite: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                inv_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Invite revoked. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listOrgSecrets: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sealed secret metadata list (never plaintext). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putOrgSecret: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sealed secret stored with AES-256-GCM. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteOrgSecret: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                secret_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sealed secret deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSharedFleets: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Shared fleets visible to caller. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Shared fleet created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Shared fleet record. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Shared fleet deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Updated shared fleet. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    shareFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Fleet visibility and team access updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    launchSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Fleet launched locally or queued for remote runner node. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    exportSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Portable veasel.fleet.json v1 bundle. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PortableFleetBundle"];
                };
            };
        };
    };
    importSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Shared fleet imported from veasel.fleet.json bundle. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectSharing: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project sharing policy and ACLs. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateProjectSharing: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project sharing updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listRunnerNodes: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Runner nodes in organization. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    registerRunnerNode: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Runner node registered with one-time vs_node_ token. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getSelfRunnerNode: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Authenticated runner node record. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    drainRunnerNode: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Runner node transitioned to draining. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteRunnerNode: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Runner node deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    heartbeatRunnerNode: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Heartbeat recorded. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    claimRunnerLease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Atomic lease claim response. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    progressRunnerLease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                lease_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Lease heartbeat and progress extended. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    completeRunnerLease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                lease_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Lease completed or failed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listEnterpriseAudit: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization enterprise audit log entries. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listAutopilots: {
        parameters: {
            query?: {
                project_id?: string;
                trigger_kind?: string;
                enabled?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Registered autopilots (cron */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AutopilotCreateInput"];
            };
        };
        responses: {
            /** @description Autopilot created along with one-time webhook_signing_key if webhook-enabled. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Autopilot definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AutopilotDefinition"];
                };
            };
            /** @description Autopilot not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated autopilot definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Autopilot not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Autopilot deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Autopilot not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    triggerAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    trigger_source?: string;
                    payload?: string;
                    session_id?: string;
                };
            };
        };
        responses: {
            /** @description Autopilot execution result. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Autopilot not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Hourly rate limit exceeded. */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    webhookAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Webhook processed (executed or filtered). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing or invalid X-Veasel-Signature-256 signature. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Webhook payload exceeds maximum allowed size. */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Hourly rate limit exceeded. */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAutopilotNextRuns: {
        parameters: {
            query?: {
                count?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Next scheduled UTC/IANA-timezone fire timestamps and deterministic jitter. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listAutopilotRuns: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recent autopilot runs. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    replayAutopilotRun: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Replayed historical autopilot payload. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    rotateAutopilotSecret: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description New one-time HMAC webhook signing secret generated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listGovernanceBudgets: {
        parameters: {
            query?: {
                scope_kind?: string;
                scope_id?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Hierarchical budget and circuit-breaker policies. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateGovernanceBudget: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BudgetPolicyInput"];
            };
        };
        responses: {
            /** @description Budget policy updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createGovernanceBudget: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BudgetPolicyInput"];
            };
        };
        responses: {
            /** @description Budget policy created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteGovernanceBudget: {
        parameters: {
            query?: {
                id?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Budget policy deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listGovernanceBreakers: {
        parameters: {
            query?: {
                session_id?: string;
                include_resolved?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Circuit breaker trip events. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    resolveGovernanceBreaker: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Circuit breaker event marked resolved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listBoardIssues: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Agent Ops Kanban board issues. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createBoardIssue: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Agent Ops Kanban issue created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getBoardIssue: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Issue detail and comments. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteBoardIssue: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Issue deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateBoardIssue: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Issue updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    transitionBoardIssue: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Issue column transition recorded (including QA rejection loop-backs). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listBoardIssueComments: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Issue comments. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createBoardIssueComment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Comment created with optional @mention trigger matching. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    markBoardIssueCommentRead: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                comment_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Comment marked read. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    previewBoardIssueTrigger: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Dry-run preview of @mention/autopilot trigger matches for a draft comment. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    scheduleBoardIssueWakeup: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Wakeup scheduled. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listDueBoardWakeups: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Due issue wakeups. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getBoardWorkflow: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project Ops Board workflow column configuration. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateBoardWorkflow: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project Ops Board workflow configuration saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAnalyticsSummary: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Aggregated usage */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProviderCliQuotas: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Live CLI provider quota and rate-limit snapshots. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSandboxProviders: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Detected OS-native and container sandbox providers on this host. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listActivity: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Unified steering and execution activity feed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSessionSteerMessages: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Queued/applied mid-run steer directives for session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    enqueueSessionSteerMessage: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Mid-run steer directive queued (queue_after_turn */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectConfig: {
        parameters: {
            query: {
                path: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Inspect repository .veasel/project.json config and SHA-256 trust status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    trustProjectConfig: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Trust or revoke SHA-256 pinned .veasel/project.json hooks/config. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listProjectActivity: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project-scoped activity feed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectGitGraph: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Multi-lane git commit DAG for project. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    pushProjectGitBranch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Git branch pushed via explicit operator action. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createProjectGitPr: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pull request created via gh CLI. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listProjectMemories: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memories list. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createProjectMemory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memory created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    searchProjectMemories: {
        parameters: {
            query?: {
                q?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memory FTS/keyword search results. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateProjectMemory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                memory_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memory updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteProjectMemory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                memory_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memory deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateProjectMemorySettings: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memory retention/sync settings updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    compactSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["SessionCompactInput"];
            };
        };
        responses: {
            /** @description Compaction measurement and summary result. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionCompactionResponse"];
                };
            };
            /** @description Invalid compaction parameters. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Forbidden under self-hosted access policy. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active session operation prevents compaction. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionCheckpoints: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recorded shadow checkpoints for the workspace. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShadowCheckpointListResponse"];
                };
            };
            /** @description Invalid limit or workspace unavailable. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Forbidden under self-hosted access policy. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createSessionCheckpoint: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ShadowCheckpointCreateInput"];
            };
        };
        responses: {
            /** @description Shadow checkpoint created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShadowCheckpointInfo"];
                };
            };
            /** @description Invalid label or workspace unavailable. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Forbidden under self-hosted access policy. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active session operation prevents checkpoint creation. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    pruneSessionCheckpoints: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ShadowCheckpointPruneInput"];
            };
        };
        responses: {
            /** @description Prune result summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShadowCheckpointPruneResult"];
                };
            };
            /** @description Invalid keep count or workspace unavailable. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Forbidden under self-hosted access policy. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active session or workspace operation prevents pruning. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    restoreSessionCheckpoint: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                cp_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Checkpoint restored with reversible safety checkpoint ID. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShadowCheckpointRestoreResult"];
                };
            };
            /** @description Invalid checkpoint ID or workspace unavailable. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Forbidden under self-hosted access policy. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or checkpoint not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active session or workspace operation prevents restore. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    reviewSessionGit: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["WorkspaceGitReviewInput"];
            };
        };
        responses: {
            /** @description Deterministic review findings report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReviewReport"];
                };
            };
            /** @description Invalid scope/ref, git unavailable, or blocked repository git config. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Access denied for requested directory or role. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getTriageReport: {
        parameters: {
            query?: {
                audience?: "all" | "individual" | "team" | "homelab";
                skip_cli_probes?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Redacted diagnostic triage report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TriageReport"];
                };
            };
            /** @description Invalid audience filter. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Owner or admin role required. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    inspectEvalTrajectory: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EvalInspectInput"];
            };
        };
        responses: {
            /** @description Parsed ATIF trajectory summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EvalTraceSummary"];
                };
            };
            /** @description Invalid ATIF payload or path parameters. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Workspace access denied or symlink/traversal rejected. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session, project, or trace file not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Input exceeds the 16 MiB limit. */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    gradeEvalTrajectory: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EvalGradeInput"];
            };
        };
        responses: {
            /** @description Deterministic grading report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EvalGradeReport"];
                };
            };
            /** @description Invalid trajectory, suite, or policy input. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Workspace access denied or symlink/traversal rejected. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session, project, trace, or suite file not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Input exceeds the 16 MiB limit. */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    scoreEvalTrials: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EvalScoreInput"];
            };
        };
        responses: {
            /** @description Eval score and gate report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EvalScoreReport"];
                };
            };
            /** @description Invalid score input or suite. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Workspace access denied or symlink/traversal rejected. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session, project, or input file not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Input exceeds the 16 MiB limit. */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    exportEvalTrajectory: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EvalExportInput"];
            };
        };
        responses: {
            /** @description Redacted OTLP GenAI JSON export payload. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EvalOtlpExportResponse"];
                };
            };
            /** @description Invalid ATIF payload or disallowed endpoint/output arguments. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Workspace access denied or symlink/traversal rejected. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session, project, or trace file not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Input exceeds the 16 MiB limit. */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listAdmittedGoals: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The 100 most recent goal admission summaries. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    admitGoal: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["GoalAdmission"];
            };
        };
        responses: {
            /** @description The same manifest was already admitted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Manifest recorded. The response contains the admitted manifest. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Invalid manifest. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description The goal ID already belongs to a different manifest. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAdmittedGoal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Stored goal manifest. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalAdmission"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description No goal has the requested ID. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAdmittedGoalTasks: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Read-only task graph and durable execution state projection. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalTasksProjection"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description No goal has the requested ID. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description The stored goal could not be read or projected. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    acceptVerifiedGoalTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                task_id: string;
            };
            cookie?: never;
        };
        /** @description Exact candidate-bound explicit acceptance decision; maximum 4 KiB. */
        requestBody: {
            content: {
                "application/json": components["schemas"]["GoalTaskAcceptanceRequest"];
            };
        };
        responses: {
            /** @description Acceptance recorded, or an identical request replayed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalTaskAcceptanceReceipt"];
                };
            };
            /** @description Invalid or oversized acceptance request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description No goal or task exists for the request. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description No acceptance-ready attempt exists, or the candidate does not match its pass receipt. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Stored goal or acceptance state could not be read or committed. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getGoalTaskAttemptReceipts: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                task_id: string;
                attempt: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Evidence projection for the requested attempt. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalTaskReceiptProjection"];
                };
            };
            /** @description Invalid attempt number. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description No goal, task, or attempt exists for the request. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Stored evidence could not be read or decoded. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    preflightAdmittedGoal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Checkout preflight result. A failed check is reported as checkouts_validated=false. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GoalPreflightReport"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Goal not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Stored Goal could not be read. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getHealth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Server is ready. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Health"];
                };
            };
        };
    };
    getReadiness: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Database and schema migrations are ready. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReadinessResponse"];
                };
            };
            /** @description Store is not ready. */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getBrowserSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Active session info. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionAuthInfo"];
                };
            };
            /** @description Authentication required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createBrowserSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session established. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionAuthInfo"];
                };
            };
            /** @description Authentication required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteBrowserSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session cleared. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    rotateApiToken: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Token rotated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        rotated: boolean;
                    };
                };
            };
            /** @description The token is managed by VEASEL_API_TOKEN and cannot be rotated in place. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    requestMagicCodeAuth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MagicCodeRequestInput"];
            };
        };
        responses: {
            /** @description Magic code issued and dispatched. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Magic code authentication disabled by VEASEL_AUTH_MAGIC_CODE_ENABLED=0. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Only enabled with --self-hosted. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Rate limited. */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    verifyMagicCodeAuth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MagicCodeVerifyInput"];
            };
        };
        responses: {
            /** @description Authenticated session established. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Invalid or expired magic code. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Only enabled with --self-hosted. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    startPkceAuth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PkceStartInput"];
            };
        };
        responses: {
            /** @description Challenge ID */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Only enabled with --self-hosted. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    approvePkceAuth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PkceApproveInput"];
            };
        };
        responses: {
            /** @description PKCE challenge approved for exchange. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Authentication required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Challenge not found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    exchangePkceAuth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PkceExchangeInput"];
            };
        };
        responses: {
            /** @description Pending status or approved scoped CLI token. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description PKCE code_verifier mismatch. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Only enabled with --self-hosted. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getCapabilities: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Implemented server capabilities. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Capabilities"];
                };
            };
        };
    };
    getModelSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sanitized provider profiles. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelSettingsView"];
                };
            };
        };
    };
    updateModelSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ModelSettingsInput"];
            };
        };
        responses: {
            /** @description Updated sanitized provider profiles. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelSettingsView"];
                };
            };
            /** @description Invalid provider, model, endpoint, or request body. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listProviderModels: {
        parameters: {
            query: {
                provider: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Chat-and-tool-compatible provider model IDs and display names; unsupported model families may be omitted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelCatalogView"];
                };
            };
            /** @description Provider is invalid or credentials are not configured. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Provider endpoint did not return a supported model catalog. */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    discoverProviderModels: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ModelCatalogInput"];
            };
        };
        responses: {
            /** @description Chat-and-tool-compatible provider model IDs and display names; unsupported model families may be omitted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ModelCatalogView"];
                };
            };
            /** @description Provider, endpoint, credentials, or request body is invalid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Provider endpoint did not return a supported model catalog. */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getRuntimeSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Current runtime settings view. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RuntimeSettingsView"];
                };
            };
        };
    };
    updateRuntimeSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["RuntimeSettingsInput"];
            };
        };
        responses: {
            /** @description Updated runtime settings view. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RuntimeSettingsView"];
                };
            };
            /** @description Invalid runtime setting value or allowlist entry. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listAgentPlugins: {
        parameters: {
            query?: {
                /** @description Optional project directory used for plugin scope filtering and ancestor skill-root traversal; when omitted, scoped plugins are excluded and no server working directory fallback is applied. */
                directory?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Available plugins, standalone skill sources, and non-fatal discovery diagnostics. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginCatalog"];
                };
            };
            /** @description Plugin directory could not be read. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listMcpCredentials: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Named MCP HTTP credentials (header names only). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPCredentialCatalog"];
                };
            };
        };
    };
    upsertMcpCredential: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MCPCredentialInput"];
            };
        };
        responses: {
            /** @description Created or updated credential view (header names only). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPCredentialView"];
                };
            };
            /** @description Invalid name or headers. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removeMcpCredential: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Credential removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPCredentialRemoval"];
                };
            };
            /** @description Name is invalid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Credential not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    startMcpOauth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MCPOAuthAuthorizeInput"];
            };
        };
        responses: {
            /** @description Authorize URL and public session fields. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPOAuthAuthorizeView"];
                };
            };
            /** @description Invalid endpoints, client_id, or redirect_uri. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    completeMcpOauth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MCPOAuthCompleteInput"];
            };
        };
        responses: {
            /** @description Credential view after token upsert (header names only). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPCredentialView"];
                };
            };
            /** @description Invalid callback, exchange failure, or credential name. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Pending OAuth session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    refreshMcpOauth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    credential: string;
                };
            };
        };
        responses: {
            /** @description Credential view after refresh (header names only). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MCPCredentialView"];
                };
            };
            /** @description Invalid credential or refresh exchange failure. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Refresh metadata not found for the credential. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    clearMcpOauthRefresh: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    credential: string;
                };
            };
        };
        responses: {
            /** @description Refresh metadata cleared (or already absent). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        cleared: string;
                    };
                };
            };
            /** @description Invalid credential name. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listConfiguredMcpServers: {
        parameters: {
            query?: {
                /** @description Absolute or resolvable workspace directory. When set, project-scope and imported servers are included; `project_path` and `import_paths` are reported. */
                directory?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configured MCP servers (user, optional project, and optional project-import scopes). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfiguredMCPCatalog"];
                };
            };
        };
    };
    upsertConfiguredMcpServer: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConfiguredMCPServerInput"];
            };
        };
        responses: {
            /** @description Created or updated configured MCP server (secrets omitted). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfiguredMCPServerView"];
                };
            };
            /** @description Invalid name, transport, command, URL, headers, scope, or directory. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removeConfiguredMcpServer: {
        parameters: {
            query?: {
                scope?: "user" | "project";
                /** @description Required when scope is project. */
                directory?: string;
            };
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Server removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfiguredMCPRemoval"];
                };
            };
            /** @description Name, scope, or directory is invalid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Configured MCP server not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    patchConfiguredMcpServer: {
        parameters: {
            query?: {
                scope?: "user" | "project";
                /** @description Required when scope is project. */
                directory?: string;
            };
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConfiguredMCPEnableInput"];
            };
        };
        responses: {
            /** @description Updated configured MCP server view. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConfiguredMCPServerView"];
                };
            };
            /** @description Invalid name, body, scope, or directory. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Configured MCP server not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listPluginAgents: {
        parameters: {
            query?: {
                /** @description Optional project directory used to evaluate plugin link scopes. */
                directory?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Scoped plugin agents. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginAgentCatalog"];
                };
            };
            /** @description Unable to list plugin agents. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listPluginComponents: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Component overrides (disabled entries and restored enabled removals). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginComponentCatalog"];
                };
            };
        };
    };
    patchPluginComponent: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PluginComponentToggleInput"];
            };
        };
        responses: {
            /** @description Updated component view. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginComponentView"];
                };
            };
            /** @description Invalid plugin, kind, name, or body. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listPluginLinks: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Managed plugin links and non-fatal diagnostics. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLinkCatalog"];
                };
            };
            /** @description Plugin directory could not be read. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    addPluginLink: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PluginLinkInput"];
            };
        };
        responses: {
            /** @description Created or existing managed plugin link. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLink"];
                };
            };
            /** @description Invalid path, package, or conflicting entry. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removePluginLink: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Link removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLinkRemoval"];
                };
            };
            /** @description Name is invalid or the entry is not a managed link. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Link not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    updatePluginLinkScope: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                name: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PluginLinkScopeInput"];
            };
        };
        responses: {
            /** @description Updated managed plugin link. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLink"];
                };
            };
            /** @description Invalid scope configuration or social-visibility constraint violation. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Plugin link not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listPluginLibrary: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Library catalog entries. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LibraryCatalogView"];
                };
            };
            /** @description Catalog not configured or unreadable. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    installPluginLibraryEntry: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["LibraryInstallInput"];
            };
        };
        responses: {
            /** @description Installed plugin link. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLink"];
                };
            };
            /** @description Entry not installable, opt-in or acknowledgement missing, or package invalid. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Library entry not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removePluginLibraryEntry: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Link removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginLinkRemoval"];
                };
            };
            /** @description Link not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listDiscoveredSkills: {
        parameters: {
            query?: {
                /** @description Optional project directory used for ancestor skill-root traversal; when omitted, no server working directory fallback is applied. */
                directory?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Discovered standalone skills, scanned roots, and diagnostics. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SkillsCatalog"];
                };
            };
        };
    };
    listSessions: {
        parameters: {
            query?: {
                /** @description Filter sessions by session_kind (workspace by default, veasel_assistant, or all). */
                kind?: "workspace" | "veasel_assistant" | "all";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Stored sessions, newest first. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"][];
                };
            };
            /** @description Invalid kind query parameter. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateSession"];
            };
        };
        responses: {
            /** @description Session and session.created event were stored atomically. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description Invalid JSON or request fields. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session details. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    deleteSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted session id. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        deleted: string;
                    };
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to delete session. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    updateSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateSession"];
            };
        };
        responses: {
            /** @description Updated session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description Invalid JSON, title, preference values, or missing expected_prefs_version. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description prefs_version_conflict or session_busy; the body carries the current session. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionPreferencesConflict"];
                };
            };
        };
    };
    listCliProviders: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Registry-ordered installed-CLI provider statuses. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProviderCliStatus"][];
                };
            };
        };
    };
    getUsage: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Global token usage summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GlobalUsageSummary"];
                };
            };
            /** @description Unable to read usage summary. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listGlobalOperations: {
        parameters: {
            query?: {
                limit?: number;
                /** @description Operation id returned as next_before by the preceding page. */
                before?: string;
                /** @description Case-insensitive substring over operation id, status, provider, model, error, and session title; maximum 160 characters. */
                search?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Bounded global operation history page. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GlobalSessionOperationsPage"];
                };
            };
            /** @description Invalid limit/cursor or cursor no longer retained. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to list global operations. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listLatestSessionOperations: {
        parameters: {
            query?: {
                limit?: number;
                /** @description Operation id returned as next_before by the preceding page. */
                before?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Bounded page of the latest operation for each session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GlobalSessionOperationsPage"];
                };
            };
            /** @description Invalid limit/cursor or cursor no longer retained. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to list latest session operations. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    forkSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Forked session. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description Invalid fork request or veasel_assistant sessions cannot be forked. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to fork session. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createSessionHandoff: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["SessionHandoffCreateInput"];
            };
        };
        responses: {
            /** @description Linked handoff session created and seeded. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionHandoffCreateResponse"];
                };
            };
            /** @description Invalid handoff request body. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to create handoff session. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionUsage: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session token usage summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionUsageSummary"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionAgentBudget: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cumulative agent token budget and actual-usage provenance. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgentTokenBudgetSummary"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionSubagents: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Child agent runs for the session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubagentRun"][];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createSessionSubagent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SubagentCreateInput"];
            };
        };
        responses: {
            /** @description Child agent run accepted. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubagentRun"];
                };
            };
            /** @description Invalid request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Child task could not be delegated. */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Child agent capacity or limit reached. */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionSubagent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The child agent run. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubagentRun"];
                };
            };
            /** @description Invalid request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    cancelSessionSubagent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The cancelled child agent run. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubagentRun"];
                };
            };
            /** @description Invalid request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    integrateSessionSubagent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Integration proposals and conflicts. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SubagentIntegrationResponse"];
                };
            };
            /** @description Invalid request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Child run is not in a terminal state or is not an implementer run. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionTeamwork: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Teamwork runs and optional active snapshot. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkListResponse"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createSessionTeamwork: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TeamworkCreateInput"];
            };
        };
        responses: {
            /** @description Idempotent replay of an existing teamwork run. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Teamwork run accepted and started. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Invalid teamwork request payload. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Requested execution policy is forbidden by server configuration. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active teamwork run conflict or request_id parameter mismatch. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Model provider target is unconfigured or unavailable. */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionTeamwork: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                team_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Teamwork run snapshot. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Invalid teamwork UUID. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or teamwork run not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    answerSessionTeamworkInterview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                team_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TeamworkInterviewInput"];
            };
        };
        responses: {
            /** @description Interview answers recorded and brief ready to launch. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Next interview round or team planning launched asynchronously. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Invalid interview payload or empty answers. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or teamwork run not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Run is not interviewing or questions are still being generated. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    cancelSessionTeamwork: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                team_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Teamwork run was already in a terminal state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Cancellation requested or applied. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkRunSnapshot"];
                };
            };
            /** @description Invalid teamwork UUID. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or teamwork run not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    integrateSessionTeamwork: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                team_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Integration proposals and conflicts per implementer member. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TeamworkIntegrateResponse"];
                };
            };
            /** @description Invalid teamwork UUID. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or teamwork run not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Teamwork run is not yet in a terminal state. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionContextHandoffs: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Retained context handoffs for the session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ContextHandoffArtifact"][];
                };
            };
            /** @description Not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionCliApprovals: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pending CLI tool approvals. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CliToolApproval"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    approveSessionCliApproval: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                approval_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The decided approval. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CliToolApproval"];
                };
            };
            /** @description Session or approval not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Approval already decided or expired. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    rejectSessionCliApproval: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                approval_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The decided approval. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CliToolApproval"];
                };
            };
            /** @description Session or approval not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Approval already decided or expired. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionMessages: {
        parameters: {
            query?: {
                /** @description Positive message ID; return messages with lower IDs. */
                before?: number;
                /** @description Page size, default 100. */
                limit?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session chat history. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChatTurn"][];
                };
            };
            /** @description Invalid cursor or page size. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    sendSessionMessage: {
        parameters: {
            query?: never;
            header?: {
                /** @description Caller-generated UUID used by the session cancellation endpoint. Reusing an active ID returns 409. */
                "X-Veasel-Operation-ID"?: string;
                /** @description Use respond-async (case-insensitive per RFC 7240) to return an operation ID immediately. Follow its terminal event or query /v1/sessions/{id}/operations/{operation_id}. Omit to wait for a ChatExchange response. */
                Prefer?: string;
            };
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SendMessage"];
            };
        };
        responses: {
            /** @description Persisted exchange and the provider/model that answered it. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChatExchange"];
                };
            };
            /** @description The turn is persisted as queued with its request payload before the response. Query the session operation resource, list operations, or follow session.turn_queued / session.turn_started / session.turn_completed. Queued jobs resume after restart. Running or cancelling work is classified uncertain and is never replayed. */
            202: {
                headers: {
                    /** @description Confirms that respond-async was applied. */
                    "Preference-Applied"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionTurnAccepted"];
                };
            };
            /** @description Invalid or oversized message. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The active turn was cancelled or the operation identifier is already in use. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Configured model provider request failed. */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Provider is not configured or all provider slots are occupied; retry after one second when Retry-After is present. */
            503: {
                headers: {
                    /** @description Seconds to wait before retrying an overloaded provider request. */
                    "Retry-After"?: number;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The two-minute turn deadline expired. */
            504: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getAssistantSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Global assistant session, recent messages, and live Veasel state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantSessionResponse"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to load assistant session. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    resetAssistantSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Fresh assistant session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantResetResponse"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active assistant turn is queued, running, or cancelling. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to reset assistant session. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    sendAssistantMessage: {
        parameters: {
            query?: never;
            header?: {
                /** @description Optional caller-generated UUID for cancellation. */
                "X-Veasel-Operation-ID"?: string;
                /** @description Use respond-async to return 202 immediately with an operation_id. */
                Prefer?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SendMessage"];
            };
        };
        responses: {
            /** @description Persisted exchange from synchronous model turn or deterministic slash command. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ChatExchange"];
                };
            };
            /** @description Turn queued for asynchronous execution. */
            202: {
                headers: {
                    "Preference-Applied"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionTurnAccepted"];
                };
            };
            /** @description Invalid or oversized message. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Execution policy forbids the requested mode. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Operation cancelled or operation ID already in use. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Model provider request failed. */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Provider not configured or busy. */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Turn deadline exceeded. */
            504: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getAssistantState: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Live Veasel assistant state snapshot. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantStateResponse"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    syncAssistantManifest: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Manifest synced successfully. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantManifestSyncResponse"];
                };
            };
            /** @description Authentication is required. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Unable to write manifest file. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    executeAssistantTool: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AssistantToolExecuteInput"];
            };
        };
        responses: {
            /** @description Tool execution output. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AssistantToolExecuteResponse"];
                };
            };
            /** @description Invalid or unknown assistant tool request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Write tool disabled in plan mode or invalid session_kind. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionHistoryEvents: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Retained session history markers and outcomes. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionHistoryEvent"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionOperations: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session operations in creation order. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionOperation"][];
                };
            };
            /** @description Session was not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionOperation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Current operation status and safe terminal metadata. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionOperation"];
                };
            };
            /** @description Session or operation was not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    cancelSessionTurn: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cancellation was signaled. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        operation_id: string;
                        /** @enum {string} */
                        status: "cancelling" | "completed" | "cancelled" | "failed" | "uncertain";
                    };
                };
            };
            /** @description Session or active operation not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionOperationResult: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                operation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Completed assistant result. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionOperationResult"];
                };
            };
            /** @description Session operation was not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Operation has not completed. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    cancelChatCompletion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operation_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cancellation was signaled. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uuid */
                        operation_id: string;
                        /** @constant */
                        status: "cancelling";
                    };
                };
            };
            /** @description Active operation not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionSkills: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Active skill identifiers. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionPluginSkill"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    setSessionSkill: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetSessionPluginSkill"];
            };
        };
        responses: {
            /** @description Updated active skill identifiers. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionPluginSkill"][];
                };
            };
            /** @description Invalid request or skill instructions cannot be safely loaded. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or plugin skill not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    invokeSessionSkill: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    plugin_name: string;
                    skill_name: string;
                };
            };
        };
        responses: {
            /** @description Queued one-shot invoke and current pending queue. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        plugin_name: string;
                        skill_name: string;
                        pending: components["schemas"]["SessionPluginSkill"][];
                    };
                };
            };
            /** @description Invalid request or skill instructions cannot be safely loaded. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or plugin skill not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Pending one-shot invoke queue is full. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionMCPServers: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Trusted MCP server identifiers. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionPluginMCPServer"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    setSessionMCPServerTrust: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SetSessionPluginMCPServer"];
            };
        };
        responses: {
            /** @description Updated trusted MCP server identifiers. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listMcpToolCallApprovals: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Durable MCP tool call history. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginMCPToolCallSummary"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    inspectMcpToolCallApproval: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Exact tool arguments and durable call state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginMCPToolCallApproval"];
                };
            };
            /** @description Session or call not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    approveMcpToolCall: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The waiting call is approved and may begin. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginMCPToolCallApproval"];
                };
            };
            /** @description Session or call not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Call has not been inspected or is no longer pending. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    rejectMcpToolCall: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                call_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The call is rejected and will not reach its MCP server. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PluginMCPToolCallApproval"];
                };
            };
            /** @description Invalid request or unsupported MCP transport. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or MCP server not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Call is no longer pending. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionPluginMCPServer"][];
                };
            };
        };
    };
    listWorkspaceFiles: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sorted relative workspace paths; truncated is true if any configured listing limit was reached. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceFileList"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    readWorkspaceFile: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceFileInput"];
            };
        };
        responses: {
            /** @description Relative file path and UTF-8 text content. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceFileContent"];
                };
            };
            /** @description Invalid, oversized, binary, or out-of-root path. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    searchWorkspace: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceSearchInput"];
            };
        };
        responses: {
            /** @description Matching paths, one-based line numbers, and bounded line excerpts. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceSearchResult"];
                };
            };
            /** @description Invalid or oversized search query. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSessionGitDiff: {
        parameters: {
            query: {
                path: string;
                staged?: string;
                /** @description Compare scope (working or merge-base). */
                scope?: "working" | "merge-base";
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Unified diff for session workspace path. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceGitDiff"];
                };
            };
        };
    };
    listSessionGitWorktrees: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Discovered worktrees (capped). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceGitWorktreeCatalog"];
                };
            };
            /** @description Workspace is not a readable git checkout. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    addSessionGitWorktree: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceGitWorktreeAddInput"];
            };
        };
        responses: {
            /** @description Created worktree metadata. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceGitWorktree"];
                };
            };
            /** @description Invalid path/branch, git unavailable, lock held, or git failed. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    removeSessionGitWorktree: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceGitWorktreeRemoveInput"];
            };
        };
        responses: {
            /** @description Worktree removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceGitWorktreeRemoval"];
                };
            };
            /** @description Invalid path, lock held, or git failed. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or linked worktree not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    patchSessionGitWorktree: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceGitWorktreeLockInput"];
            };
        };
        responses: {
            /** @description Updated worktree metadata after lock or unlock. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceGitWorktree"];
                };
            };
            /** @description Invalid path/reason, lock held, or git failed. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or worktree not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getWorkspaceRepositoryMap: {
        parameters: {
            query?: {
                /** @description Optional UTF-8 ranking hint (paths or identifiers). Bounded to the workspace search query size. */
                hint?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Measured repository map text and ranking metadata. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceRepositoryMapResponse"];
                };
            };
            /** @description Hint exceeds the size limit. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The workspace could not be scanned. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listWorkspaceEdits: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recent review proposals. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditSummary"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    proposeWorkspaceEdit: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorkspaceEditInput"];
            };
        };
        responses: {
            /** @description Diff saved for explicit user review. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditProposal"];
                };
            };
            /** @description Invalid path, text, or proposal. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The session has reached its pending proposal limit. */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getWorkspaceEdit: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Diff and durable proposal state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditProposal"];
                };
            };
            /** @description Session or proposal not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    approveWorkspaceEdit: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The approved file edit was applied and recorded. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditAction"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Proposal has not been reviewed or is no longer pending, or the file changed or became unsafe since review. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The write outcome is uncertain. Inspect the workspace before proceeding. */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    rejectWorkspaceEdit: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                edit_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The proposal was rejected. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditAction"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Proposal is not pending. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listShellCommandProposals: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recent command proposals. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShellCommand"][];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    reviewShellCommandProposal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Exact command awaiting approval or its persisted outcome. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShellCommand"];
                };
            };
            /** @description Session or proposal not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    approveShellCommandProposal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Command outcome and bounded output. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShellCommand"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Proposal has not been reviewed or is no longer pending. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The bounded command execution capacity is full. */
            429: {
                headers: {
                    "Retry-After"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    rejectShellCommandProposal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                command_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The command was rejected. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorkspaceEditAction"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Proposal is not pending. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createChatCompletion: {
        parameters: {
            query?: never;
            header?: {
                /** @description Caller-generated UUID used by the direct completion cancellation endpoint. Reusing an active ID returns 409. */
                "X-Veasel-Operation-ID"?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CompletionInput"];
            };
        };
        responses: {
            /** @description Completed model response. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CompletionOutput"];
                };
            };
            /** @description Invalid or oversized request. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The active turn was cancelled or the operation identifier is already in use. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Configured model provider request failed. */
            502: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Provider is not configured or all provider slots are occupied; retry after one second when Retry-After is present. */
            503: {
                headers: {
                    /** @description Seconds to wait before retrying an overloaded provider request. */
                    "Retry-After"?: number;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description The two-minute turn deadline expired. */
            504: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    streamEvents: {
        parameters: {
            query?: never;
            header?: {
                /** @description Digit-only non-negative event ID cursor (no sign, spaces, or leading zeros except `0`); defaults to `0` when omitted. */
                "Last-Event-ID"?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Server-sent event stream using event IDs as resumable cursors. Each event data field is a JSON Event object; assistant.delta carries operation_id and delta, session.turn_started announces a durable operation, session.compaction reports measured request-payload compaction, session.repository_map reports an injected extractive workspace map, and session.turn_completed carries its final status. Quiet streams also emit heartbeat events (`event: heartbeat`, `data: {}`) about every 15 seconds. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/event-stream": string;
                };
            };
            /** @description Last-Event-ID is not a digit-only non-negative integer. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listStudios: {
        parameters: {
            query?: {
                workspace?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Built-in and custom studio profiles with readiness state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        workspace?: string;
                        studios: components["schemas"]["StudioProfile"][];
                    };
                };
            };
        };
    };
    createStudio: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Created custom studio profile. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        studio: components["schemas"]["StudioProfile"];
                    };
                };
            };
        };
    };
    getStudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Studio profile details. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteStudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted custom studio profile. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    patchStudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated studio profile (live zero-restart, emits studio.updated SSE event). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getStudioDoctor: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Host and HorneroOS diagnostic report for the studio. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StudioDoctorReport"];
                };
            };
        };
    };
    setupStudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Guided studio setup plan or applied result. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StudioSetupResult"];
                };
            };
        };
    };
    uninstallStudio: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Non-destructive studio disable and managed MCP cleanup (preserves user data). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listPeople: {
        parameters: {
            query?: {
                workspace?: string;
                directory?: string;
                include_archived?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Durable people in the workspace. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        people: components["schemas"]["Person"][];
                    };
                };
            };
        };
    };
    createPerson: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    directory?: string;
                    confirm_bypass?: boolean;
                    person?: components["schemas"]["Person"];
                };
            };
        };
        responses: {
            /** @description Created person record. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        person: components["schemas"]["Person"];
                    };
                };
            };
        };
    };
    getPeopleBindings: {
        parameters: {
            query?: {
                workspace?: string;
                directory?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Role and studio bindings from people/bindings.yaml. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putPeopleBindings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PersonBindings"];
            };
        };
        responses: {
            /** @description Updated people/bindings.yaml. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    previewMunderImport: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Reviewed one-way Munder import preview. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    applyMunderImport: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Imported person record with review_required=true and auto_spawn=false. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listPersonSessions: {
        parameters: {
            query?: {
                workspace?: string;
                person_id?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Truthful local person runtime sessions. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        sessions: components["schemas"]["PersonSession"][];
                    };
                };
            };
        };
    };
    createPersonSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Recorded person runtime session. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        session: components["schemas"]["PersonSession"];
                    };
                };
            };
        };
    };
    updatePersonSessionStatus: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated person runtime session status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    stopPersonSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Stopped person runtime session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getPerson: {
        parameters: {
            query?: {
                workspace?: string;
                directory?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Single durable person definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        person: components["schemas"]["Person"];
                    };
                };
            };
        };
    };
    updatePerson: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    directory?: string;
                    confirm_bypass?: boolean;
                    person?: components["schemas"]["Person"];
                };
            };
        };
        responses: {
            /** @description Updated durable person definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        person: components["schemas"]["Person"];
                    };
                };
            };
        };
    };
    archivePerson: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Archived person definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        person: components["schemas"]["Person"];
                    };
                };
            };
        };
    };
    restorePerson: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Restored archived person definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        ok: boolean;
                        person: components["schemas"]["Person"];
                    };
                };
            };
        };
    };
    startPersonSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["PersonStartRequest"];
            };
        };
        responses: {
            /** @description Registered live person runtime session bound to an explicit canonical Veasel session. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PersonStartResponse"];
                };
            };
            /** @description Invalid person session launch preferences. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Selected provider or permission mode is unavailable or unsupported. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listIntents: {
        parameters: {
            query?: {
                workspace?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Persistent intents ordered by priority descending. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createIntent: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Created persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    parseIntentDiff: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Fail-closed preview diff for a natural-language intent mutation. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Single persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    patchIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated persistent intent (fail-closed against invariant weakening). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    pauseIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Paused persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    resumeIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Resumed persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    reprioritizeIntent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Reprioritized persistent intent. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    applyIntentDiff: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Applied validated intent diff. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listCreativeProjects: {
        parameters: {
            query?: {
                root?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Creative projects discovered under root. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createCreativeProject: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Initialized schema v2 creative project manifest. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getCreativeProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Creative project manifest (auto-migrated from v1 if needed). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    patchCreativeProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated mutable creative project fields (immutable sources[] protected). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    ingestCreativeSource: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Verified and recorded immutable SHA-256 creative source file. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    startCreativeRender: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Enqueued durable render job after disk-space and lock checks. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getCreativeRenderJob: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                job_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Creative render job state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    cancelCreativeRenderJob: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                job_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cancelled creative render job and its process group. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    runCreativeQa: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Creative render output QA verification summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    streamCreativeMedia: {
        parameters: {
            query: {
                path: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Full media stream within project confinement. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Byte-range media slice for scrubbing. */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    searchCreativeAssets: {
        parameters: {
            query?: {
                q?: string;
                rights?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description FTS5-indexed creative assets. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    scanCreativeAssets: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Bounded non-recursive asset index scan summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSocialAdapters: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Registered Tier 1 and Tier 2 social platform adapters. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSocialAccounts: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configured social accounts. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    upsertSocialAccount: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Saved social account (auto_reply_enabled hard-clamped false). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    verifySocialAccount: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Live identity verification or Unverified / Draft-Only status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    pauseSocialAccount: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Paused or resumed social account. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    estimateSocialCost: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Pre-flight X Pay-Per-Use / API cost estimate with URL cost warnings. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SocialCostEstimate"];
                };
            };
        };
    };
    listSocialBrands: {
        parameters: {
            query?: {
                workspace?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Brand voice profiles under workspace/brands/*.yaml. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putSocialBrand: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SocialBrandProfile"];
            };
        };
        responses: {
            /** @description Saved brand voice YAML profile. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    lintSocialBrandCopy: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Deterministic brand voice and private-repo leakage lint report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SocialBrandLintResult"];
                };
            };
        };
    };
    recordSocialBrandFeedback: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Recorded human preference / rejection example into the brand profile. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getSocialStatus: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Global social pause state and pending review queue counts. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    pauseSocialGlobal: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Activated global social kill-switch pause. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    resumeSocialGlobal: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cleared global social kill-switch pause. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSocialCampaigns: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Social campaigns in Review Inbox and publish pipeline. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Created social campaign draft after brand & source lint checks. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createSocialCampaignFromCreative: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Created social campaign linked to a creative project artifact. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    submitSocialCampaignReview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Moved campaign to review_pending. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    approveSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Approved campaign with human reviewer record. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    scheduleSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Scheduled approved campaign. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    publishSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Published or draft-only previewed campaign (blocked if global/account paused). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    cancelSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Atomically cancelled campaign or marked uncertain if publish already in flight. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    reconcileSocialCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Reconciled an uncertain social campaign using explicit publish receipt or failure. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSocialMetrics: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recorded direct_api and estimate social metrics. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    recordSocialMetric: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SocialMetricEntry"];
            };
        };
        responses: {
            /** @description Recorded metric entry. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSocialExperiments: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Social A/B experiments. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createSocialExperiment: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SocialExperiment"];
            };
        };
        responses: {
            /** @description Saved social A/B experiment. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listLoops: {
        parameters: {
            query?: {
                workspace?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Continuous bounded loops in SQLite runtime state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    upsertLoop: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ContinuousLoopSpec"];
            };
        };
        responses: {
            /** @description Registered continuous bounded loop. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    tickLoop: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Executed or deferred one loop step with lease fencing and time-skew safety. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    pauseLoop: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Paused continuous loop. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    resumeLoop: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Resumed continuous loop. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getLoopLease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Current workspace atomic lease.json fencing state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["LoopLeaseState"];
                };
            };
        };
    };
    listProjects: {
        parameters: {
            query?: {
                workspace?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Universal projects reconciled from workspace and SQLite (backward-compatible ProjectListResponse). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectListResponse"];
                };
            };
        };
    };
    createProject: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UniversalProject"];
            };
        };
        responses: {
            /** @description Created universal project. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    syncProjects: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Reconciled workspace projects.yaml and projects/*.json. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Universal project details. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted universal project. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    patchProject: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated universal project. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectGitStatus: {
        parameters: {
            query?: {
                workspace?: string;
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Working tree status for project repository. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectGitStatusResponse"];
                };
            };
        };
    };
    getProjectGitDiff: {
        parameters: {
            query: {
                workspace?: string;
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
                path: string;
                staged?: string;
                /** @description Compare scope (working or merge-base). */
                scope?: "working" | "merge-base";
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Unified diff for project repository file. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProjectGitDiffResponse"];
                };
            };
        };
    };
    stageProjectGitPaths: {
        parameters: {
            query?: {
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    repo?: string;
                    paths: string[];
                };
            };
        };
        responses: {
            /** @description Staged paths and returned updated Git status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    unstageProjectGitPaths: {
        parameters: {
            query?: {
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    repo?: string;
                    paths: string[];
                };
            };
        };
        responses: {
            /** @description Unstaged paths and returned updated Git status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectGitLog: {
        parameters: {
            query?: {
                workspace?: string;
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
                limit?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recent commits for project repository. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectGitShow: {
        parameters: {
            query: {
                workspace?: string;
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
                hash: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Commit patch details. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    stageProjectGitHunk: {
        parameters: {
            query?: {
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    repo?: string;
                    path: string;
                    staged: boolean;
                    hunk: number;
                };
            };
        };
        responses: {
            /** @description Staged/unstaged specific hunk and returned updated Git status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    commitProjectGit: {
        parameters: {
            query?: {
                /** @description Optional repository name or directory basename within a multi-repo project. */
                repo?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    workspace?: string;
                    repo?: string;
                    message: string;
                };
            };
        };
        responses: {
            /** @description Created Git commit and returned updated Git status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listProjectArtifacts: {
        parameters: {
            query?: {
                kind?: string;
                q?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Multidisciplinary artifacts registered to the project (FTS5 searchable). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createProjectArtifact: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ArtifactRecord"];
            };
        };
        responses: {
            /** @description Registered project artifact. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    streamProjectArtifactMedia: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                aid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Full artifact media stream. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Partial byte-range artifact stream. */
            206: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    promoteEphemeralPerson: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Promoted ephemeral specialist into durable workspace people/<id>.json. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Person slug collision. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    acceptNonGitGoalTaskArtifact: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                task_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Accepted non-git goal deliverable via SHA-256 artifact digest and domain receipt. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listAttentionItems: {
        parameters: {
            query?: {
                project_id?: string;
                kind?: string;
                status?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Unified attention and approval inbox across all domains. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    decideAttentionItem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Atomically delegated decision and emitted attention.updated SSE event. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Stale expected_revision_hash conflict. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    estimateYouTubeQuota: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Pre-flight YouTube Data API v3 daily quota calculation (10k/day, 1,600 video insert). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getYouTubeAccountDiagnostics: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description YouTube OAuth and unverified-app visibility diagnostic. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    uploadYouTubeCampaign: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Advanced resumable YouTube upload with per-step checkpoints and TOCTOU verification. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    ingestYouTubeComments: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Ingested YouTube comments into untrusted feedback triage. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listFeedback: {
        parameters: {
            query?: {
                project_id?: string;
                status?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Triaged community feedback items. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    ingestFeedback: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Sanitized, wrapped, classified, and deduplicated pending_review proposal. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getFeedback: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Feedback item and end-to-end traceability links. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    decideFeedbackProposal: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Approved or rejected feedback proposal. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    draftFeedbackFollowup: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Generated brand-linted review_pending follow-up social draft. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listOrganizations: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description List organizations visible to the caller. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createOrganization: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization created with initial owner member and token. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getOrganization: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization record. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateOrganization: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Updated organization record. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listOrgMembers: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization members. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createOrgMember: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Member added. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteOrgMember: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                uid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Member removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateOrgMember: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                uid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Member updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listOrgTeams: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization teams. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createOrgTeam: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Team created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    addOrgTeamMember: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                tid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Team member added. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    removeOrgTeamMember: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                tid: string;
                uid: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Team member removed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listOrgInvites: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization invites. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createOrgInvite: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Invite created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    acceptOrgInvite: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                code: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Invite accepted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    revokeOrgInvite: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                inv_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Invite revoked. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listOrgSecrets: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sealed secret metadata list (never plaintext). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    putOrgSecret: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sealed secret stored with AES-256-GCM. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteOrgSecret: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                secret_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Sealed secret deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSharedFleets: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Shared fleets visible to caller. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Shared fleet created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Shared fleet record. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Shared fleet deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Updated shared fleet. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    shareFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Fleet visibility and team access updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    launchSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Fleet launched locally or queued for remote runner node. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    exportSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Portable veasel.fleet.json v1 bundle. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PortableFleetBundle"];
                };
            };
        };
    };
    importSharedFleet: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Shared fleet imported from veasel.fleet.json bundle. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectSharing: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project sharing policy and ACLs. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateProjectSharing: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project sharing updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listRunnerNodes: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Runner nodes in organization. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    registerRunnerNode: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Runner node registered with one-time vs_node_ token. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getSelfRunnerNode: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Authenticated runner node record. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    drainRunnerNode: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Runner node transitioned to draining. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteRunnerNode: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Runner node deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    heartbeatRunnerNode: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Heartbeat recorded. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    claimRunnerLease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Atomic lease claim response. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    progressRunnerLease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                lease_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Lease heartbeat and progress extended. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    completeRunnerLease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                lease_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Lease completed or failed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listEnterpriseAudit: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Organization enterprise audit log entries. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listAutopilots: {
        parameters: {
            query?: {
                project_id?: string;
                trigger_kind?: string;
                enabled?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Registered autopilots (cron */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AutopilotCreateInput"];
            };
        };
        responses: {
            /** @description Autopilot created along with one-time webhook_signing_key if webhook-enabled. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Autopilot definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AutopilotDefinition"];
                };
            };
            /** @description Autopilot not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": Record<string, never>;
            };
        };
        responses: {
            /** @description Updated autopilot definition. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Autopilot not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Autopilot deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Autopilot not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    triggerAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    trigger_source?: string;
                    payload?: string;
                    session_id?: string;
                };
            };
        };
        responses: {
            /** @description Autopilot execution result. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Autopilot not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Hourly rate limit exceeded. */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    webhookAutopilot: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Webhook processed (executed or filtered). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Missing or invalid X-Veasel-Signature-256 signature. */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Webhook payload exceeds maximum allowed size. */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Hourly rate limit exceeded. */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAutopilotNextRuns: {
        parameters: {
            query?: {
                count?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Next scheduled UTC/IANA-timezone fire timestamps and deterministic jitter. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listAutopilotRuns: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recent autopilot runs. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    replayAutopilotRun: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                run_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Replayed historical autopilot payload. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    rotateAutopilotSecret: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description New one-time HMAC webhook signing secret generated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listGovernanceBudgets: {
        parameters: {
            query?: {
                scope_kind?: string;
                scope_id?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Hierarchical budget and circuit-breaker policies. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateGovernanceBudget: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BudgetPolicyInput"];
            };
        };
        responses: {
            /** @description Budget policy updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createGovernanceBudget: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["BudgetPolicyInput"];
            };
        };
        responses: {
            /** @description Budget policy created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteGovernanceBudget: {
        parameters: {
            query?: {
                id?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Budget policy deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listGovernanceBreakers: {
        parameters: {
            query?: {
                session_id?: string;
                include_resolved?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Circuit breaker trip events. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    resolveGovernanceBreaker: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Circuit breaker event marked resolved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listBoardIssues: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Agent Ops Kanban board issues. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createBoardIssue: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Agent Ops Kanban issue created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getBoardIssue: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Issue detail and comments. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteBoardIssue: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Issue deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateBoardIssue: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Issue updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    transitionBoardIssue: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Issue column transition recorded (including QA rejection loop-backs). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listBoardIssueComments: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Issue comments. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createBoardIssueComment: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Comment created with optional @mention trigger matching. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    markBoardIssueCommentRead: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                comment_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Comment marked read. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    previewBoardIssueTrigger: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Dry-run preview of @mention/autopilot trigger matches for a draft comment. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    scheduleBoardIssueWakeup: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Wakeup scheduled. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listDueBoardWakeups: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Due issue wakeups. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getBoardWorkflow: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project Ops Board workflow column configuration. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateBoardWorkflow: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                project_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project Ops Board workflow configuration saved. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getAnalyticsSummary: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Aggregated usage */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProviderCliQuotas: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Live CLI provider quota and rate-limit snapshots. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSandboxProviders: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Detected OS-native and container sandbox providers on this host. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listActivity: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Unified steering and execution activity feed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listSessionSteerMessages: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Queued/applied mid-run steer directives for session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    enqueueSessionSteerMessage: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Mid-run steer directive queued (queue_after_turn */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectConfig: {
        parameters: {
            query: {
                path: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Inspect repository .veasel/project.json config and SHA-256 trust status. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    trustProjectConfig: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Trust or revoke SHA-256 pinned .veasel/project.json hooks/config. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listProjectActivity: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project-scoped activity feed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    getProjectGitGraph: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Multi-lane git commit DAG for project. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    pushProjectGitBranch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Git branch pushed via explicit operator action. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createProjectGitPr: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Pull request created via gh CLI. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    listProjectMemories: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memories list. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    createProjectMemory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memory created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    searchProjectMemories: {
        parameters: {
            query?: {
                q?: string;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memory FTS/keyword search results. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateProjectMemory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                memory_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memory updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    deleteProjectMemory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                memory_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memory deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    updateProjectMemorySettings: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Project memory retention/sync settings updated. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    compactSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["SessionCompactInput"];
            };
        };
        responses: {
            /** @description Compaction measurement and summary result. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionCompactionResponse"];
                };
            };
            /** @description Invalid compaction parameters. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Forbidden under self-hosted access policy. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active session operation prevents compaction. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listSessionCheckpoints: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Recorded shadow checkpoints for the workspace. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShadowCheckpointListResponse"];
                };
            };
            /** @description Invalid limit or workspace unavailable. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Forbidden under self-hosted access policy. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createSessionCheckpoint: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ShadowCheckpointCreateInput"];
            };
        };
        responses: {
            /** @description Shadow checkpoint created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShadowCheckpointInfo"];
                };
            };
            /** @description Invalid label or workspace unavailable. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Forbidden under self-hosted access policy. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active session operation prevents checkpoint creation. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    pruneSessionCheckpoints: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["ShadowCheckpointPruneInput"];
            };
        };
        responses: {
            /** @description Prune result summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShadowCheckpointPruneResult"];
                };
            };
            /** @description Invalid keep count or workspace unavailable. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Forbidden under self-hosted access policy. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active session or workspace operation prevents pruning. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    restoreSessionCheckpoint: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
                cp_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Checkpoint restored with reversible safety checkpoint ID. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ShadowCheckpointRestoreResult"];
                };
            };
            /** @description Invalid checkpoint ID or workspace unavailable. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Forbidden under self-hosted access policy. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session or checkpoint not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Active session or workspace operation prevents restore. */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    reviewSessionGit: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["WorkspaceGitReviewInput"];
            };
        };
        responses: {
            /** @description Deterministic review findings report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReviewReport"];
                };
            };
            /** @description Invalid scope/ref, git unavailable, or blocked repository git config. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Access denied for requested directory or role. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getTriageReport: {
        parameters: {
            query?: {
                audience?: "all" | "individual" | "team" | "homelab";
                skip_cli_probes?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Redacted diagnostic triage report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TriageReport"];
                };
            };
            /** @description Invalid audience filter. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Owner or admin role required. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    inspectEvalTrajectory: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EvalInspectInput"];
            };
        };
        responses: {
            /** @description Parsed ATIF trajectory summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EvalTraceSummary"];
                };
            };
            /** @description Invalid ATIF payload or path parameters. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Workspace access denied or symlink/traversal rejected. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session, project, or trace file not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Input exceeds the 16 MiB limit. */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    gradeEvalTrajectory: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EvalGradeInput"];
            };
        };
        responses: {
            /** @description Deterministic grading report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EvalGradeReport"];
                };
            };
            /** @description Invalid trajectory, suite, or policy input. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Workspace access denied or symlink/traversal rejected. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session, project, trace, or suite file not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Input exceeds the 16 MiB limit. */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    scoreEvalTrials: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EvalScoreInput"];
            };
        };
        responses: {
            /** @description Eval score and gate report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EvalScoreReport"];
                };
            };
            /** @description Invalid score input or suite. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Workspace access denied or symlink/traversal rejected. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session, project, or input file not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Input exceeds the 16 MiB limit. */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    exportEvalTrajectory: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EvalExportInput"];
            };
        };
        responses: {
            /** @description Redacted OTLP GenAI JSON export payload. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EvalOtlpExportResponse"];
                };
            };
            /** @description Invalid ATIF payload or disallowed endpoint/output arguments. */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Workspace access denied or symlink/traversal rejected. */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Session, project, or trace file not found. */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description Input exceeds the 16 MiB limit. */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
}
