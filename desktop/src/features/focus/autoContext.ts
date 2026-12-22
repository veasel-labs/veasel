/**
 * Smart default working-context resolution for Focus and Teamwork sessions.
 *
 * Users in multi-repo or universal projects should never be forced to pick a
 * single Git repository before describing a task. In Auto mode, Veasel starts
 * cleanly in the active project/workspace context and live-routes to a
 * matching repository or project when the task clearly names one.
 */

export const AUTO_CONTEXT_VALUE = '__auto__';

/** Both legacy folder entries (`ok`) and Universal Projects (`active`) are launchable. */
export function isStartProjectAvailable(status: string | undefined): boolean {
  return status === 'ok' || status === 'active';
}

export interface StartProjectRepo {
  id?: string;
  name: string;
  path: string;
}

/** A project, repository, or workspace folder a session can run in. */
export interface StartProject {
  id?: string;
  name: string;
  target: string;
  /** Managed multi-repo workspace directory containing symlinks to all project repositories. */
  workspaceRoot?: string;
  status: 'ok' | string;
  kind?: string;
  repositories?: readonly StartProjectRepo[];
  isWorkspaceFallback?: boolean;
}

/** Return the directory a session should launch in for a StartProject. */
export function effectiveStartProjectDirectory(project: StartProject): string {
  const wsRoot = project.workspaceRoot?.trim();
  if (wsRoot && (project.repositories?.length ?? 0) > 1) {
    return wsRoot;
  }
  return project.target.trim();
}

export type AutoContextMode =
  'auto-matched-repo' | 'auto-matched-project' | 'auto-project-scope' | 'auto-workspace' | 'none';

export interface AutoContextResolution {
  mode: AutoContextMode;
  targetProject: StartProject | undefined;
  /** Short badge summary displayed under the context picker. */
  label: string;
  /** Calm explanatory copy telling the user what Veasel will do. */
  detail: string;
  matchedRepoName?: string;
}

function pathBasename(value: string): string {
  const cleaned = value.replace(/[\\/]+$/, '');
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] ?? '';
}

function normalizeKey(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/** Match a project selection by id, display name, or target folder basename. */
export function matchesStartProject(entry: StartProject, query: string): boolean {
  const needle = normalizeKey(query);
  if (!needle) return false;
  if (normalizeKey(entry.id) === needle) return true;
  if (normalizeKey(entry.name) === needle) return true;
  const base = normalizeKey(pathBasename(entry.target));
  return base.length > 0 && base === needle;
}

interface CandidateAlias {
  value: string;
  kind: 'full-path' | 'full' | 'leaf' | 'org';
}

function extractTaskTokens(task: string): Set<string> {
  const tokens = new Set<string>();
  const lower = task.toLowerCase();
  const matches = lower.match(/[a-z0-9][a-z0-9._/-]{1,}/g) ?? [];
  for (const raw of matches) {
    const trimmed = raw.replace(/^[./-]+|[./-]+$/g, '');
    if (trimmed.length >= 3) tokens.add(trimmed);
    const parts = trimmed.split('/').filter(Boolean);
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i] ?? '';
      if (part.length >= 3) tokens.add(part);
      if (i + 1 < parts.length) {
        const pair = `${part}/${parts[i + 1]}`;
        if (pair.length >= 3) tokens.add(pair);
      }
    }
  }
  return tokens;
}

function candidateAliases(name: string, path: string, id?: string): CandidateAlias[] {
  const out = new Map<string, CandidateAlias['kind']>();
  const rank: Record<CandidateAlias['kind'], number> = {
    'full-path': 4,
    full: 3,
    leaf: 2,
    org: 1,
  };
  const add = (value: string | undefined, kind: CandidateAlias['kind']) => {
    const norm = normalizeKey(value);
    if (norm.length < 3) return;
    const prev = out.get(norm);
    if (!prev || rank[kind] > rank[prev]) {
      out.set(norm, kind);
    }
  };

  add(id, 'full');
  const normName = normalizeKey(name);
  if (normName.includes('/')) {
    add(normName, 'full-path');
    const parts = normName.split('/').filter(Boolean);
    const leaf = parts[parts.length - 1];
    if (leaf) add(leaf, 'leaf');
    for (let i = 0; i < parts.length - 1; i += 1) {
      add(parts[i], 'org');
    }
  } else {
    add(normName, 'full');
  }
  add(pathBasename(path), 'leaf');

  return [...out.entries()].map(([value, kind]) => ({ value, kind }));
}

