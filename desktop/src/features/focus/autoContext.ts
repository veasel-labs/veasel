/**
 * Smart default working-context resolution for Focus and Teamwork sessions.
 *
 * Users in multi-repo or universal projects should never be forced to pick a
 * single Git repository before describing a task. In Auto mode, Veasel starts
 * cleanly in the active project/workspace context and live-routes to a
 * matching repository or project when the task clearly names one.
 */

export const AUTO_CONTEXT_VALUE = '__auto__';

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
  status: 'ok' | string;
  kind?: string;
  repositories?: readonly StartProjectRepo[];
  isWorkspaceFallback?: boolean;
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

function extractTaskTokens(task: string): Set<string> {
  const tokens = new Set<string>();
  const lower = task.toLowerCase();
  const matches = lower.match(/[a-z0-9][a-z0-9._/-]{1,}/g) ?? [];
  for (const raw of matches) {
    const trimmed = raw.replace(/^[./-]+|[./-]+$/g, '');
    if (trimmed.length >= 3) tokens.add(trimmed);
    for (const part of trimmed.split('/')) {
      if (part.length >= 3) tokens.add(part);
    }
  }
  return tokens;
}

function candidateAliases(name: string, path: string, id?: string): string[] {
  const raw = [id, name, pathBasename(path)];
  const out = new Set<string>();
  for (const value of raw) {
    const norm = normalizeKey(value);
    if (norm.length >= 3) out.add(norm);
    for (const part of norm.split('/')) {
      if (part.length >= 3) out.add(part);
    }
  }
  return [...out];
}

function scoreTaskMatch(tokens: Set<string>, taskLower: string, aliases: readonly string[]): number {
  let best = 0;
  for (const alias of aliases) {
    if (alias.length < 3) continue;
    if (tokens.has(alias)) {
      best = Math.max(best, alias.includes('/') ? 120 : 100 + Math.min(alias.length, 20));
      continue;
    }
    // Match multi-word project names like "Veasel Labs" or "Agent Toolkit".
    if (alias.includes(' ') && taskLower.includes(alias)) {
      best = Math.max(best, 110 + Math.min(alias.length, 20));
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
  const usable = projects.filter((entry) => entry.status === 'ok' && entry.target.trim().length > 0);
  const taskLower = task.trim().toLowerCase();
  const tokens = taskLower.length > 0 ? extractTaskTokens(taskLower) : new Set<string>();

  // 1. Inside a specific Universal Project: match among its repos first,
  //    otherwise stay at the project root so the agent can work across repos.
  if (scopedProject && scopedProject.status === 'ok') {
    const repos = (scopedProject.repositories ?? []).filter((repo) => repo.path.trim().length > 0);
    if (tokens.size > 0 && repos.length > 0) {
      let bestRepo: StartProjectRepo | undefined;
      let bestScore = 0;
      for (const repo of repos) {
        const score = scoreTaskMatch(tokens, taskLower, candidateAliases(repo.name, repo.path, repo.id));
        if (score > bestScore) {
          bestScore = score;
          bestRepo = repo;
        }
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
          detail: `Detected from your task inside ${scopedProject.name}. Veasel will start in this repository.`,
          matchedRepoName: bestRepo.name,
        };
      }
    }
    const repoNote =
      repos.length > 1
        ? ` (${repos.length} repos)`
        : repos.length === 0 && scopedProject.kind
          ? ` · ${scopedProject.kind}`
          : '';
    return {
      mode: 'auto-project-scope',
      targetProject: scopedProject,
      label: `Veasel decides · ${scopedProject.name}${repoNote}`,
      detail:
        repos.length > 1
          ? 'Starts in this project context and lets Veasel navigate across its linked repositories.'
          : 'Starts in this project context automatically without requiring a separate repository pick.',
    };
  }

  // 2. Global Auto mode: match a specific repo or project mentioned in the task.
  if (tokens.size > 0) {
    let bestCandidate: {
      project: StartProject;
      mode: 'auto-matched-repo' | 'auto-matched-project';
      score: number;
    } | null = null;
    for (const entry of usable) {
      if (entry.isWorkspaceFallback) continue;
      for (const repo of entry.repositories ?? []) {
        if (!repo.path.trim()) continue;
        const score = scoreTaskMatch(tokens, taskLower, candidateAliases(repo.name, repo.path, repo.id));
        if (score > (bestCandidate?.score ?? 0)) {
          bestCandidate = {
            project: {
              id: repo.id ?? repo.name,
              name: repo.name,
              target: repo.path,
              status: 'ok',
            },
            mode: 'auto-matched-repo',
            score,
          };
        }
      }
      const projectScore = scoreTaskMatch(tokens, taskLower, candidateAliases(entry.name, entry.target, entry.id));
      if (projectScore > (bestCandidate?.score ?? 0)) {
        bestCandidate = {
          project: entry,
          mode: 'auto-matched-project',
          score: projectScore,
        };
      }
    }
    if (bestCandidate) {
      return {
        mode: bestCandidate.mode,
        targetProject: bestCandidate.project,
        label: `Matched ${bestCandidate.project.name}`,
        detail: 'Detected from your task. Veasel will start here and can still reference other workspace projects.',
        matchedRepoName: bestCandidate.mode === 'auto-matched-repo' ? bestCandidate.project.name : undefined,
      };
    }
  }

  // 3. Default workspace fallback (or first usable project) so the user is never blocked.
  const fallback =
    (workspaceFallback && workspaceFallback.status === 'ok' && workspaceFallback.target.trim().length > 0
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
