import type { Person, ProjectListEntry } from '../lib/api';

function normalizePath(raw: string): string {
  return raw.replaceAll('\\', '/').replace(/\/+$/, '');
}

const ALWAYS_PROJECT_SCOPED_ROOTS = new Set(['/focus', '/projects', '/code', '/world', '/people']);

const PROJECT_SCOPED_MISSION_TABS = new Set(['', 'fleet', 'board', 'autopilots', 'bots', 'evals']);

/**
 * Returns true only on routes and tabs where changing the global TopBar
 * project selector actively scopes or navigates the view.
 *
 * Hides the selector on org-global or domain-specific surfaces (Governance,
 * Sharing & Nodes, Creative Studio, Social Studio, Providers, Library,
 * Terminal, Studios, Assistant) so the user never sees a dead dropdown.
 */
export function isProjectScopedLocation(pathname: string, search = ''): boolean {
  if (ALWAYS_PROJECT_SCOPED_ROOTS.has(pathname) || pathname.startsWith('/projects/')) {
    return true;
  }
  if (pathname === '/mission-control') {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const rawTab = (params.get('tab') ?? params.get('panel') ?? params.get('modal') ?? '').trim().toLowerCase();
    return PROJECT_SCOPED_MISSION_TABS.has(rawTab);
  }
  return false;
}

export function resolveScopedProject(
  projects: readonly ProjectListEntry[],
  selectedProjectId: string | undefined | null,
): ProjectListEntry | null {
  const clean = (selectedProjectId ?? '').trim();
  if (!clean) return null;
  const low = clean.toLowerCase();
  return (
    projects.find(
      (proj) =>
        proj.id === clean ||
        proj.name === clean ||
        (proj.id ?? '').toLowerCase() === low ||
        proj.name.toLowerCase() === low,
    ) ?? null
  );
}

export function projectMatchPaths(project: ProjectListEntry | null | undefined): string[] {
  if (!project) return [];
  const raw = [
    project.workspace_root,
    project.target,
    ...(project.directories ?? []),
    ...(project.repositories ?? []).map((repo) => repo.path),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (!item || !item.trim()) continue;
    const norm = normalizePath(item.trim());
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

export function pathMatchesProject(
  rawPath: string | undefined | null,
  selectedProjectId: string,
  scopedProject: ProjectListEntry | null | undefined,
): boolean {
  const cleanScope = selectedProjectId.trim();
  if (!cleanScope) return true;
  const candidate = (rawPath ?? '').trim();
  if (!candidate) return false;
  const norm = normalizePath(candidate);
  const lowNorm = norm.toLowerCase();
  const targetPaths = projectMatchPaths(scopedProject);
  if (targetPaths.some((t) => norm === t || norm.startsWith(`${t}/`))) {
    return true;
  }
  const lowScope = cleanScope.toLowerCase();
  const lowId = (scopedProject?.id ?? '').trim().toLowerCase();
  return lowNorm.endsWith(`/${lowScope}`) || (Boolean(lowId) && lowNorm.endsWith(`/${lowId}`));
}

export function projectIdMatches(
  candidateProjectId: string | undefined | null,
  selectedProjectId: string,
  scopedProject: ProjectListEntry | null | undefined,
): boolean {
  const cleanScope = selectedProjectId.trim();
  if (!cleanScope) return true;
  const candidate = (candidateProjectId ?? '').trim().toLowerCase();
  if (!candidate) return false;
  const lowScope = cleanScope.toLowerCase();
  const lowId = (scopedProject?.id ?? '').trim().toLowerCase();
  const lowName = (scopedProject?.name ?? '').trim().toLowerCase();
  return (
    candidate === lowScope || (Boolean(lowId) && candidate === lowId) || (Boolean(lowName) && candidate === lowName)
  );
}

export function threadMatchesProject(
  thread: { cwd?: string | null; projectName?: string | null },
  selectedProjectId: string,
  scopedProject: ProjectListEntry | null | undefined,
): boolean {
  const cleanScope = selectedProjectId.trim();
  if (!cleanScope) return true;
  if (pathMatchesProject(thread.cwd, cleanScope, scopedProject)) {
    return true;
  }
  return projectIdMatches(thread.projectName, cleanScope, scopedProject);
}

export function personMatchesProject(
  person: Pick<Person, 'project_bindings'>,
  selectedProjectId: string,
  scopedProject: ProjectListEntry | null | undefined,
): boolean {
  const cleanScope = selectedProjectId.trim();
  if (!cleanScope) return true;
  const bindings = Array.isArray(person.project_bindings) ? person.project_bindings : [];
  return bindings.some((binding) => projectIdMatches(binding, cleanScope, scopedProject));
}