function scoreTaskMatch(tokens: Set<string>, taskLower: string, aliases: readonly CandidateAlias[]): number {
  let best = 0;
  for (const { value: alias, kind } of aliases) {
    if (alias.length < 3) continue;
    const lenBonus = Math.min(alias.length, 20);
    if (tokens.has(alias)) {
      const base = kind === 'full-path' ? 220 : kind === 'full' ? 180 : kind === 'leaf' ? 150 : 60;
      best = Math.max(best, base + lenBonus);
      continue;
    }
    // Match multi-word project names like "Veasel Labs" or "Agent Toolkit", or full org/repo paths inside URLs.
    if ((alias.includes(' ') || kind === 'full-path') && taskLower.includes(alias)) {
      const base = kind === 'full-path' ? 220 : 170;
      best = Math.max(best, base + lenBonus);
    }
  }
  return best;
}

/**
 * Resolve the effective working context when the user leaves Context on
 * `Auto (Veasel decides)`. Pure and deterministic so the UI can live-preview
 * the chosen context as the user types.
 */
export function resolveAutoContext({
  task,
  projects,
  scopedProject,
  workspaceFallback,
}: {
  task: string;
  projects: readonly StartProject[];
  scopedProject?: StartProject;
  workspaceFallback?: StartProject;
}): AutoContextResolution {
  const usable = projects.filter((entry) => isStartProjectAvailable(entry.status) && entry.target.trim().length > 0);
  const taskLower = task.trim().toLowerCase();
  const tokens = taskLower.length > 0 ? extractTaskTokens(taskLower) : new Set<string>();

  // 1. Inside a specific Universal Project: when a managed multi-repo workspace
  //    root exists, always launch in workspaceRoot so all N repos sit side-by-side
  //    in one trusted cwd without biasing toward a single Git repository.
  if (scopedProject && isStartProjectAvailable(scopedProject.status)) {
    const repos = (scopedProject.repositories ?? []).filter((repo) => repo.path.trim().length > 0);
    const hasWorkspaceRoot = Boolean(scopedProject.workspaceRoot?.trim()) && repos.length > 1;
    const projectDir = effectiveStartProjectDirectory(scopedProject);
    const projectTarget: StartProject =
      projectDir && projectDir !== scopedProject.target ? { ...scopedProject, target: projectDir } : scopedProject;

    let bestRepo: StartProjectRepo | undefined;
    if (tokens.size > 0 && repos.length > 0) {
      let bestScore = 0;
      for (const repo of repos) {
        const score = scoreTaskMatch(tokens, taskLower, candidateAliases(repo.name, repo.path, repo.id));
        if (score > bestScore) {
          bestScore = score;
          bestRepo = repo;
        }
      }
    }

    if (hasWorkspaceRoot) {
      return {
        mode: 'auto-project-scope',
        targetProject: projectTarget,
        label: bestRepo
          ? `${scopedProject.name} (${repos.length} repos · ${bestRepo.name})`
          : `All ${repos.length} repos · ${scopedProject.name}`,
        detail: bestRepo
          ? `Starts in the ${scopedProject.name} project workspace with all ${repos.length} repositories side-by-side (including ${bestRepo.name}).`
          : `Starts in the ${scopedProject.name} project workspace with all ${repos.length} repositories side-by-side.`,
        matchedRepoName: bestRepo?.name,
      };
    }

    if (bestRepo) {
      return {
        mode: 'auto-matched-repo',
        targetProject: {
          id: bestRepo.id ?? bestRepo.name,
          name: bestRepo.name,
          target: bestRepo.path,
          status: 'ok',
        },
        label: `Matched ${bestRepo.name}`,
        detail:
          repos.length > 1
            ? `Detected from your task inside ${scopedProject.name}. Starts in ${bestRepo.name} with full access to all ${repos.length} linked repositories.`
            : `Detected from your task inside ${scopedProject.name}. Veasel will start in this repository.`,
        matchedRepoName: bestRepo.name,
      };
    }
    const repoNote =
      repos.length > 1
        ? ` (${repos.length} repos)`
        : repos.length === 0 && scopedProject.kind
          ? ` · ${scopedProject.kind}`
          : '';
    return {
      mode: 'auto-project-scope',
      targetProject: projectTarget,
      label: `Veasel decides · ${scopedProject.name}${repoNote}`,
      detail:
        repos.length > 1
          ? `Works across all ${repos.length} linked repositories in ${scopedProject.name} without restricting you to a single Git repo.`
          : 'Starts in this project context automatically without requiring a separate repository pick.',
    };
  }

  // 2. Global Auto mode: match a specific repo or project mentioned in the task.
  if (tokens.size > 0) {
    let bestCandidate: {
      project: StartProject;
      mode: 'auto-matched-repo' | 'auto-matched-project';
      score: number;
      matchedRepoName?: string;
    } | null = null;
    for (const entry of usable) {
      if (entry.isWorkspaceFallback) continue;
      const entryRepos = (entry.repositories ?? []).filter((repo) => repo.path.trim().length > 0);
      const entryHasWorkspaceRoot = Boolean(entry.workspaceRoot?.trim()) && entryRepos.length > 1;
      const entryDir = effectiveStartProjectDirectory(entry);
      const entryTarget: StartProject = entryDir && entryDir !== entry.target ? { ...entry, target: entryDir } : entry;

      for (const repo of entryRepos) {
        const score = scoreTaskMatch(tokens, taskLower, candidateAliases(repo.name, repo.path, repo.id));
        if (score > (bestCandidate?.score ?? 0)) {
          bestCandidate = entryHasWorkspaceRoot
            ? {
                project: entryTarget,
                mode: 'auto-matched-project',
                score,
                matchedRepoName: repo.name,
              }
            : {
                project: {
                  id: repo.id ?? repo.name,
                  name: repo.name,
                  target: repo.path,
                  status: 'ok',
                },
                mode: 'auto-matched-repo',
                score,
                matchedRepoName: repo.name,
              };
        }
      }
      const projectScore = scoreTaskMatch(tokens, taskLower, candidateAliases(entry.name, entry.target, entry.id));
      if (projectScore > (bestCandidate?.score ?? 0)) {
        bestCandidate = {
          project: entryTarget,
          mode: 'auto-matched-project',
          score: projectScore,
        };
      }
    }
    if (bestCandidate) {
      const repoCount = bestCandidate.project.repositories?.length ?? 0;
      const usesWorkspaceRoot = Boolean(bestCandidate.project.workspaceRoot?.trim()) && repoCount > 1;
      return {
        mode: bestCandidate.mode,
        targetProject: bestCandidate.project,
        label: usesWorkspaceRoot
          ? `Matched ${bestCandidate.project.name} (${repoCount} repos)`
          : `Matched ${bestCandidate.project.name}`,
        detail: usesWorkspaceRoot
          ? `Detected from your task. Starts in the ${bestCandidate.project.name} project workspace with all ${repoCount} repositories side-by-side.`
          : 'Detected from your task. Veasel will start here and can still reference other workspace projects.',
        matchedRepoName: bestCandidate.matchedRepoName,
      };
    }
  }

  // 3. Default workspace fallback (or first usable project) so the user is never blocked.
  const fallback =
    (workspaceFallback &&
    isStartProjectAvailable(workspaceFallback.status) &&
    workspaceFallback.target.trim().length > 0
      ? workspaceFallback
      : undefined) ??
    usable.find((entry) => entry.isWorkspaceFallback) ??
    usable[0];

  if (fallback) {
    const projectCount = usable.filter((entry) => !entry.isWorkspaceFallback).length;
    const scopeHint =
      projectCount > 1
        ? `Across ${projectCount} projects in your workspace.`
        : 'Veasel will pick the right files or project from your task.';
    return {
      mode: 'auto-workspace',
      targetProject: fallback,
      label: fallback.isWorkspaceFallback ? 'Veasel decides · Workspace' : `Veasel decides · ${fallback.name}`,
      detail: scopeHint,
    };
  }

  return {
    mode: 'none',
    targetProject: undefined,
    label: 'No workspace available yet',
    detail: 'Connect to Veasel or pin a folder to start.',
  };
}
