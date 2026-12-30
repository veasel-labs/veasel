import type {
  AgentsResponse,
  AnalyticsSummaryResponse,
  ArtifactListResponse,
  ArtifactRecord,
  ArtifactResponse,
  AttentionDecideInput,
  AttentionDecideResponse,
  AttentionListResponse,
  AuthRotationResponse,
  AutopilotNextRunsResponse,
  AutopilotRotateSecretResponse,
  BoardIssueCommentResponse,
  BoardIssueCommentsResponse,
  BoardIssueDeleteResponse,
  BoardIssuePatch,
  BoardIssueResponse,
  BoardIssuesResponse,
  BoardIssueTransitionInput,
  BoardIssueTransitionResponse,
  BoardProjectWorkflow,
  BoardTriggerPreviewInput,
  BoardTriggerPreviewResponse,
  BoardWakeupsResponse,
  BoardWorkflowResponse,
  BotGatewayDeleteResponse,
  BotGatewayInput,
  BotGatewayListResponse,
  BotGatewayResponse,
  BudgetPolicyInput,
  CompanyBlueprint,
  CompanyBlueprintImportResult,
  CompanyBlueprintTemplateResponse,
  CompanyBlueprintTemplatesResponse,
  ConfiguredMcpCatalog,
  ConfiguredMcpRemoval,
  ConfiguredMcpServerInput,
  ConfiguredMcpServerView,
  CreateBoardIssueCommentInput,
  CreateBoardIssueInput,
  EvalExportInput,
  EvalGradeInput,
  EvalGradeReport,
  EvalInspectInput,
  EvalOtlpExportResponse,
  EvalScoreInput,
  EvalScoreReport,
  EvalTraceSummary,
  ExtensionActivationResult,
  ExtensionCatalogWithHost,
  ExtensionCommandResult,
  ExtensionHostStatus,
  GoalAdmission,
  GoalAdmittedSummary,
  GoalNonGitAcceptanceRequest,
  GoalPreflightReport,
  GoalTaskAcceptanceRequest,
  GoalTaskDispatchResponse,
  GoalTaskReceiptProjection,
  GoalTaskStartRequest,
  GoalTasksProjection,
  GovernanceBreakerEventResponse,
  GovernanceBreakersResponse,
  GovernanceBudgetDeleteResponse,
  GovernanceBudgetResponse,
  GovernanceBudgetsResponse,
  ImportedUrlSkillResponse,
  McpCredentialCatalog,
  McpCredentialInput,
  McpCredentialRemoval,
  McpCredentialView,
  McpOAuthAuthorizeInput,
  McpOAuthAuthorizeView,
  McpOAuthCompleteInput,
  McpOAuthRefreshClearResult,
  McpRegistryParseResult,
  McpRegistryValidationResult,
  PeopleOrgChartResponse,
  PluginComponentCatalog,
  PluginComponentToggleInput,
  PluginComponentView,
  ProjectActivityPage,
  ProjectActivityQuery,
  ReviewReport,
  ScheduleBoardIssueWakeupInput,
  SessionCompactInput,
  SessionCompactionResponse,
  ShadowCheckpointCreateInput,
  ShadowCheckpointInfo,
  ShadowCheckpointListResponse,
  ShadowCheckpointPruneInput,
  ShadowCheckpointPruneResult,
  ShadowCheckpointRestoreResult,
  SkillUrlImportInput,
  TriageReport,
  WorkTask,
  WorkTaskClaimInput,
  WorkTaskCreateInput,
  WorkTaskGraph,
  WorkspaceGitReviewInput,
  WorkspaceWorktreesAdminResponse,
  ContinuousLoopRecord,
  CopilotProjectInstallResponse,
  CreativeAssetRecord,
  CreativeProjectManifest,
  CreativeQAReport,
  CreativeRenderJob,
  DiscoveredSkillsCatalog,
  FeedbackDecideResponse,
  FeedbackDetailResponse,
  FeedbackFollowupResponse,
  FeedbackListResponse,
  InstallPreviewResponse,
  InstallReceiptsResponse,
  IntentCreateInput,
  IntentDiffPreview,
  IntentPatchInput,
  Job,
  JobCreateRequest,
  JobRegistry,
  LibrarySkillsResponse,
  LoopAuditResponse,
  LoopCostResponse,
  LoopHistoryResponse,
  LoopListResponse,
  LoopStatusResponse,
  LoopTickOutcome,
  LoopWorkspaceLease,
  McpProvidersResponse,
  MemoryListResponse,
  MemoryReadResponse,
  MemorySearchResponse,
  MemoryWriteResponse,
  MessageResponse,
  MobileDeviceRevokeResponse,
  MobilePairCreateResponse,
  ModelCatalogInput,
  ModelCatalogView,
  ModelSettingsCliStatus,
  ModelSettingsInput,
  ModelSettingsView,
  ModelsResponse,
  MunderImportPreviewResponse,
  PairedDevice,
  PeopleResponse,
  Person,
  PersonBindingsResponse,
  PersonResponse,
  PersonSessionResponse,
  PersonSessionsResponse,
  PersonStartRequest,
  PersonStartResponse,
  PersonWriteOptions,
  PersistentIntent,
  PluginAgentCatalog,
  PluginLibraryCatalogView,
  ProjectGitDiffResponse,
  ProjectGitLogResponse,
  ProjectGitShowResponse,
  ProjectGitStatusResponse,
  ProjectListResponse,
  ProjectResponse,
  PromoteEphemeralInput,
  ProviderCliQuotasResponse,
  ProvidersResponse,
  SelfcheckResponse,
  SocialAccount,
  SocialBrandProfile,
  SocialCampaignItem,
  SocialCostEstimateInput,
  SocialCostEstimateResult,
  SocialExperimentRecord,
  SocialLintResult,
  SocialMetricRecord,
  SocialPauseStatus,
  SocialPlatformAdapter,
  StudioCreateInput,
  StudioDoctorReport,
  StudioListResponse,
  StudioPatchInput,
  StudioResponse,
  StudioSetupInput,
  StudioSetupResult,
  StudioUninstallResult,
  ArtifactGCInput,
  ArtifactGCResult,
  AssistantActivityPage,
  AssistantCreateSessionInput,
  AssistantDeleteSessionResponse,
  AssistantManifestSyncResponse,
  AssistantRenameSessionResponse,
  AssistantResetResponse,
  AssistantSendMessageInput,
  AssistantSendMessageResponse,
  AssistantSession,
  AssistantSessionOperation,
  AssistantSessionResponse,
  AssistantSessionsListResponse,
  AssistantStateResponse,
  SessionPreferencesPatchInput,
  AutomationInput,
  AutomationListResponse,
  AutomationResponse,
  AutomationRunResponse,
  AutomationRunsResponse,
  CleanSlateManifest,
  ManifestApplyResult,
  PresetInput,
  PresetListResponse,
  PresetResponse,
  PresetSeedResponse,
  ProjectMemoryInput,
  ProjectMemoryListResponse,
  ProjectMemoryResponse,
  ProjectMemorySettingsInput,
  ProjectMemorySettingsResponse,
  SwarmActionResponse,
  SwarmListResponse,
  SwarmRecipesResponse,
  SwarmRunResponse,
  ToolsResponse,
  UniversalProject,
  VersionResponse,
  WorkspaceFileListResponse,
  WorkspaceFileReadResponse,
  WorkspaceFileSearchResponse,
  WorkspacePackActivateResponse,
  WorkspacePackSaveResponse,
  WorkspacePacksResponse,
  YouTubeDiagnostics,
  YouTubeIngestCommentsResponse,
  YouTubeQuotaEstimateInput,
  YouTubeQuotaEstimateResult,
  YouTubeUploadResponse,
} from './contracts';
import { toEnvelope, type CommandEnvelope } from './envelope';
import { ApiError, kindForStatus } from './errors';
import type { OperationOf, PathWith, ResponseOf, SubBody, SubCommand, SubFamily } from './schema';

/**
 * Typed client for the Veasel V backend (`docs/openapi.yaml` via `/api/v1/*` proxy).
 * V owns all domain state; this module owns transport, envelope decoding and typed errors only.
 */

export const REPORT_PATHS = {
  inventory: '/api/v1/inventory',
  doctor: '/api/v1/doctor',
  matrix: '/api/v1/matrix',
  diff: '/api/v1/diff',
  loops: '/api/v1/loops',
  swarms: '/api/v1/swarms',
} as const;

export type ReportKind = keyof typeof REPORT_PATHS;

export const OPERATION_PATHS = {
  install: '/api/v1/install',
  update: '/api/v1/update',
  uninstall: '/api/v1/uninstall',
  build: '/api/v1/build',
  doctorFix: '/api/v1/doctor/fix',
} as const;

export type OperationKind = keyof typeof OPERATION_PATHS;

type Fetch = typeof fetch;

