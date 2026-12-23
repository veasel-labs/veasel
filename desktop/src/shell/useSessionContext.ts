import { useCallback, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useBackend } from '../data/backend';
import { readContext, withContext, writeContext, type SessionContext } from './sessionContext';

export interface SessionContextApi {
  context: SessionContext;
  setContext: (patch: Partial<SessionContext>) => void;
  href: (path: string, extra?: Record<string, string | undefined>) => string;
}

const ACTIVE_PROJECT_STORAGE_KEY = 'veasel.shell.activeProject';

function readStoredProject(): string {
  try {
    return window.sessionStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

function writeStoredProject(project: string): void {
  try {
    const clean = project.trim();
    if (clean) window.sessionStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, clean);
    else window.sessionStorage.removeItem(ACTIVE_PROJECT_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

/**
 * URL-backed session scope. Seeds `workspace` from the harness once and
 * remembers an explicit `project` selection in sessionStorage so internal
 * links or route transitions never silently reset back to "All projects".
 */
export function useSessionContext(): SessionContextApi {
  const [params, setParams] = useSearchParams();
  const { backend } = useBackend();
  const harnessPath = backend?.harness?.path ?? '';
  const workspaceParam = params.get('workspace');
  const projectParam = params.get('project');

  useEffect(() => {
    const storedProject = projectParam === null ? readStoredProject() : '';
    const needWorkspace = Boolean(harnessPath && !workspaceParam);
    const needProject = Boolean(projectParam === null && storedProject);
    if (!needWorkspace && !needProject) return;
    setParams(
      (current) => {
        const patch: Partial<SessionContext> = {};
        if (harnessPath && !current.get('workspace')) patch.workspace = harnessPath;
        if (current.get('project') === null && storedProject) patch.project = storedProject;
        if (Object.keys(patch).length === 0) return current;
        return writeContext(current, patch);
      },
      { replace: true },
    );
  }, [harnessPath, workspaceParam, projectParam, setParams]);

  const context = useMemo(() => readContext(params), [params]);

  const setContext = useCallback(
    (patch: Partial<SessionContext>) => {
      if ('project' in patch) {
        writeStoredProject(patch.project ?? '');
      }
      setParams((current) => writeContext(current, patch), { replace: true });
    },
    [setParams],
  );

  const href = useCallback(
    (path: string, extra: Record<string, string | undefined> = {}) => {
      const pty = 'pty' in extra ? extra.pty : (params.get('pty') ?? undefined);
      return withContext(path, context, { ...extra, pty });
    },
    [context, params],
  );

  return { context, setContext, href };
}
