import type { ReportKind, SubBody, SubCommand, SubFamily } from '../api';

export type Domain =
  | 'backend'
  | 'jobs'
  | 'memory'
  | 'files'
  | 'inventory'
  | 'doctor'
  | 'matrix'
  | 'diff'
  | 'agents'
  | 'tools'
  | 'providers'
  | 'models'
  | 'projects'
  | 'artifacts'
  | 'attention'
  | 'feedback'
  | 'youtube'
  | 'mobile'
  | 'workspace-packs'
  | 'studios'
  | 'people'
  | 'person-sessions'
  | 'intents'
  | 'creative'
  | 'social'
  | 'board'
  | 'automations'
  | 'governance'
  | 'mission-control'
  | 'focus'
  | 'sessions'
  | 'analytics'
  | 'assistant'
  | SubFamily;

export const qk = {
  domain: (domain: Domain) => [domain] as const,

  backend: {
    health: () => ['backend', 'health'] as const,
    version: () => ['backend', 'version'] as const,
    selfcheck: () => ['backend', 'selfcheck'] as const,
    help: () => ['backend', 'help'] as const,
  },

  jobs: {
    list: () => ['jobs', 'list'] as const,
    log: (id: string) => ['jobs', 'log', id] as const,
    live: (id: string) => ['jobs', 'live', id] as const,
  },

  memory: {
    list: (scope: Record<string, string> = {}) => ['memory', 'list', scope] as const,
    hits: (q: string, scope: Record<string, string> = {}) => ['memory', 'hits', q, scope] as const,
    file: (path: string, scope: Record<string, string> = {}) => ['memory', 'file', path, scope] as const,
  },

  files: {
    list: (path = '', depth = '', project = '') => ['files', 'list', project, path, depth] as const,
    hits: (q: string, project = '') => ['files', 'hits', project, q] as const,
    content: (path: string, project = '') => ['files', 'content', project, path] as const,
  },

  projects: {
    list: (workspace = '') => ['projects', 'list', workspace] as const,
    detail: (id: string, workspace = '') => ['projects', 'detail', id, workspace] as const,
    activity: (id: string, eventKind = '') => ['projects', 'activity', id, eventKind] as const,
    gitStatus: (workspace = '', project = '') => ['projects', 'git-status', workspace, project] as const,
    gitDiff: (workspace = '', project = '', path = '', staged = false) =>
      ['projects', 'git-diff', workspace, project, path, staged] as const,
  },

  board: {
    issues: (projectId = '', status = '') => ['board', 'issues', projectId, status] as const,
    issue: (id: string) => ['board', 'issue', id] as const,
    comments: (issueId: string) => ['board', 'comments', issueId] as const,
    wakeups: (projectId = '') => ['board', 'wakeups', projectId] as const,
  },

  automations: {
    list: () => ['automations', 'list'] as const,
    detail: (id: string) => ['automations', 'detail', id] as const,
    runs: (id: string) => ['automations', 'runs', id] as const,
  },

  governance: {
    budgets: (scopeKind = '', scopeId = '') => ['governance', 'budgets', scopeKind, scopeId] as const,
    breakers: (sessionId = '', includeResolved = false) =>
      ['governance', 'breakers', sessionId, includeResolved] as const,
  },

  artifacts: {
    list: (projectId: string, kind = '', q = '') => ['artifacts', 'list', projectId, kind, q] as const,
  },

  attention: {
    list: (projectId = '', kind = '', status = 'pending') => ['attention', 'list', projectId, kind, status] as const,
  },

  feedback: {
    list: (projectId = '', status = '') => ['feedback', 'list', projectId, status] as const,
    detail: (id: string) => ['feedback', 'detail', id] as const,
  },

  mobile: {
    devices: () => ['mobile', 'devices'] as const,
  },

  workspacePacks: {
    list: (workspace = '') => ['workspace-packs', 'list', workspace] as const,
  },

  studios: {
    list: (workspace = '') => ['studios', 'list', workspace] as const,
    detail: (id: string, workspace = '') => ['studios', 'detail', id, workspace] as const,
    doctor: (id: string, workspace = '') => ['studios', 'doctor', id, workspace] as const,
  },

  people: {
    list: (workspace = '') => ['people', workspace] as const,
    bindings: (workspace = '') => ['people-bindings', workspace] as const,
    sessions: (workspace = '') => ['person-sessions', workspace] as const,
  },

  intents: {
    list: (workspace = '') => ['intents', 'list', workspace] as const,
  },

  creative: {
    projects: (root = '') => ['creative', 'projects', root] as const,
    project: (id: string) => ['creative', 'project', id] as const,
    assets: (q = '', rights = '') => ['creative', 'assets', q, rights] as const,
  },

  social: {
    adapters: () => ['social', 'adapters'] as const,
    accounts: () => ['social', 'accounts'] as const,
    brands: (workspace = '') => ['social', 'brands', workspace] as const,
    status: () => ['social', 'status'] as const,
    campaigns: () => ['social', 'campaigns'] as const,
    youtubeDiagnostics: (accountId: string) => ['youtube', 'diagnostics', accountId] as const,
    metrics: () => ['social', 'metrics'] as const,
    experiments: () => ['social', 'experiments'] as const,
  },

  report: (kind: ReportKind) => [kind, 'report'] as const,

  catalog: {
    agents: (directory = '') => ['agents', 'list', directory] as const,
    librarySkills: (directory = '') => ['skills', 'discovered', directory] as const,
    discoveredSkills: (directory = '') => ['skills', 'discovered', directory] as const,
    pluginLibrary: () => ['plugins', 'library'] as const,
    tools: () => ['tools', 'list'] as const,
    providers: () => ['providers', 'list'] as const,
    cliProviders: () => ['providers', 'cli'] as const,
    modelSettings: () => ['config', 'model'] as const,
    models: (provider = '') => ['models', 'list', provider] as const,
    providerModels: (provider: string) => ['config', 'models', provider] as const,
    mcp: (directory = '') => ['mcp', 'servers', directory] as const,
    mcpServers: (directory = '') => ['mcp', 'servers', directory] as const,
    installReceipts: () => ['inventory', 'install-receipts'] as const,
  },

  loops: {
    list: () => ['loops', 'list'] as const,
    continuous: () => ['loops', 'continuous'] as const,
    lease: (id: string) => ['loops', 'lease', id] as const,
    status: (name: string) => ['loops', 'status', name] as const,
    history: (name: string) => ['loops', 'history', name] as const,
    audit: (name: string) => ['loops', 'audit', name] as const,
    cost: (name: string) => ['loops', 'cost', name] as const,
  },

  swarms: {
    list: () => ['swarms', 'list'] as const,
    recipes: () => ['swarms', 'recipes'] as const,
    run: (id: string) => ['swarms', 'run', id] as const,
  },

  sub: <F extends SubFamily>(family: F, sub: SubCommand<F>, body?: SubBody<F>) =>
    [family, 'sub', sub, body ?? {}] as const,
};