function fillPath(template: string, params: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`missing path parameter ${name} for ${template}`);
    return encodeURIComponent(value);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: Fetch = (...args) => fetch(...args),
  ) {}

  get url(): string {
    return this.baseUrl;
  }

  private async send(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    options: { body?: unknown; query?: Record<string, string>; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const query = options.query ? `?${new URLSearchParams(options.query).toString()}` : '';
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}${query}`, {
        method,
        credentials: 'same-origin',
        headers: {
          'x-atk-desktop': '1',
          'content-type': 'application/json',
          ...(options.headers ?? {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
    } catch (error) {
      throw new ApiError(
        'network',
        0,
        `backend unreachable at ${this.baseUrl}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!response.ok) {
      throw new ApiError(kindForStatus(response.status), response.status, await this.errorMessage(response));
    }
    return response;
  }

  private async json<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    options?: { body?: unknown; query?: Record<string, string>; headers?: Record<string, string> },
  ): Promise<T> {
    const response = await this.send(method, path, options);
    if (response.status === 204) {
      return {} as T;
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ApiError('server', response.status, `invalid JSON payload from ${path}`);
    }
    if (payload === null || typeof payload !== 'object') {
      throw new ApiError('server', response.status, `unexpected non-object JSON payload from ${path}`);
    }
    return payload as T;
  }

  private async errorMessage(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as unknown;
      if (isRecord(body)) {
        if (typeof body['error'] === 'string') return body['error'];
        if (typeof body['message'] === 'string') return body['message'];
      }
    } catch {
      // Non-JSON error body: fall through to the status line.
    }
    return `request failed with HTTP ${response.status}`;
  }

  health(): Promise<ResponseOf<OperationOf<'/api/v1/health', 'get'>, VersionResponse>> {
    return this.json('GET', '/api/v1/health' satisfies PathWith<'get'>);
  }

  version(): Promise<VersionResponse> {
    return this.json('GET', '/api/v1/version');
  }

  selfcheck(): Promise<SelfcheckResponse> {
    return this.json('GET', '/api/v1/selfcheck');
  }

  async help(): Promise<string> {
    const response = await this.send('GET', '/api/v1/help');
    return response.text();
  }

  async report(kind: ReportKind): Promise<CommandEnvelope> {
    return toEnvelope(await this.json<unknown>('GET', REPORT_PATHS[kind]));
  }

  async operation(kind: OperationKind): Promise<CommandEnvelope> {
    return toEnvelope(await this.json<unknown>('POST', OPERATION_PATHS[kind]));
  }

  async installPreview(tools?: readonly string[]): Promise<InstallPreviewResponse> {
    return this.json<InstallPreviewResponse>('GET', '/api/v1/install/preview', {
      query: tools?.length ? { tools: tools.join(',') } : undefined,
    });
  }

  async installReviewed(tools: readonly string[]): Promise<InstallPreviewResponse> {
    return this.json<InstallPreviewResponse>('POST', '/api/v1/install/reviewed', {
      body: { tools },
    });
  }

  async copilotProjectInstallPreview(
    workspace: string,
    project: string,
    action: 'install' | 'remove' = 'install',
  ): Promise<CopilotProjectInstallResponse> {
    return this.json<CopilotProjectInstallResponse>('GET', '/api/v1/install/copilot-project/preview', {
      query: { workspace, project, action },
    });
  }

  async copilotProjectInstallReviewed(
    workspace: string,
    project: string,
    action: 'install' | 'remove',
    reviewToken: string,
  ): Promise<CopilotProjectInstallResponse> {
    return this.json<CopilotProjectInstallResponse>('POST', '/api/v1/install/copilot-project/reviewed', {
      body: { workspace, project, action, review_token: reviewToken },
    });
  }

  async installReceipts(): Promise<InstallReceiptsResponse> {
    return this.json<InstallReceiptsResponse>('GET', '/api/v1/install/receipts');
  }

  async uninstallPreview(): Promise<InstallPreviewResponse> {
    return this.json<InstallPreviewResponse>('GET', '/api/v1/uninstall/preview');
  }

  async uninstallReviewed(reviewToken: string): Promise<InstallPreviewResponse> {
    return this.json<InstallPreviewResponse>('POST', '/api/v1/uninstall/reviewed', {
      query: { review_token: reviewToken },
    });
  }

  async mcpProviders(directory?: string): Promise<McpProvidersResponse> {
    const catalog = await this.configuredMcpServers(directory);
    return {
      ok: true,
      message: '',
      config_path: catalog.path ?? catalog.project_path ?? '',
      providers: (Array.isArray(catalog.servers) ? catalog.servers : []).map((server) => ({
        id: server.name,
        display_name: server.name,
        transport: server.transport,
      })),
    };
  }

  async sub<F extends SubFamily>(family: F, sub: SubCommand<F>, body?: SubBody<F>): Promise<CommandEnvelope> {
    const path = fillPath('/api/v1/{family}/{sub}', { family, sub: String(sub) });
    return toEnvelope(await this.json<unknown>('POST', path, { body: body ?? {} }));
  }

  jobs(): Promise<JobRegistry> {
    return this.json('GET', '/api/v1/jobs');
  }

  job(id: string): Promise<Job> {
    return this.json('GET', fillPath('/api/v1/jobs/{id}', { id }));
  }

  createJob(request: JobCreateRequest): Promise<Job> {
    return this.json('POST', '/api/v1/jobs', { body: request });
  }

  getJob(id: string): Promise<Job> {
    return this.json('GET', fillPath('/api/v1/jobs/{id}', { id }));
  }

  cancelJob(id: string): Promise<Job> {
    return this.json('POST', fillPath('/api/v1/jobs/{id}/cancel', { id }));
  }

  retryJob(id: string): Promise<Job> {
    return this.json('POST', fillPath('/api/v1/jobs/{id}/retry', { id }));
  }

  deleteJob(id: string, force = false): Promise<MessageResponse> {
    return this.json('DELETE', fillPath('/api/v1/jobs/{id}', { id }), {
      query: force ? { force: 'true' } : undefined,
    });
  }

  async jobLog(id: string): Promise<string> {
    const response = await this.send('GET', fillPath('/api/v1/jobs/{id}/log', { id }));
    return response.text();
  }

  jobEventsUrl(id: string): string {
    return `${this.baseUrl}${fillPath('/api/v1/jobs/{id}/events', { id })}`;
  }

  eventsUrl(options: { types?: string; since?: number; after?: string } = {}): string {
    const path = '/api/v1/events' satisfies PathWith<'get'>;
    const query = new URLSearchParams();
    if (options.types) query.set('types', options.types);
    if (options.since !== undefined) query.set('since', String(options.since));
    if (options.after) query.set('after', options.after);
    const suffix = query.toString();
    return suffix ? `${this.baseUrl}${path}?${suffix}` : `${this.baseUrl}${path}`;
  }

  listMemory(query?: { workspace?: string }): Promise<MemoryListResponse> {
    return this.json('GET', '/api/v1/memory', {
      query: query?.workspace ? { workspace: query.workspace } : undefined,
    });
  }

  searchMemory(q: string, query?: { workspace?: string }): Promise<MemorySearchResponse> {
    return this.json('GET', '/api/v1/memory/hits', {
      query: {
        q,
        ...(query?.workspace ? { workspace: query.workspace } : {}),
      },
    });
  }

  readMemoryFile(path: string, query?: { workspace?: string }): Promise<MemoryReadResponse> {
    return this.json('GET', '/api/v1/memory/file', {
      query: {
        path,
        ...(query?.workspace ? { workspace: query.workspace } : {}),
      },
    });
  }

  addMemoryFile(body: {
    entry_type: string;
    title?: string;
    content: string;
    workspace?: string;
  }): Promise<MemoryWriteResponse> {
    return this.json('POST', '/api/v1/memory/file', { body });
  }

  editMemoryFile(body: { path: string; content: string; workspace?: string }): Promise<MemoryWriteResponse> {
    return this.json('PUT', '/api/v1/memory/file', { body });
  }

  archiveMemoryFile(body: { path: string; workspace?: string }): Promise<MemoryWriteResponse> {
    return this.json('POST', '/api/v1/memory/file/archive', { body });
  }

  listFiles(query?: {
    path?: string;
    depth?: string;
    workspace?: string;
    project?: string;
  }): Promise<WorkspaceFileListResponse> {
    const params: Record<string, string> = {};
    if (query?.path) params.path = query.path;
    if (query?.depth) params.depth = query.depth;
    if (query?.workspace) params.workspace = query.workspace;
    if (query?.project) params.project = query.project;
    return this.json('GET', '/api/v1/files', {
      query: Object.keys(params).length ? params : undefined,
    });
  }

  searchFiles(q: string, query?: { workspace?: string; project?: string }): Promise<WorkspaceFileSearchResponse> {
    return this.json('GET', '/api/v1/files/hits', {
      query: {
        q,
        ...(query?.workspace ? { workspace: query.workspace } : {}),
        ...(query?.project ? { project: query.project } : {}),
      },
    });
  }

  readFile(path: string, query?: { workspace?: string; project?: string }): Promise<WorkspaceFileReadResponse> {
    return this.json('GET', '/api/v1/files/content', {
      query: {
        path,
        ...(query?.workspace ? { workspace: query.workspace } : {}),
        ...(query?.project ? { project: query.project } : {}),
      },
    });
  }

  async loopStatus(name: string): Promise<CommandEnvelope> {
    return toEnvelope(await this.json<unknown>('GET', fillPath('/api/v1/loops/{name}/status', { name })));
  }

  loops(): Promise<LoopListResponse> {
    return this.json('GET', '/api/v1/loops' satisfies PathWith<'get'>);
  }

  loopStatusTyped(name: string): Promise<LoopStatusResponse> {
    return this.json('GET', fillPath('/api/v1/loops/{name}/status', { name }));
  }

  loopHistory(name: string): Promise<LoopHistoryResponse> {
    return this.json('GET', fillPath('/api/v1/loops/{name}/history', { name }));
  }

  loopAudit(name: string): Promise<LoopAuditResponse> {
    return this.json('GET', fillPath('/api/v1/loops/{name}/audit', { name }));
  }

  loopCost(name: string): Promise<LoopCostResponse> {
    return this.json('GET', fillPath('/api/v1/loops/{name}/cost', { name }));
  }

  runLoop(name: string): Promise<Job> {
    return this.json('POST', fillPath('/api/v1/loops/{name}/run', { name }));
  }

  async scheduleLoop(name: string): Promise<CommandEnvelope> {
    return toEnvelope(await this.json<unknown>('POST', fillPath('/api/v1/loops/{name}/schedule', { name })));
  }

  async agents(directory?: string): Promise<AgentsResponse> {
    const catalog = await this.listPluginAgents(directory);
    return {
      ok: Boolean(catalog.ok ?? true),
      agents: (Array.isArray(catalog.agents) ? catalog.agents : []).map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: agent.description,
        plugin_name: agent.plugin_name,
        kind: agent.kind,
        scope: agent.scope,
      })),
    };
  }

  listPluginAgents(directory?: string): Promise<PluginAgentCatalog> {
    return this.json('GET', '/api/v1/plugins/agents', {
      query: directory?.trim() ? { directory: directory.trim() } : undefined,
    });
  }

  async librarySkills(directory?: string): Promise<LibrarySkillsResponse> {
    const catalog = await this.discoveredSkills(directory);
    const skills = (Array.isArray(catalog.skills) ? catalog.skills : []).map((skill) => ({
      id: skill.key || skill.name,
      name: skill.name,
      domain: skill.source || skill.scope || 'workspace',
      description: skill.description,
    }));
    return {
      ok: true,
      count: skills.length,
      message: '',
      skills,
    };
  }

  modelSettings(): Promise<ModelSettingsView> {
    return this.json('GET', '/api/v1/config/model' satisfies PathWith<'get'>);
  }

  updateModelSettings(input: ModelSettingsInput): Promise<ModelSettingsView> {
    return this.json('POST', '/api/v1/config/model' satisfies PathWith<'post'>, { body: input });
  }

  providerModels(provider: string): Promise<ModelCatalogView> {
    return this.json('GET', '/api/v1/config/models' satisfies PathWith<'get'>, {
      query: { provider },
    });
  }

  discoverProviderModels(input: ModelCatalogInput): Promise<ModelCatalogView> {
    return this.json('POST', '/api/v1/config/models' satisfies PathWith<'post'>, { body: input });
  }

  cliProviders(): Promise<ModelSettingsCliStatus[]> {
    return this.json('GET', '/api/v1/providers/cli' satisfies PathWith<'get'>);
  }

  discoveredSkills(directory?: string): Promise<DiscoveredSkillsCatalog> {
    return this.json('GET', '/api/v1/skills' satisfies PathWith<'get'>, {
      query: directory?.trim() ? { directory: directory.trim() } : undefined,
    });
  }

  configuredMcpServers(directory?: string): Promise<ConfiguredMcpCatalog> {
    return this.json('GET', '/api/v1/mcp-servers' satisfies PathWith<'get'>, {
      query: directory?.trim() ? { directory: directory.trim() } : undefined,
    });
  }

  pluginLibrary(): Promise<PluginLibraryCatalogView> {
    return this.json('GET', '/api/v1/plugins/library' satisfies PathWith<'get'>);
  }

  projects(workspace?: string): Promise<ProjectListResponse> {
    return this.json('GET', '/api/v1/projects' satisfies PathWith<'get'>, {
      query: workspace ? { workspace } : undefined,
    });
  }

  getProject(id: string, workspace?: string): Promise<ProjectResponse> {
    return this.json('GET', fillPath('/api/v1/projects/{id}' satisfies PathWith<'get'>, { id }), {
      query: workspace ? { workspace } : undefined,
    });
  }

  createProject(input: Partial<UniversalProject> & { name: string }): Promise<ProjectResponse> {
    return this.json('POST', '/api/v1/projects' satisfies PathWith<'post'>, { body: input });
  }

  updateProject(id: string, patch: Partial<UniversalProject>): Promise<ProjectResponse> {
    return this.json('PATCH', fillPath('/api/v1/projects/{id}' satisfies PathWith<'patch'>, { id }), {
      body: patch,
    });
  }

  deleteProject(id: string): Promise<{ ok: boolean; deleted: string }> {
    return this.json('DELETE', fillPath('/api/v1/projects/{id}' satisfies PathWith<'delete'>, { id }));
  }

  syncProjects(workspace: string): Promise<ProjectListResponse> {
    return this.json('POST', '/api/v1/projects/sync' satisfies PathWith<'post'>, { body: { workspace } });
  }

  listProjectArtifacts(projectId: string, options: { kind?: string; q?: string } = {}): Promise<ArtifactListResponse> {
    const query: Record<string, string> = {};
    if (options.kind) query.kind = options.kind;
    if (options.q) query.q = options.q;
    return this.json('GET', fillPath('/api/v1/projects/{id}/artifacts' satisfies PathWith<'get'>, { id: projectId }), {
      query: Object.keys(query).length ? query : undefined,
    });
  }

  upsertProjectArtifact(projectId: string, artifact: Partial<ArtifactRecord>): Promise<ArtifactResponse> {
    return this.json(
      'POST',
      fillPath('/api/v1/projects/{id}/artifacts' satisfies PathWith<'post'>, { id: projectId }),
      { body: artifact },
    );
  }

  projectArtifactMediaUrl(projectId: string, artifactId: string): string {
    const path = fillPath('/api/v1/projects/{id}/artifacts/{aid}/media' satisfies PathWith<'get'>, {
      id: projectId,
      aid: artifactId,
    });
    return `${this.baseUrl}${path}`;
  }

  projectGitStatus(workspace: string, projectId: string, repo?: string): Promise<ProjectGitStatusResponse> {
    const query: Record<string, string> = { workspace };
    const normalizedRepo = repo?.trim();
    if (normalizedRepo) query.repo = normalizedRepo;
    return this.json('GET', fillPath('/api/v1/projects/{id}/git/status', { id: projectId }), {
      query,
    });
  }

  projectGitDiff(
    workspace: string,
    projectId: string,
    path: string,
    staged: boolean,
    repo?: string,
    scope: 'working' | 'merge-base' = 'working',
  ): Promise<ProjectGitDiffResponse> {
    const query: Record<string, string> = { workspace, path, staged: staged ? '1' : '0' };
    const normalizedRepo = repo?.trim();
    if (normalizedRepo) query.repo = normalizedRepo;
    if (scope === 'merge-base') query.scope = 'merge-base';
    return this.json('GET', fillPath('/api/v1/projects/{id}/git/diff', { id: projectId }), {
      query,
    });
  }

  projectGitStage(
    workspace: string,
    projectId: string,
    paths: string[],
    repo?: string,
  ): Promise<ProjectGitStatusResponse> {
    const normalizedRepo = repo?.trim();
    return this.json('POST', fillPath('/api/v1/projects/{id}/git/stage', { id: projectId }), {
      query: normalizedRepo ? { repo: normalizedRepo } : undefined,
      body: normalizedRepo ? { workspace, repo: normalizedRepo, paths } : { workspace, paths },
    });
  }

  projectGitUnstage(
    workspace: string,
    projectId: string,
    paths: string[],
    repo?: string,
  ): Promise<ProjectGitStatusResponse> {
    const normalizedRepo = repo?.trim();
    return this.json('POST', fillPath('/api/v1/projects/{id}/git/unstage', { id: projectId }), {
      query: normalizedRepo ? { repo: normalizedRepo } : undefined,
      body: normalizedRepo ? { workspace, repo: normalizedRepo, paths } : { workspace, paths },
    });
  }

  projectGitLog(workspace: string, projectId: string, limit = 50, repo?: string): Promise<ProjectGitLogResponse> {
    const query: Record<string, string> = { workspace, limit: String(limit) };
    const normalizedRepo = repo?.trim();
    if (normalizedRepo) query.repo = normalizedRepo;
    return this.json('GET', fillPath('/api/v1/projects/{id}/git/log', { id: projectId }), {
      query,
    });
  }

  projectGitShow(workspace: string, projectId: string, hash: string, repo?: string): Promise<ProjectGitShowResponse> {
    const query: Record<string, string> = { workspace, hash };
    const normalizedRepo = repo?.trim();
    if (normalizedRepo) query.repo = normalizedRepo;
    return this.json('GET', fillPath('/api/v1/projects/{id}/git/show', { id: projectId }), {
      query,
    });
  }

  projectGitStageHunk(
    workspace: string,
    projectId: string,
    path: string,
    staged: boolean,
    hunk: number,
    repo?: string,
  ): Promise<ProjectGitStatusResponse> {
    const normalizedRepo = repo?.trim();
    return this.json('POST', fillPath('/api/v1/projects/{id}/git/stage-hunk', { id: projectId }), {
      query: normalizedRepo ? { repo: normalizedRepo } : undefined,
      body: normalizedRepo
        ? { workspace, repo: normalizedRepo, path, staged, hunk }
        : { workspace, path, staged, hunk },
    });
  }

  projectGitCommit(
    workspace: string,
    projectId: string,
    message: string,
    repo?: string,
  ): Promise<ProjectGitStatusResponse> {
    const normalizedRepo = repo?.trim();
    return this.json('POST', fillPath('/api/v1/projects/{id}/git/commit', { id: projectId }), {
      query: normalizedRepo ? { repo: normalizedRepo } : undefined,
      body: normalizedRepo ? { workspace, repo: normalizedRepo, message } : { workspace, message },
    });
  }

  workspacePacks(workspace: string): Promise<WorkspacePacksResponse> {
    return this.json('GET', '/api/v1/workspace/packs/list', { query: { workspace } });
  }

  activateWorkspacePack(workspace: string, pack_path: string): Promise<WorkspacePackActivateResponse> {
    return this.json('POST', '/api/v1/workspace/packs/activate', {
      body: { workspace, pack_path },
    });
  }

  saveWorkspacePack(input: {
    workspace: string;
    pack_path: string;
    revision: string;
    name: string;
    description: string;
    projects: string[];
    notes: string;
  }): Promise<WorkspacePackSaveResponse> {
    return this.json('POST', '/api/v1/workspace/packs/save', { body: input });
  }

  // --- Durable People & Non-Colliding PersonSession API (/api/v1/people*) ---

  people(workspace: string, includeArchived = true): Promise<PeopleResponse> {
    return this.json('GET', '/api/v1/people' satisfies PathWith<'get'>, {
      query: { workspace, ...(includeArchived ? { include_archived: 'true' } : {}) },
    });
  }

  personBindings(workspace: string): Promise<PersonBindingsResponse> {
    return this.json('GET', '/api/v1/people/bindings' satisfies PathWith<'get'>, { query: { workspace } });
  }

  savePersonBindings(
    workspace: string,
    recipe: string,
    roles: Record<string, string>,
  ): Promise<PersonBindingsResponse> {
    return this.json('PUT', '/api/v1/people/bindings' satisfies PathWith<'put'>, {
      body: { workspace, recipe, roles },
    });
  }

  person(workspace: string, id: string): Promise<PersonResponse> {
    return this.json('GET', fillPath('/api/v1/people/{id}' satisfies PathWith<'get'>, { id }), {
      query: { workspace },
    });
  }

  createPerson(workspace: string, person: Person, options: PersonWriteOptions = {}): Promise<PersonResponse> {
    const confirmBypass =
      options.confirm_bypass !== undefined ? options.confirm_bypass : person.permission_mode === 'bypass';
    return this.json('POST', '/api/v1/people' satisfies PathWith<'post'>, {
      body: { workspace, person, ...(confirmBypass ? { confirm_bypass: true } : {}) },
    });
  }

  updatePerson(workspace: string, person: Person, options: PersonWriteOptions = {}): Promise<PersonResponse> {
    const confirmBypass =
      options.confirm_bypass !== undefined ? options.confirm_bypass : person.permission_mode === 'bypass';
    return this.json('PUT', fillPath('/api/v1/people/{id}' satisfies PathWith<'put'>, { id: person.id }), {
      body: { workspace, person, ...(confirmBypass ? { confirm_bypass: true } : {}) },
    });
  }

  archivePerson(workspace: string, id: string): Promise<PersonResponse> {
    return this.json('POST', fillPath('/api/v1/people/{id}/archive' satisfies PathWith<'post'>, { id }), {
      body: { workspace },
    });
  }

  restorePerson(workspace: string, id: string): Promise<PersonResponse> {
    return this.json('POST', fillPath('/api/v1/people/{id}/restore' satisfies PathWith<'post'>, { id }), {
      body: { workspace },
    });
  }

  previewMunderImport(payload: { raw?: string; hire?: Record<string, unknown> }): Promise<MunderImportPreviewResponse> {
    return this.json('POST', '/api/v1/people/import/munder-preview' satisfies PathWith<'post'>, { body: payload });
  }

  applyMunderImport(
    workspace: string,
    payload: { raw?: string; hire?: Record<string, unknown>; person?: Person },
  ): Promise<PersonResponse> {
    return this.json('POST', '/api/v1/people/import/munder' satisfies PathWith<'post'>, {
      body: { workspace, ...payload },
    });
  }

  promoteEphemeralPerson(input: PromoteEphemeralInput): Promise<PersonResponse> {
    return this.json('POST', '/api/v1/people/promote-ephemeral' satisfies PathWith<'post'>, { body: input });
  }

  startPersonSession(id: string, input: PersonStartRequest): Promise<PersonStartResponse> {
    const confirmBypass =
      input.confirm_bypass !== undefined ? input.confirm_bypass : input.permission_mode === 'bypass';
    return this.json('POST', fillPath('/api/v1/people/{id}/start' satisfies PathWith<'post'>, { id }), {
      body: {
        ...input,
        ...(confirmBypass ? { confirm_bypass: true } : {}),
      },
    });
  }

  personSessions(workspace: string, personId?: string): Promise<PersonSessionsResponse> {
    const query: Record<string, string> = {};
    if (workspace) query.workspace = workspace;
    if (personId) query.person_id = personId;
    return this.json('GET', '/api/v1/people/sessions' satisfies PathWith<'get'>, {
      query: Object.keys(query).length ? query : undefined,
    });
  }

  createPersonSession(input: {
    workspace: string;
    person_id: string;
    project_id: string;
    provider: string;
    model: string;
  }): Promise<PersonSessionResponse> {
    return this.json('POST', '/api/v1/people/sessions' satisfies PathWith<'post'>, { body: input });
  }

  updatePersonSession(
    workspace: string,
    id: string,
    status: 'running' | 'completed' | 'failed' | 'stopped' | 'timed_out' | 'interrupted',
    exit_code = -1,
    pty_id = '',
  ): Promise<PersonSessionResponse> {
    return this.json('POST', fillPath('/api/v1/people/sessions/{id}/status' satisfies PathWith<'post'>, { id }), {
      body: { workspace, status, exit_code, ...(pty_id ? { pty_id } : {}) },
    });
  }

  stopPersonSession(id: string): Promise<PersonSessionResponse> {
    return this.json('POST', fillPath('/api/v1/people/sessions/{id}/stop' satisfies PathWith<'post'>, { id }), {
      body: {},
    });
  }

  // --- Studio Profiles, Doctor, Setup & Non-Destructive Uninstall (/api/v1/studios*) ---

  listStudios(workspace?: string): Promise<StudioListResponse> {
    return this.json('GET', '/api/v1/studios' satisfies PathWith<'get'>, {
      query: workspace ? { workspace } : undefined,
    });
  }

  createStudio(input: StudioCreateInput): Promise<StudioResponse> {
    return this.json('POST', '/api/v1/studios' satisfies PathWith<'post'>, { body: input });
  }

  getStudio(id: string, workspace?: string): Promise<StudioResponse> {
    return this.json('GET', fillPath('/api/v1/studios/{id}' satisfies PathWith<'get'>, { id }), {
      query: workspace ? { workspace } : undefined,
    });
  }

  patchStudio(id: string, patch: StudioPatchInput): Promise<StudioResponse> {
    return this.json('PATCH', fillPath('/api/v1/studios/{id}' satisfies PathWith<'patch'>, { id }), {
      body: patch,
    });
  }

  deleteStudio(id: string, workspace?: string): Promise<{ ok: boolean; deleted: string }> {
    return this.json('DELETE', fillPath('/api/v1/studios/{id}' satisfies PathWith<'delete'>, { id }), {
      query: workspace ? { workspace } : undefined,
    });
  }

  studioDoctor(id: string, workspace?: string): Promise<StudioDoctorReport> {
    return this.json('GET', fillPath('/api/v1/studios/{id}/doctor' satisfies PathWith<'get'>, { id }), {
      query: workspace ? { workspace } : undefined,
    });
  }

  setupStudio(id: string, input: StudioSetupInput = {}): Promise<StudioSetupResult> {
    return this.json('POST', fillPath('/api/v1/studios/{id}/setup' satisfies PathWith<'post'>, { id }), {
      body: input,
    });
  }

  uninstallStudio(id: string, workspace?: string): Promise<StudioUninstallResult> {
    return this.json('POST', fillPath('/api/v1/studios/{id}/uninstall' satisfies PathWith<'post'>, { id }), {
      body: workspace ? { workspace } : {},
    });
  }

  // --- Persistent Intent Stack (/api/v1/intents*) ---

  listIntents(workspace?: string): Promise<{ ok: boolean; intents: PersistentIntent[] }> {
    return this.json('GET', '/api/v1/intents' satisfies PathWith<'get'>, {
      query: workspace ? { workspace } : undefined,
    });
  }

  createIntent(input: IntentCreateInput): Promise<{ ok: boolean; intent: PersistentIntent }> {
    return this.json('POST', '/api/v1/intents' satisfies PathWith<'post'>, { body: input });
  }

  getIntent(id: string): Promise<{ ok: boolean; intent: PersistentIntent }> {
    return this.json('GET', fillPath('/api/v1/intents/{id}' satisfies PathWith<'get'>, { id }));
  }

  patchIntent(id: string, patch: IntentPatchInput): Promise<{ ok: boolean; intent: PersistentIntent }> {
    return this.json('PATCH', fillPath('/api/v1/intents/{id}' satisfies PathWith<'patch'>, { id }), { body: patch });
  }

  deleteIntent(id: string): Promise<{ ok: boolean; deleted: string }> {
    return this.json('DELETE', fillPath('/api/v1/intents/{id}' satisfies PathWith<'delete'>, { id }));
  }

  pauseIntent(id: string): Promise<{ ok: boolean; intent: PersistentIntent }> {
    return this.json('POST', fillPath('/api/v1/intents/{id}/pause' satisfies PathWith<'post'>, { id }), { body: {} });
  }

  resumeIntent(id: string): Promise<{ ok: boolean; intent: PersistentIntent }> {
    return this.json('POST', fillPath('/api/v1/intents/{id}/resume' satisfies PathWith<'post'>, { id }), { body: {} });
  }

  reprioritizeIntent(id: string, priority: number): Promise<{ ok: boolean; intent: PersistentIntent }> {
    return this.json('POST', fillPath('/api/v1/intents/{id}/reprioritize' satisfies PathWith<'post'>, { id }), {
      body: { priority },
    });
  }

  parseIntentDiff(instruction: string, intentId?: string): Promise<IntentDiffPreview> {
    return this.json('POST', '/api/v1/intents/parse-diff' satisfies PathWith<'post'>, {
      body: { instruction, ...(intentId ? { intent_id: intentId } : {}) },
    });
  }

  applyIntentDiff(id: string, instruction: string): Promise<{ ok: boolean; intent: PersistentIntent }> {
    return this.json('POST', fillPath('/api/v1/intents/{id}/apply-diff' satisfies PathWith<'post'>, { id }), {
      body: { instruction },
    });
  }

  // --- Creative Studio (/api/v1/creative*) ---

  listCreativeProjects(root?: string): Promise<{ ok: boolean; projects: CreativeProjectManifest[] }> {
    return this.json('GET', '/api/v1/creative/projects' satisfies PathWith<'get'>, {
      query: root ? { root } : undefined,
    });
  }

  createCreativeProject(input: {
    id?: string;
    title: string;
    root_path: string;
    goal_id?: string;
    intent_id?: string;
    brand_id?: string;
    aspect_ratio?: string;
  }): Promise<{ ok: boolean; project: CreativeProjectManifest }> {
    return this.json('POST', '/api/v1/creative/projects' satisfies PathWith<'post'>, { body: input });
  }

  getCreativeProject(id: string): Promise<{ ok: boolean; project: CreativeProjectManifest }> {
    return this.json('GET', fillPath('/api/v1/creative/projects/{id}' satisfies PathWith<'get'>, { id }));
  }

  patchCreativeProject(
    id: string,
    patch: { title?: string; stage?: string; goal_id?: string; intent_id?: string; brand_id?: string },
  ): Promise<{ ok: boolean; project: CreativeProjectManifest }> {
    return this.json('PATCH', fillPath('/api/v1/creative/projects/{id}' satisfies PathWith<'patch'>, { id }), {
      body: patch,
    });
  }

  ingestCreativeSource(
    id: string,
    input: { rel_path: string; rights_status?: string; origin?: string },
  ): Promise<{ ok: boolean; project: CreativeProjectManifest }> {
    return this.json('POST', fillPath('/api/v1/creative/projects/{id}/ingest' satisfies PathWith<'post'>, { id }), {
      body: input,
    });
  }

  startCreativeRender(
    id: string,
    input: {
      job_kind: string;
      input_path: string;
      output_path: string;
      dry_run?: boolean;
      min_free_bytes?: number;
    },
  ): Promise<{ ok: boolean; job: CreativeRenderJob }> {
    return this.json('POST', fillPath('/api/v1/creative/projects/{id}/render' satisfies PathWith<'post'>, { id }), {
      body: input,
    });
  }

  getCreativeRenderJob(id: string, jobId: string): Promise<{ ok: boolean; job: CreativeRenderJob }> {
    return this.json(
      'GET',
      fillPath('/api/v1/creative/projects/{id}/render/{job_id}' satisfies PathWith<'get'>, { id, job_id: jobId }),
    );
  }

  cancelCreativeRenderJob(id: string, jobId: string): Promise<{ ok: boolean; job: CreativeRenderJob }> {
    return this.json(
      'POST',
      fillPath('/api/v1/creative/projects/{id}/render/{job_id}/cancel' satisfies PathWith<'post'>, {
        id,
        job_id: jobId,
      }),
      { body: {} },
    );
  }

  runCreativeQa(id: string, artifactPath?: string): Promise<CreativeQAReport> {
    return this.json('POST', fillPath('/api/v1/creative/projects/{id}/qa' satisfies PathWith<'post'>, { id }), {
      body: artifactPath ? { artifact_path: artifactPath } : {},
    });
  }

  creativeMediaUrl(id: string, relPath: string): string {
    const path = fillPath('/api/v1/creative/projects/{id}/media' satisfies PathWith<'get'>, { id });
    return `${this.baseUrl}${path}?${new URLSearchParams({ path: relPath }).toString()}`;
  }

  searchCreativeAssets(query?: {
    q?: string;
    rights?: string;
    mime?: string;
  }): Promise<{ ok: boolean; assets: CreativeAssetRecord[] }> {
    const params: Record<string, string> = {};
    if (query?.q) params.q = query.q;
    if (query?.rights) params.rights = query.rights;
    if (query?.mime) params.mime = query.mime;
    return this.json('GET', '/api/v1/creative/assets' satisfies PathWith<'get'>, {
      query: Object.keys(params).length ? params : undefined,
    });
  }

  scanCreativeAssets(input: {
    root_path: string;
    project_id?: string;
    origin_repo?: string;
    license?: string;
    rights_status?: string;
  }): Promise<{ ok: boolean; indexed: number; assets: CreativeAssetRecord[] }> {
    return this.json('POST', '/api/v1/creative/assets/scan' satisfies PathWith<'post'>, { body: input });
  }

  // --- Social Studio (/api/v1/social*) ---

  listSocialAdapters(): Promise<{ ok: boolean; adapters: SocialPlatformAdapter[] }> {
    return this.json('GET', '/api/v1/social/adapters' satisfies PathWith<'get'>);
  }

  listSocialAccounts(): Promise<{ ok: boolean; accounts: SocialAccount[] }> {
    return this.json('GET', '/api/v1/social/accounts' satisfies PathWith<'get'>);
  }

  upsertSocialAccount(input: {
    id: string;
    platform: string;
    handle: string;
    auto_reply_enabled?: boolean;
  }): Promise<{ ok: boolean; account: SocialAccount }> {
    return this.json('POST', '/api/v1/social/accounts' satisfies PathWith<'post'>, { body: input });
  }

  verifySocialAccount(id: string): Promise<{ ok: boolean; account: SocialAccount }> {
    return this.json('POST', fillPath('/api/v1/social/accounts/{id}/verify' satisfies PathWith<'post'>, { id }), {
      body: {},
    });
  }

  pauseSocialAccount(id: string, paused = true): Promise<{ ok: boolean; account: SocialAccount }> {
    return this.json('POST', fillPath('/api/v1/social/accounts/{id}/pause' satisfies PathWith<'post'>, { id }), {
      body: { paused },
    });
  }

  estimateSocialCost(input: SocialCostEstimateInput): Promise<SocialCostEstimateResult> {
    return this.json('POST', '/api/v1/social/cost-estimate' satisfies PathWith<'post'>, { body: input });
  }

  listSocialBrands(workspace?: string): Promise<{ ok: boolean; brands: SocialBrandProfile[] }> {
    return this.json('GET', '/api/v1/social/brands' satisfies PathWith<'get'>, {
      query: workspace ? { workspace } : undefined,
    });
  }

  putSocialBrand(
    id: string,
    workspace: string,
    brand: Partial<SocialBrandProfile>,
  ): Promise<{ ok: boolean; brand: SocialBrandProfile }> {
    return this.json('PUT', fillPath('/api/v1/social/brands/{id}' satisfies PathWith<'put'>, { id }), {
      body: { workspace, ...brand },
    });
  }

  lintSocialBrandCopy(
    id: string,
    input: { workspace?: string; text: string; source_ref?: string },
  ): Promise<SocialLintResult> {
    return this.json('POST', fillPath('/api/v1/social/brands/{id}/lint' satisfies PathWith<'post'>, { id }), {
      body: input,
    });
  }

  recordSocialBrandFeedback(
    id: string,
    input: { workspace: string; original: string; edited: string; reason: string },
  ): Promise<{ ok: boolean; count: number }> {
    return this.json('POST', fillPath('/api/v1/social/brands/{id}/feedback' satisfies PathWith<'post'>, { id }), {
      body: input,
    });
  }

  getSocialStatus(): Promise<SocialPauseStatus> {
    return this.json('GET', '/api/v1/social/status' satisfies PathWith<'get'>);
  }

  pauseSocialGlobal(reason?: string): Promise<SocialPauseStatus> {
    return this.json('POST', '/api/v1/social/pause' satisfies PathWith<'post'>, {
      body: reason ? { reason } : {},
    });
  }

  resumeSocialGlobal(): Promise<SocialPauseStatus> {
    return this.json('POST', '/api/v1/social/resume' satisfies PathWith<'post'>, { body: {} });
  }

  listSocialCampaigns(): Promise<{ ok: boolean; campaigns: SocialCampaignItem[] }> {
    return this.json('GET', '/api/v1/social/campaigns' satisfies PathWith<'get'>);
  }

  createSocialCampaign(input: {
    workspace?: string;
    platform: string;
    account_id?: string;
    brand_id?: string;
    intent_id?: string;
    creative_project_id?: string;
    title: string;
    body: string;
    media_paths?: string[];
    source_ref?: string;
    idempotency_key?: string;
  }): Promise<{ ok: boolean; campaign: SocialCampaignItem }> {
    return this.json('POST', '/api/v1/social/campaigns' satisfies PathWith<'post'>, { body: input });
  }

  createSocialCampaignFromCreative(input: {
    workspace?: string;
    creative_project_id: string;
    platform?: string;
    account_id?: string;
    brand_id?: string;
    body?: string;
  }): Promise<{ ok: boolean; campaign: SocialCampaignItem }> {
    return this.json('POST', '/api/v1/social/campaigns/from-creative' satisfies PathWith<'post'>, { body: input });
  }

  submitSocialCampaignReview(id: string): Promise<{ ok: boolean; campaign: SocialCampaignItem }> {
    return this.json(
      'POST',
      fillPath('/api/v1/social/campaigns/{id}/submit-review' satisfies PathWith<'post'>, { id }),
      { body: {} },
    );
  }

  approveSocialCampaign(
    id: string,
    options: { expected_revision_hash?: string; workspace?: string } = {},
  ): Promise<{ ok: boolean; campaign: SocialCampaignItem }> {
    return this.json('POST', fillPath('/api/v1/social/campaigns/{id}/approve' satisfies PathWith<'post'>, { id }), {
      body: options,
    });
  }

  scheduleSocialCampaign(
    id: string,
    scheduledAt: string,
    workspace?: string,
  ): Promise<{ ok: boolean; campaign: SocialCampaignItem }> {
    return this.json('POST', fillPath('/api/v1/social/campaigns/{id}/schedule' satisfies PathWith<'post'>, { id }), {
      body: { scheduled_at: scheduledAt, ...(workspace ? { workspace } : {}) },
    });
  }

  publishSocialCampaign(
    id: string,
    options: {
      workspace?: string;
      dry_run?: boolean;
      mode?: 'saveToDraft' | 'addToQueue' | 'customScheduled' | 'shareNow';
    } = {},
  ): Promise<{ ok: boolean; campaign: SocialCampaignItem }> {
    return this.json('POST', fillPath('/api/v1/social/campaigns/{id}/publish' satisfies PathWith<'post'>, { id }), {
      body: {
        dry_run: options.dry_run ?? true,
        ...(options.mode ? { mode: options.mode } : {}),
        ...(options.workspace ? { workspace: options.workspace } : {}),
      },
    });
  }

  cancelSocialCampaign(id: string): Promise<{ ok: boolean; campaign: SocialCampaignItem }> {
    return this.json('POST', fillPath('/api/v1/social/campaigns/{id}/cancel' satisfies PathWith<'post'>, { id }), {
      body: {},
    });
  }

  reconcileSocialCampaign(id: string, externalPostId?: string): Promise<{ ok: boolean; campaign: SocialCampaignItem }> {
    return this.json('POST', fillPath('/api/v1/social/campaigns/{id}/reconcile' satisfies PathWith<'post'>, { id }), {
      body: externalPostId ? { external_post_id: externalPostId } : {},
    });
  }

  listSocialMetrics(campaignId?: string): Promise<{ ok: boolean; metrics: SocialMetricRecord[] }> {
    return this.json('GET', '/api/v1/social/metrics' satisfies PathWith<'get'>, {
      query: campaignId ? { campaign_id: campaignId } : undefined,
    });
  }

  recordSocialMetric(input: {
    campaign_id?: string;
    platform: string;
    metric_name: string;
    metric_value: number;
    source: 'direct_api' | 'estimate';
    window_label?: string;
  }): Promise<{ ok: boolean; metric: SocialMetricRecord }> {
    return this.json('POST', '/api/v1/social/metrics' satisfies PathWith<'post'>, { body: input });
  }

  listSocialExperiments(): Promise<{ ok: boolean; experiments: SocialExperimentRecord[] }> {
    return this.json('GET', '/api/v1/social/experiments' satisfies PathWith<'get'>);
  }

  createSocialExperiment(input: {
    hypothesis: string;
    variant_a: string;
    variant_b: string;
    metric_window?: string;
    sample_size?: number;
    outcome?: string;
    reported?: boolean;
  }): Promise<{ ok: boolean; experiment: SocialExperimentRecord }> {
    return this.json('POST', '/api/v1/social/experiments' satisfies PathWith<'post'>, { body: input });
  }

  // --- Bounded Continuous Loops Runtime (/api/v1/loops*) ---

  listContinuousLoops(): Promise<{ ok: boolean; loops: ContinuousLoopRecord[] }> {
    return this.json('GET', '/api/v1/loops' satisfies PathWith<'get'>);
  }

  createContinuousLoop(input: {
    id?: string;
    workspace: string;
    name: string;
    cadence?: string;
  }): Promise<{ ok: boolean; loop: ContinuousLoopRecord }> {
    return this.json('POST', '/api/v1/loops' satisfies PathWith<'post'>, { body: input });
  }

  tickContinuousLoop(id: string, input: { account_id?: string; force?: boolean } = {}): Promise<LoopTickOutcome> {
    return this.json('POST', fillPath('/api/v1/loops/{id}/tick' satisfies PathWith<'post'>, { id }), { body: input });
  }

  pauseContinuousLoop(id: string): Promise<{ ok: boolean; loop: ContinuousLoopRecord }> {
    return this.json('POST', fillPath('/api/v1/loops/{id}/pause' satisfies PathWith<'post'>, { id }), { body: {} });
  }

  resumeContinuousLoop(id: string): Promise<{ ok: boolean; loop: ContinuousLoopRecord }> {
    return this.json('POST', fillPath('/api/v1/loops/{id}/resume' satisfies PathWith<'post'>, { id }), { body: {} });
  }

  getContinuousLoopLease(id: string): Promise<{ ok: boolean; lease: LoopWorkspaceLease | null }> {
    return this.json('GET', fillPath('/api/v1/loops/{id}/lease' satisfies PathWith<'get'>, { id }));
  }

  // --- Unified Attention Inbox (/api/v1/attention*) ---

  listAttention(options: { project_id?: string; kind?: string; status?: string } = {}): Promise<AttentionListResponse> {
    const query: Record<string, string> = {};
    if (options.project_id) query.project_id = options.project_id;
    if (options.kind) query.kind = options.kind;
    if (options.status) query.status = options.status;
    return this.json('GET', '/api/v1/attention' satisfies PathWith<'get'>, {
      query: Object.keys(query).length ? query : undefined,
    });
  }

  decideAttention(id: string, input: AttentionDecideInput): Promise<AttentionDecideResponse> {
    return this.json('POST', fillPath('/api/v1/attention/{id}/decide' satisfies PathWith<'post'>, { id }), {
      body: input,
    });
  }

  // --- Community Feedback Triage (/api/v1/feedback*) ---

  listFeedback(options: { project_id?: string; status?: string } = {}): Promise<FeedbackListResponse> {
    const query: Record<string, string> = {};
    if (options.project_id) query.project_id = options.project_id;
    if (options.status) query.status = options.status;
    return this.json('GET', '/api/v1/feedback' satisfies PathWith<'get'>, {
      query: Object.keys(query).length ? query : undefined,
    });
  }

  ingestFeedback(input: {
    project_id?: string;
    source: string;
    external_id?: string;
    author: string;
    body: string;
  }): Promise<FeedbackDecideResponse> {
    return this.json('POST', '/api/v1/feedback/ingest' satisfies PathWith<'post'>, { body: input });
  }

  getFeedback(id: string): Promise<FeedbackDetailResponse> {
    return this.json('GET', fillPath('/api/v1/feedback/{id}' satisfies PathWith<'get'>, { id }));
  }

  decideFeedback(
    id: string,
    input: { decision: 'approve' | 'reject'; note?: string; linked_goal_id?: string },
  ): Promise<FeedbackDecideResponse> {
    return this.json('POST', fillPath('/api/v1/feedback/{id}/propose' satisfies PathWith<'post'>, { id }), {
      body: input,
    });
  }

  draftFeedbackFollowup(
    id: string,
    input: { workspace?: string; release_ref?: string; release_url?: string } = {},
  ): Promise<FeedbackFollowupResponse> {
    return this.json('POST', fillPath('/api/v1/feedback/{id}/draft-followup' satisfies PathWith<'post'>, { id }), {
      body: input,
    });
  }

  // --- YouTube Tier-1 Adapter (/api/v1/social/youtube/*) ---

  estimateYouTubeQuota(input: YouTubeQuotaEstimateInput = {}): Promise<YouTubeQuotaEstimateResult> {
    return this.json('POST', '/api/v1/social/youtube/quota-estimate' satisfies PathWith<'post'>, { body: input });
  }

  getYouTubeAccountDiagnostics(accountId: string): Promise<YouTubeDiagnostics> {
    return this.json(
      'GET',
      fillPath('/api/v1/social/youtube/accounts/{id}/diagnostics' satisfies PathWith<'get'>, { id: accountId }),
    );
  }

  uploadYouTubeCampaign(
    campaignId: string,
    options: { workspace?: string; dry_run?: boolean } = {},
  ): Promise<YouTubeUploadResponse> {
    return this.json(
      'POST',
      fillPath('/api/v1/social/youtube/campaigns/{id}/upload' satisfies PathWith<'post'>, { id: campaignId }),
      { body: { dry_run: options.dry_run ?? true, ...(options.workspace ? { workspace: options.workspace } : {}) } },
    );
  }

  ingestYouTubeComments(
    campaignId: string,
    input: { project_id?: string; comments: Array<{ id?: string; author: string; text: string }> },
  ): Promise<YouTubeIngestCommentsResponse> {
    return this.json(
      'POST',
      fillPath('/api/v1/social/youtube/campaigns/{id}/ingest-comments' satisfies PathWith<'post'>, { id: campaignId }),
      { body: input },
    );
  }

  // --- Mobile Companion Pairing (/api/v1/mobile/*) ---

  createMobilePairing(ttlSeconds?: number): Promise<MobilePairCreateResponse> {
    return this.json('POST', '/api/v1/mobile/pair/create', {
      body: ttlSeconds ? { ttl_seconds: ttlSeconds } : {},
    });
  }

  listMobileDevices(): Promise<PairedDevice[]> {
    return this.json('GET', '/api/v1/mobile/devices');
  }

  revokeMobileDevice(deviceId: string): Promise<MobileDeviceRevokeResponse> {
    return this.json('POST', fillPath('/api/v1/mobile/devices/{device_id}/revoke', { device_id: deviceId }), {
      body: {},
    });
  }

  // --- Legacy catalog/swarm methods kept for existing data hooks ---

  tools(): Promise<ToolsResponse> {
    return this.json('GET', '/api/v1/tools');
  }

  async providers(): Promise<ProvidersResponse> {
    const [cli, modelSettings] = await Promise.all([
      this.cliProviders().catch(() => [] as ModelSettingsCliStatus[]),
      this.modelSettings().catch(() => null),
    ]);
    const list: ProvidersResponse['providers'] = [];
    const seen = new Set<string>();
    for (const item of Array.isArray(cli) ? cli : []) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
      seen.add(item.id);
      const launchable = item.id === 'cursor-agent' ? item.launchable === true : item.launchable !== false;
      list.push({
        id: item.id,
        available: Boolean(item.installed) && launchable,
        bin: item.exec || undefined,
        display_name: item.name,
      });
    }
    if (modelSettings && typeof modelSettings === 'object') {
      const configured = new Set(
        Array.isArray(modelSettings.configured_providers) ? modelSettings.configured_providers : [],
      );
      if (modelSettings.active_provider) configured.add(modelSettings.active_provider);
      for (const preset of Array.isArray(modelSettings.providers) ? modelSettings.providers : []) {
        if (!preset || typeof preset !== 'object' || typeof preset.id !== 'string') continue;
        if (seen.has(preset.id)) continue;
        seen.add(preset.id);
        list.push({
          id: preset.id,
          available: configured.has(preset.id) || !preset.requires_api_key,
          display_name: preset.name,
        });
      }
    }
    return { ok: true, providers: list };
  }

  async models(provider?: string): Promise<ModelsResponse> {
    if (provider?.trim()) {
      const catalog = await this.providerModels(provider.trim()).catch(() => ({ provider, models: [] }));
      return {
        ok: true,
        models: (catalog.models ?? []).map((entry) => ({
          runner: catalog.provider || provider.trim(),
          profile: entry.name || entry.id,
          model: entry.id,
        })),
      };
    }
    const settings = await this.modelSettings().catch(() => null);
    if (!settings) return { ok: true, models: [] };
    const entries: ModelsResponse['models'] = [];
    for (const [runner, profile] of Object.entries(settings.profiles ?? {})) {
      if (profile.model) {
        entries.push({ runner, profile: 'saved', model: profile.model });
      }
    }
    return { ok: true, models: entries };
  }

  swarms(): Promise<SwarmListResponse> {
    return this.json('GET', '/api/v1/swarms');
  }

  swarmRecipes(): Promise<SwarmRecipesResponse> {
    return this.json('GET', '/api/v1/swarms/recipes');
  }

  swarmRun(id: string): Promise<SwarmRunResponse> {
    return this.json('GET', fillPath('/api/v1/swarms/runs/{id}', { id }));
  }

  approveSwarm(id: string): Promise<SwarmActionResponse> {
    return this.json('POST', fillPath('/api/v1/swarms/runs/{id}/approve', { id }));
  }

  rejectSwarm(id: string): Promise<SwarmActionResponse> {
    return this.json('POST', fillPath('/api/v1/swarms/runs/{id}/reject', { id }));
  }

  stopSwarm(id: string): Promise<SwarmActionResponse> {
    return this.json('POST', fillPath('/api/v1/swarms/runs/{id}/stop', { id }));
  }

  // --- Clean-Slate SQLite Core: Presets (/api/v1/presets*) ---

  listPresets(): Promise<PresetListResponse> {
    return this.json('GET', '/api/v1/presets');
  }

  getPreset(id: string): Promise<PresetResponse> {
    return this.json('GET', fillPath('/api/v1/presets/{id}', { id }));
  }

  createPreset(input: PresetInput): Promise<PresetResponse> {
    return this.json('POST', '/api/v1/presets', { body: input });
  }

  updatePreset(id: string, input: PresetInput): Promise<PresetResponse> {
    return this.json('PUT', fillPath('/api/v1/presets/{id}', { id }), { body: input });
  }

  deletePreset(id: string): Promise<{ ok: boolean; deleted?: string }> {
    return this.json('DELETE', fillPath('/api/v1/presets/{id}', { id }));
  }

  seedDefaultPresets(): Promise<PresetSeedResponse> {
    return this.json('POST', '/api/v1/presets/seed-defaults');
  }

  // --- Clean-Slate SQLite Core: Opt-In Project Memories (/api/v1/projects/:id/memories*) ---

  listProjectMemories(projectId: string): Promise<ProjectMemoryListResponse> {
    return this.json('GET', fillPath('/api/v1/projects/{id}/memories', { id: projectId }));
  }

  searchProjectMemories(projectId: string, q: string, limit?: number): Promise<ProjectMemoryListResponse> {
    const query: Record<string, string> = { q };
    if (limit !== undefined) query.limit = String(limit);
    return this.json('GET', fillPath('/api/v1/projects/{id}/memories/search', { id: projectId }), { query });
  }

  createProjectMemory(projectId: string, input: ProjectMemoryInput): Promise<ProjectMemoryResponse> {
    return this.json('POST', fillPath('/api/v1/projects/{id}/memories', { id: projectId }), { body: input });
  }

  updateProjectMemory(projectId: string, memoryId: string, input: ProjectMemoryInput): Promise<ProjectMemoryResponse> {
    return this.json(
      'PUT',
      fillPath('/api/v1/projects/{id}/memories/{memory_id}', { id: projectId, memory_id: memoryId }),
      {
        body: input,
      },
    );
  }

  deleteProjectMemory(projectId: string, memoryId: string): Promise<{ ok: boolean; deleted?: string }> {
    return this.json(
      'DELETE',
      fillPath('/api/v1/projects/{id}/memories/{memory_id}', { id: projectId, memory_id: memoryId }),
    );
  }

  updateProjectMemorySettings(
    projectId: string,
    input: ProjectMemorySettingsInput,
  ): Promise<ProjectMemorySettingsResponse> {
    return this.json('PATCH', fillPath('/api/v1/projects/{id}/memory-settings', { id: projectId }), { body: input });
  }

  // --- Clean-Slate SQLite Core: Automations (/api/v1/automations*) ---

  listAutomations(): Promise<AutomationListResponse> {
    return this.json('GET', '/api/v1/automations');
  }

  getAutomation(id: string): Promise<AutomationResponse> {
    return this.json('GET', fillPath('/api/v1/automations/{id}', { id }));
  }

  createAutomation(input: AutomationInput): Promise<AutomationResponse> {
    return this.json('POST', '/api/v1/automations', { body: input });
  }

  updateAutomation(id: string, input: AutomationInput): Promise<AutomationResponse> {
    return this.json('PUT', fillPath('/api/v1/automations/{id}', { id }), { body: input });
  }

  deleteAutomation(id: string): Promise<{ ok: boolean; deleted?: string }> {
    return this.json('DELETE', fillPath('/api/v1/automations/{id}', { id }));
  }

  runAutomation(id: string): Promise<AutomationRunResponse> {
    return this.json('POST', fillPath('/api/v1/automations/{id}/run', { id }));
  }

  listAutomationRuns(id: string): Promise<AutomationRunsResponse> {
    return this.json('GET', fillPath('/api/v1/automations/{id}/runs', { id }));
  }

  // --- Unified Autopilots (/api/v1/autopilots*) ---

  listAutopilots(params: { project_id?: string } = {}): Promise<AutomationListResponse> {
    const query: Record<string, string> = {};
    if (params.project_id) query['project_id'] = params.project_id;
    return this.json('GET', '/api/v1/autopilots', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  getAutopilot(id: string): Promise<AutomationResponse> {
    return this.json('GET', fillPath('/api/v1/autopilots/{id}', { id }));
  }

  createAutopilot(input: AutomationInput): Promise<AutomationResponse> {
    return this.json('POST', '/api/v1/autopilots', { body: input });
  }

  updateAutopilot(id: string, input: AutomationInput): Promise<AutomationResponse> {
    return this.json('PUT', fillPath('/api/v1/autopilots/{id}', { id }), { body: input });
  }

  deleteAutopilot(id: string): Promise<{ ok: boolean; deleted?: string }> {
    return this.json('DELETE', fillPath('/api/v1/autopilots/{id}', { id }));
  }

  runAutopilot(id: string): Promise<AutomationRunResponse> {
    return this.json('POST', fillPath('/api/v1/autopilots/{id}/trigger', { id }), { body: {} });
  }

  listAutopilotRuns(id: string): Promise<AutomationRunsResponse> {
    return this.json('GET', fillPath('/api/v1/autopilots/{id}/runs', { id }));
  }

  previewAutopilotNextRuns(
    id: string,
    params: { count?: number; timezone?: string; cron_expr?: string } = {},
  ): Promise<AutopilotNextRunsResponse> {
    const query: Record<string, string> = {};
    if (params.count !== undefined) query['count'] = String(params.count);
    if (params.timezone) query['timezone'] = params.timezone;
    if (params.cron_expr) query['cron_expr'] = params.cron_expr;
    return this.json('GET', fillPath('/api/v1/autopilots/{id}/next-runs', { id }), {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  rotateAutopilotSecret(id: string): Promise<AutopilotRotateSecretResponse> {
    return this.json('POST', fillPath('/api/v1/autopilots/{id}/rotate-secret', { id }), { body: {} });
  }

  replayAutopilotRun(id: string, runId: string): Promise<AutomationRunResponse> {
    return this.json('POST', fillPath('/api/v1/autopilots/{id}/runs/{runId}/replay', { id, runId }), {
      body: {},
    });
  }

  // --- Clean-Slate SQLite Core: Manifest & Artifact GC (/api/v1/manifest/*, /api/v1/gc) ---

  exportManifest(): Promise<CleanSlateManifest> {
    return this.json('GET', '/api/v1/manifest/export');
  }

  async exportManifestYaml(): Promise<string> {
    const response = await this.send('GET', '/api/v1/manifest/export', { query: { format: 'yaml' } });
    return response.text();
  }

  applyManifest(manifest: CleanSlateManifest): Promise<ManifestApplyResult> {
    return this.json('POST', '/api/v1/manifest/apply', { body: manifest });
  }

  runArtifactGc(input: ArtifactGCInput = {}): Promise<ArtifactGCResult> {
    return this.json('POST', '/api/v1/gc', { body: input });
  }

  // --- Global Veasel Management Assistant (/api/v1/assistant/*) ---

  getAssistantSession(sessionId?: string): Promise<AssistantSessionResponse> {
    return this.json('GET', '/api/v1/assistant/session' satisfies PathWith<'get'>, {
      query: sessionId ? { session_id: sessionId } : undefined,
    });
  }

  listAssistantSessions(): Promise<AssistantSessionsListResponse> {
    return this.json('GET', '/api/v1/assistant/sessions');
  }

  createAssistantSession(input: AssistantCreateSessionInput = {}): Promise<AssistantSessionResponse> {
    return this.json('POST', '/api/v1/assistant/sessions', { body: input });
  }

  renameAssistantSession(id: string, title: string): Promise<AssistantRenameSessionResponse> {
    return this.json('PATCH', `/api/v1/assistant/sessions/${encodeURIComponent(id)}`, { body: { title } });
  }

  updateSessionPreferences(id: string, patch: SessionPreferencesPatchInput): Promise<AssistantSession> {
    return this.json('PATCH', `/api/v1/sessions/${encodeURIComponent(id)}`, { body: patch });
  }

  deleteAssistantSession(id: string): Promise<AssistantDeleteSessionResponse> {
    return this.json('DELETE', `/api/v1/assistant/sessions/${encodeURIComponent(id)}`);
  }

  resetAssistantSession(): Promise<AssistantResetResponse> {
    return this.json('POST', '/api/v1/assistant/session/reset' satisfies PathWith<'post'>, { body: {} });
  }

  sendAssistantMessage(
    input: AssistantSendMessageInput,
    options: { preferAsync?: boolean } = {},
  ): Promise<AssistantSendMessageResponse> {
    return this.json('POST', '/api/v1/assistant/messages' satisfies PathWith<'post'>, {
      body: input,
      headers: options.preferAsync ? { Prefer: 'respond-async' } : undefined,
    });
  }

  getAssistantState(): Promise<AssistantStateResponse> {
    return this.json('GET', '/api/v1/assistant/state' satisfies PathWith<'get'>);
  }

  syncAssistantManifest(): Promise<AssistantManifestSyncResponse> {
    return this.json('POST', '/api/v1/assistant/manifest/sync' satisfies PathWith<'post'>, { body: {} });
  }

  listAssistantActivity(sessionId: string, limit = 50): Promise<AssistantActivityPage> {
    return this.json('GET', '/api/v1/activity', {
      query: { session_id: sessionId, limit: String(limit) },
    });
  }

  cancelSessionOperation(sessionId: string, operationId: string): Promise<{ ok?: boolean }> {
    return this.json(
      'POST',
      fillPath('/api/v1/sessions/{id}/operations/{operation_id}/cancel' satisfies PathWith<'post'>, {
        id: sessionId,
        operation_id: operationId,
      }),
      { body: {} },
    );
  }

  getSessionOperation(sessionId: string, operationId: string): Promise<AssistantSessionOperation> {
    return this.json(
      'GET',
      fillPath('/api/v1/sessions/{id}/operations/{operation_id}' satisfies PathWith<'get'>, {
        id: sessionId,
        operation_id: operationId,
      }),
    );
  }

  // --- Ops Kanban Board (/api/v1/board/*) ---

  listBoardIssues(params: { project_id?: string; status?: string } = {}): Promise<BoardIssuesResponse> {
    const query: Record<string, string> = {};
    if (params.project_id) query['project_id'] = params.project_id;
    if (params.status) query['status'] = params.status;
    return this.json('GET', '/api/v1/board/issues', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  getBoardIssue(id: string): Promise<BoardIssueResponse> {
    return this.json('GET', fillPath('/api/v1/board/issues/{id}', { id }));
  }

  createBoardIssue(input: CreateBoardIssueInput): Promise<BoardIssueResponse> {
    return this.json('POST', '/api/v1/board/issues', { body: input });
  }

  updateBoardIssue(id: string, patch: BoardIssuePatch): Promise<BoardIssueResponse> {
    return this.json('PATCH', fillPath('/api/v1/board/issues/{id}', { id }), { body: patch });
  }

  deleteBoardIssue(id: string): Promise<BoardIssueDeleteResponse> {
    return this.json('DELETE', fillPath('/api/v1/board/issues/{id}', { id }));
  }

  listBoardIssueComments(id: string): Promise<BoardIssueCommentsResponse> {
    return this.json('GET', fillPath('/api/v1/board/issues/{id}/comments', { id }));
  }

  addBoardIssueComment(id: string, input: CreateBoardIssueCommentInput): Promise<BoardIssueCommentResponse> {
    return this.json('POST', fillPath('/api/v1/board/issues/{id}/comments', { id }), { body: input });
  }

  scheduleBoardIssueWakeup(id: string, input: ScheduleBoardIssueWakeupInput = {}): Promise<BoardIssueResponse> {
    return this.json('POST', fillPath('/api/v1/board/issues/{id}/wakeup', { id }), { body: input });
  }

  listDueBoardWakeups(params: { project_id?: string; as_of?: string } = {}): Promise<BoardWakeupsResponse> {
    const query: Record<string, string> = {};
    if (params.project_id) query['project_id'] = params.project_id;
    if (params.as_of) query['as_of'] = params.as_of;
    return this.json('GET', '/api/v1/board/wakeups/due', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  // --- Governance Budgets & Behavioral Circuit Breakers (/api/v1/governance/*) ---

  listGovernanceBudgets(params: { scope_kind?: string; scope_id?: string } = {}): Promise<GovernanceBudgetsResponse> {
    const query: Record<string, string> = {};
    if (params.scope_kind) query['scope_kind'] = params.scope_kind;
    if (params.scope_id) query['scope_id'] = params.scope_id;
    return this.json('GET', '/api/v1/governance/budgets', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  createGovernanceBudget(input: BudgetPolicyInput): Promise<GovernanceBudgetResponse> {
    return this.json('POST', '/api/v1/governance/budgets', { body: input });
  }

  updateGovernanceBudget(input: BudgetPolicyInput): Promise<GovernanceBudgetResponse> {
    return this.json('PUT', '/api/v1/governance/budgets', { body: input });
  }

  deleteGovernanceBudget(id: string): Promise<GovernanceBudgetDeleteResponse> {
    return this.json('DELETE', '/api/v1/governance/budgets', {
      query: { id },
    });
  }

  listGovernanceBreakers(
    params: { session_id?: string; include_resolved?: boolean } = {},
  ): Promise<GovernanceBreakersResponse> {
    const query: Record<string, string> = {};
    if (params.session_id) query['session_id'] = params.session_id;
    if (params.include_resolved !== undefined) {
      query['include_resolved'] = params.include_resolved ? 'true' : 'false';
    }
    return this.json('GET', '/api/v1/governance/breakers', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  resolveGovernanceBreaker(id: string): Promise<GovernanceBreakerEventResponse> {
    return this.json('POST', fillPath('/api/v1/governance/breakers/{id}/resolve', { id }), { body: {} });
  }

  // --- Project Activity Replay (/api/v1/projects/:id/activity) ---

  listProjectActivity(projectId: string, params: ProjectActivityQuery = {}): Promise<ProjectActivityPage> {
    const query: Record<string, string> = {};
    if (params.session_id) query['session_id'] = params.session_id;
    if (params.person_id) query['person_id'] = params.person_id;
    if (params.issue_id) query['issue_id'] = params.issue_id;
    if (params.event_kind) query['event_kind'] = params.event_kind;
    if (params.after !== undefined) query['after'] = String(params.after);
    if (params.before !== undefined) query['before'] = String(params.before);
    if (params.limit !== undefined) query['limit'] = String(params.limit);
    return this.json('GET', fillPath('/api/v1/projects/{id}/activity', { id: projectId }), {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  // --- Board Workflows, Transitions, Trigger Preview, Analytics, and Provider CLI Quotas ---

  getBoardWorkflow(projectId: string): Promise<BoardWorkflowResponse> {
    return this.json('GET', fillPath('/api/v1/board/workflows/{projectId}', { projectId }));
  }

  updateBoardWorkflow(projectId: string, workflow: Partial<BoardProjectWorkflow>): Promise<BoardWorkflowResponse> {
    return this.json('PUT', fillPath('/api/v1/board/workflows/{projectId}', { projectId }), { body: workflow });
  }

  transitionBoardIssue(issueId: string, input: BoardIssueTransitionInput): Promise<BoardIssueTransitionResponse> {
    return this.json('POST', fillPath('/api/v1/board/issues/{id}/transition', { id: issueId }), {
      body: input,
    });
  }

  previewBoardIssueTrigger(
    issueId: string,
    input: BoardTriggerPreviewInput | string,
  ): Promise<BoardTriggerPreviewResponse> {
    const body = typeof input === 'string' ? { body: input } : input;
    return this.json('POST', fillPath('/api/v1/board/issues/{id}/trigger-preview', { id: issueId }), {
      body,
    });
  }

  getAnalyticsSummary(
    params: { project_id?: string; window?: '7d' | '30d' | string } = {},
  ): Promise<AnalyticsSummaryResponse> {
    const query: Record<string, string> = {};
    if (params.project_id) query['project_id'] = params.project_id;
    if (params.window) query['window'] = params.window;
    return this.json('GET', '/api/v1/analytics/summary', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  getProviderCliQuotas(): Promise<ProviderCliQuotasResponse> {
    return this.json('GET', '/api/v1/providers/cli/quotas');
  }

  // --- M1 Parity Routes (Compaction, Checkpoints, Deterministic Review, Triage, ATIF Evals) ---

  compactSession(sessionId: string, input?: SessionCompactInput): Promise<SessionCompactionResponse> {
    return this.json('POST', fillPath('/api/v1/sessions/{id}/compact' satisfies PathWith<'post'>, { id: sessionId }), {
      body: input ?? {},
    });
  }

  getTriageReport(
    params: { audience?: 'all' | 'individual' | 'team' | 'homelab'; skip_cli_probes?: boolean } = {},
  ): Promise<TriageReport> {
    const query: Record<string, string> = {};
    if (params.audience) query['audience'] = params.audience;
    if (params.skip_cli_probes !== undefined) query['skip_cli_probes'] = params.skip_cli_probes ? 'true' : 'false';
    return this.json('GET', '/api/v1/triage' satisfies PathWith<'get'>, {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  listSessionCheckpoints(sessionId: string, limit?: number): Promise<ShadowCheckpointListResponse> {
    return this.json(
      'GET',
      fillPath('/api/v1/sessions/{id}/checkpoints' satisfies PathWith<'get'>, { id: sessionId }),
      {
        query: limit !== undefined ? { limit: String(limit) } : undefined,
      },
    );
  }

  createSessionCheckpoint(sessionId: string, input?: ShadowCheckpointCreateInput): Promise<ShadowCheckpointInfo> {
    return this.json(
      'POST',
      fillPath('/api/v1/sessions/{id}/checkpoints' satisfies PathWith<'post'>, { id: sessionId }),
      { body: input ?? {} },
    );
  }

  restoreSessionCheckpoint(sessionId: string, cpId: string): Promise<ShadowCheckpointRestoreResult> {
    return this.json(
      'POST',
      fillPath('/api/v1/sessions/{id}/checkpoints/{cp_id}/restore' satisfies PathWith<'post'>, {
        id: sessionId,
        cp_id: cpId,
      }),
      { body: {} },
    );
  }

  pruneSessionCheckpoints(sessionId: string, input?: ShadowCheckpointPruneInput): Promise<ShadowCheckpointPruneResult> {
    return this.json(
      'POST',
      fillPath('/api/v1/sessions/{id}/checkpoints/prune' satisfies PathWith<'post'>, { id: sessionId }),
      { body: input ?? {} },
    );
  }

  reviewSessionGit(sessionId: string, input?: WorkspaceGitReviewInput): Promise<ReviewReport> {
    return this.json(
      'POST',
      fillPath('/api/v1/sessions/{id}/workspace/git/review' satisfies PathWith<'post'>, { id: sessionId }),
      { body: input ?? {} },
    );
  }

  inspectEval(input: EvalInspectInput): Promise<EvalTraceSummary> {
    return this.json('POST', '/api/v1/evals/inspect' satisfies PathWith<'post'>, { body: input });
  }

  gradeEval(input: EvalGradeInput): Promise<EvalGradeReport> {
    return this.json('POST', '/api/v1/evals/grade' satisfies PathWith<'post'>, { body: input });
  }

  scoreEval(input: EvalScoreInput): Promise<EvalScoreReport> {
    return this.json('POST', '/api/v1/evals/score' satisfies PathWith<'post'>, { body: input });
  }

  exportEval(input: EvalExportInput): Promise<EvalOtlpExportResponse> {
    return this.json('POST', '/api/v1/evals/export' satisfies PathWith<'post'>, { body: input });
  }

  // --- M3 Parity Routes (Auth Rotate, MCP CRUD/Credentials/OAuth/Registry, Skills, Components/ExtHost, Goals, Tasks, Bots, Worktrees, Org Chart/Blueprints) ---

  rotateAuthToken(): Promise<AuthRotationResponse> {
    return this.json('POST', '/api/v1/auth/rotate', { body: {} });
  }

  upsertMcpServer(input: ConfiguredMcpServerInput): Promise<ConfiguredMcpServerView> {
    return this.json('POST', '/api/v1/mcp-servers', { body: input });
  }

  removeMcpServer(name: string, options: { scope?: string; directory?: string } = {}): Promise<ConfiguredMcpRemoval> {
    const query: Record<string, string> = {};
    if (options.scope) query['scope'] = options.scope;
    if (options.directory) query['directory'] = options.directory;
    return this.json('DELETE', fillPath('/api/v1/mcp-servers/{name}', { name }), {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  listMcpCredentials(): Promise<McpCredentialCatalog> {
    return this.json('GET', '/api/v1/mcp-credentials');
  }

  upsertMcpCredential(input: McpCredentialInput): Promise<McpCredentialView> {
    return this.json('POST', '/api/v1/mcp-credentials', { body: input });
  }

  removeMcpCredential(name: string): Promise<McpCredentialRemoval> {
    return this.json('DELETE', fillPath('/api/v1/mcp-credentials/{name}', { name }));
  }

  authorizeMcpOAuth(input: McpOAuthAuthorizeInput): Promise<McpOAuthAuthorizeView> {
    return this.json('POST', '/api/v1/mcp-oauth/authorize', { body: input });
  }

  completeMcpOAuth(input: McpOAuthCompleteInput): Promise<McpCredentialView> {
    return this.json('POST', '/api/v1/mcp-oauth/complete', { body: input });
  }

  refreshMcpOAuth(credential: string): Promise<McpCredentialView> {
    return this.json('POST', '/api/v1/mcp-oauth/refresh', { body: { credential } });
  }

  revokeMcpOAuthRefresh(credential: string): Promise<McpOAuthRefreshClearResult> {
    return this.json('DELETE', '/api/v1/mcp-oauth/refresh', { body: { credential } });
  }

  validateMcpRegistry(params: {
    url?: string;
    name?: string;
    version?: string;
    expected_sha256?: string;
  }): Promise<McpRegistryValidationResult> {
    const query: Record<string, string> = {};
    if (params.url) query['url'] = params.url;
    if (params.name) query['name'] = params.name;
    if (params.version) query['version'] = params.version;
    if (params.expected_sha256) query['expected_sha256'] = params.expected_sha256;
    return this.json('GET', '/api/v1/mcp/registry/validate', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  parseMcpRegistry(
    document: string | Record<string, unknown>,
    expectedSha256?: string,
  ): Promise<McpRegistryParseResult> {
    return this.json('POST', '/api/v1/mcp/registry/parse', {
      query: expectedSha256 ? { expected_sha256: expectedSha256 } : undefined,
      body: typeof document === 'string' ? { server_json: document } : document,
    });
  }

  importSkillFromUrl(input: SkillUrlImportInput): Promise<ImportedUrlSkillResponse> {
    return this.json('POST', '/api/v1/skills/import-url', { body: input });
  }

  refreshSkill(id: string): Promise<ImportedUrlSkillResponse> {
    return this.json('POST', fillPath('/api/v1/skills/{id}/refresh', { id }), { body: {} });
  }

  listPluginComponents(): Promise<PluginComponentCatalog> {
    return this.json('GET', '/api/v1/plugins/components');
  }

  setPluginComponentEnabled(input: PluginComponentToggleInput): Promise<PluginComponentView> {
    return this.json('PATCH', '/api/v1/plugins/components', { body: input });
  }

  listExtensions(): Promise<ExtensionCatalogWithHost> {
    return this.json('GET', '/api/v1/extensions');
  }

  getExtensionHost(): Promise<ExtensionHostStatus> {
    return this.json('GET', '/api/v1/extensions/host');
  }

  activateExtension(input: {
    extension_id?: string;
    event?: string;
    session_id?: string;
    directory?: string;
  }): Promise<ExtensionActivationResult> {
    return this.json('POST', '/api/v1/extensions/activate', { body: input });
  }

  executeExtensionCommand(input: {
    command: string;
    args?: unknown[];
    session_id?: string;
    directory?: string;
  }): Promise<ExtensionCommandResult> {
    return this.json('POST', '/api/v1/extensions/commands/execute', { body: input });
  }

  restartExtensionHost(input?: { session_id?: string; directory?: string }): Promise<ExtensionHostStatus> {
    return this.json('POST', '/api/v1/extensions/host/restart', { body: input ?? {} });
  }

  stopExtensionHost(): Promise<ExtensionHostStatus> {
    return this.json('POST', '/api/v1/extensions/host/stop', { body: {} });
  }

  listAdminWorktrees(
    params: { directory?: string; project_id?: string } = {},
  ): Promise<WorkspaceWorktreesAdminResponse> {
    const query: Record<string, string> = {};
    if (params.directory) query['directory'] = params.directory;
    if (params.project_id) query['project_id'] = params.project_id;
    return this.json('GET', '/api/v1/worktrees/admin', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  listGoals(): Promise<GoalAdmittedSummary[]> {
    return this.json('GET', '/api/v1/goals');
  }

  admitGoal(goal: GoalAdmission): Promise<GoalAdmission> {
    return this.json('POST', '/api/v1/goals', { body: goal });
  }

  getGoal(id: string): Promise<GoalAdmission> {
    return this.json('GET', fillPath('/api/v1/goals/{id}', { id }));
  }

  getGoalPreflight(id: string): Promise<GoalPreflightReport> {
    return this.json('GET', fillPath('/api/v1/goals/{id}/preflight', { id }));
  }

  getGoalTasks(id: string): Promise<GoalTasksProjection> {
    return this.json('GET', fillPath('/api/v1/goals/{id}/tasks', { id }));
  }

  startGoalTask(goalId: string, taskId: string, input: GoalTaskStartRequest): Promise<GoalTaskDispatchResponse> {
    return this.json('POST', fillPath('/api/v1/goals/{id}/tasks/{task_id}/start', { id: goalId, task_id: taskId }), {
      body: input,
    });
  }

  acceptGoalTask(goalId: string, taskId: string, input: GoalTaskAcceptanceRequest): Promise<Record<string, unknown>> {
    return this.json('POST', fillPath('/api/v1/goals/{id}/tasks/{task_id}/accept', { id: goalId, task_id: taskId }), {
      body: input,
    });
  }

  acceptGoalTaskArtifact(
    goalId: string,
    taskId: string,
    input: GoalNonGitAcceptanceRequest,
  ): Promise<Record<string, unknown>> {
    return this.json(
      'POST',
      fillPath('/api/v1/goals/{id}/tasks/{task_id}/accept-artifact', { id: goalId, task_id: taskId }),
      { body: input },
    );
  }

  getGoalTaskReceipts(goalId: string, taskId: string, attempt: number): Promise<GoalTaskReceiptProjection> {
    return this.json(
      'GET',
      fillPath('/api/v1/goals/{id}/tasks/{task_id}/attempts/{attempt}/receipts', {
        id: goalId,
        task_id: taskId,
        attempt: String(attempt),
      }),
    );
  }

  listWorkTasks(params: { status?: string; goal_id?: string; team_id?: string } = {}): Promise<WorkTask[]> {
    const query: Record<string, string> = {};
    if (params.status) query['status'] = params.status;
    if (params.goal_id) query['goal_id'] = params.goal_id;
    if (params.team_id) query['team_id'] = params.team_id;
    return this.json('GET', '/api/v1/tasks', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  createWorkTask(input: WorkTaskCreateInput): Promise<WorkTask> {
    return this.json('POST', '/api/v1/tasks', { body: input });
  }

  listReadyWorkTasks(params: { goal_id?: string; team_id?: string } = {}): Promise<WorkTask[]> {
    const query: Record<string, string> = {};
    if (params.goal_id) query['goal_id'] = params.goal_id;
    if (params.team_id) query['team_id'] = params.team_id;
    return this.json('GET', '/api/v1/tasks/ready', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  getWorkTaskGraph(params: { goal_id?: string; team_id?: string } = {}): Promise<WorkTaskGraph> {
    const query: Record<string, string> = {};
    if (params.goal_id) query['goal_id'] = params.goal_id;
    if (params.team_id) query['team_id'] = params.team_id;
    return this.json('GET', '/api/v1/tasks/graph', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  addWorkTaskEdge(taskId: string, dependsOnTaskId: string): Promise<WorkTask> {
    return this.json('POST', fillPath('/api/v1/tasks/{id}/edges', { id: taskId }), {
      body: { depends_on_task_id: dependsOnTaskId },
    });
  }

  claimWorkTask(taskId: string, input: WorkTaskClaimInput): Promise<WorkTask> {
    return this.json('POST', fillPath('/api/v1/tasks/{id}/claim', { id: taskId }), { body: input });
  }

  heartbeatWorkTask(taskId: string, input: { worker_id?: string; lease_seconds?: number } = {}): Promise<WorkTask> {
    return this.json('POST', fillPath('/api/v1/tasks/{id}/heartbeat', { id: taskId }), { body: input });
  }

  blockWorkTask(taskId: string, reason?: string): Promise<WorkTask> {
    return this.json('POST', fillPath('/api/v1/tasks/{id}/block', { id: taskId }), {
      body: reason ? { reason } : {},
    });
  }

  completeWorkTask(taskId: string, workerId?: string): Promise<WorkTask> {
    return this.json('POST', fillPath('/api/v1/tasks/{id}/done', { id: taskId }), {
      body: workerId ? { worker_id: workerId } : {},
    });
  }

  listBotGateways(): Promise<BotGatewayListResponse> {
    return this.json('GET', '/api/v1/bots/gateways');
  }

  createBotGateway(input: BotGatewayInput): Promise<BotGatewayResponse> {
    return this.json('POST', '/api/v1/bots/gateways', { body: input });
  }

  getBotGateway(id: string): Promise<BotGatewayResponse> {
    return this.json('GET', fillPath('/api/v1/bots/gateways/{id}', { id }));
  }

  deleteBotGateway(id: string): Promise<BotGatewayDeleteResponse> {
    return this.json('DELETE', fillPath('/api/v1/bots/gateways/{id}', { id }));
  }

  peopleOrgChart(params: {
    workspace: string;
    org_id?: string;
    department?: string;
    person_id?: string;
  }): Promise<PeopleOrgChartResponse> {
    const query: Record<string, string> = { workspace: params.workspace };
    if (params.org_id) query['org_id'] = params.org_id;
    if (params.department) query['department'] = params.department;
    if (params.person_id) query['person_id'] = params.person_id;
    return this.json('GET', '/api/v1/people/org-chart', { query });
  }

  listCompanyBlueprintTemplates(
    id?: string,
  ): Promise<CompanyBlueprintTemplatesResponse | CompanyBlueprintTemplateResponse> {
    return this.json('GET', '/api/v1/company/blueprint/templates', {
      query: id ? { id } : undefined,
    });
  }

  exportCompanyBlueprint(
    params: {
      workspace?: string;
      org_id?: string;
      name?: string;
      slug?: string;
      description?: string;
      mission?: string;
    } = {},
  ): Promise<CompanyBlueprint> {
    const query: Record<string, string> = {};
    if (params.workspace) query['workspace'] = params.workspace;
    if (params.org_id) query['org_id'] = params.org_id;
    if (params.name) query['name'] = params.name;
    if (params.slug) query['slug'] = params.slug;
    if (params.description) query['description'] = params.description;
    if (params.mission) query['mission'] = params.mission;
    return this.json('GET', '/api/v1/company/blueprint/export', {
      query: Object.keys(query).length > 0 ? query : undefined,
    });
  }

  importCompanyBlueprint(input: {
    workspace?: string;
    org_id?: string;
    template_id?: string;
    blueprint?: CompanyBlueprint;
    dry_run?: boolean;
    allow_permission_modes?: boolean;
    override_permission_mode?: string;
  }): Promise<CompanyBlueprintImportResult> {
    return this.json('POST', '/api/v1/company/blueprint/import', { body: input });
  }
}
