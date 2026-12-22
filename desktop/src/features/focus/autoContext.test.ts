import { describe, expect, it } from 'vitest';
import {
  effectiveStartProjectDirectory,
  matchesStartProject,
  resolveAutoContext,
  type StartProject,
} from './autoContext';

const veaselProject: StartProject = {
  id: 'veasel',
  name: 'Veasel',
  target: '/home/user/.local/share/veasel/repos/github.com/veasel-labs/veasel',
  status: 'ok',
  kind: 'engineering',
  repositories: [
    {
      id: 'veasel-core',
      name: 'veasel-labs/veasel',
      path: '/home/user/.local/share/veasel/repos/github.com/veasel-labs/veasel',
    },
    {
      id: 'veasel-website',
      name: 'veasel-labs/website',
      path: '/home/user/.local/share/veasel/repos/github.com/veasel-labs/website',
    },
  ],
};

const toolkitProject: StartProject = {
  id: 'agent-toolkit',
  name: 'Agent Toolkit',
  target: '/home/user/.local/share/veasel/repos/github.com/ulises-jeremias/agent-toolkit',
  status: 'ok',
  kind: 'engineering',
};

const workspaceFallback: StartProject = {
  id: 'workspace',
  name: 'Veasel Workspace',
  target: '/home/user/.local/share/veasel',
  status: 'ok',
  isWorkspaceFallback: true,
};

describe('autoContext', () => {
  it('matches projects case-insensitively by id, name, or target basename', () => {
    expect(matchesStartProject(veaselProject, 'veasel')).toBe(true);
    expect(matchesStartProject(veaselProject, 'VEASEL')).toBe(true);
    expect(matchesStartProject(toolkitProject, 'Agent Toolkit')).toBe(true);
    expect(matchesStartProject(toolkitProject, 'agent-toolkit')).toBe(true);
    expect(matchesStartProject(veaselProject, 'deleted-project')).toBe(false);
  });

  it('defaults to the workspace root in global Auto mode when no repo is named', () => {
    const resolved = resolveAutoContext({
      task: 'Help me brainstorm our launch strategy and roadmap',
      projects: [veaselProject, toolkitProject],
      workspaceFallback,
    });
    expect(resolved.mode).toBe('auto-workspace');
    expect(resolved.targetProject?.target).toBe(workspaceFallback.target);
    expect(resolved.label).toContain('Veasel decides');
  });

  it('live-matches a specific repository mentioned in the task', () => {
    const resolved = resolveAutoContext({
      task: 'Update the hero section on website to include light mode',
      projects: [veaselProject, toolkitProject],
      workspaceFallback,
    });
    expect(resolved.mode).toBe('auto-matched-repo');
    expect(resolved.targetProject?.target).toBe('/home/user/.local/share/veasel/repos/github.com/veasel-labs/website');
    expect(resolved.matchedRepoName).toBe('veasel-labs/website');
  });

  it('routes to a project repo when scoped inside a multi-repo project', () => {
    const resolved = resolveAutoContext({
      task: 'Fix the Astro build in veasel-labs/website',
      projects: [veaselProject, toolkitProject],
      scopedProject: veaselProject,
      workspaceFallback,
    });
    expect(resolved.mode).toBe('auto-matched-repo');
    expect(resolved.targetProject?.name).toBe('veasel-labs/website');
  });

  it('stays cleanly in the scoped project root when the task spans the whole project', () => {
    const resolved = resolveAutoContext({
      task: 'Create a 60-second promo video and coordinate social posts',
      projects: [veaselProject],
      scopedProject: veaselProject,
      workspaceFallback,
    });
    expect(resolved.mode).toBe('auto-project-scope');
    expect(resolved.targetProject?.target).toBe(veaselProject.target);
    expect(resolved.label).toContain('Veasel (2 repos)');
  });

  it('prefers full org/repo and leaf repo matches over shared org prefix in GitHub URLs', () => {
    const resolved = resolveAutoContext({
      task: 'Review https://github.com/veasel-labs/website/pull/1 and fix layout',
      projects: [veaselProject, toolkitProject],
      workspaceFallback,
    });
    expect(resolved.mode).toBe('auto-matched-repo');
    expect(resolved.matchedRepoName).toBe('veasel-labs/website');
    expect(resolved.targetProject?.target).toBe('/home/user/.local/share/veasel/repos/github.com/veasel-labs/website');
  });

  it('launches multi-repo projects with workspaceRoot in the shared workspace root instead of trapping in one repo', () => {
    const multiWithWorkspaceRoot: StartProject = {
      ...veaselProject,
      workspaceRoot: '/home/user/.local/share/veasel/workspaces/veasel',
      target: '/home/user/.local/share/veasel/workspaces/veasel',
    };
    expect(effectiveStartProjectDirectory(multiWithWorkspaceRoot)).toBe(
      '/home/user/.local/share/veasel/workspaces/veasel',
    );
    expect(effectiveStartProjectDirectory(toolkitProject)).toBe(toolkitProject.target);

    const scoped = resolveAutoContext({
      task: 'Update the hero section on website and sync backend API in veasel',
      projects: [multiWithWorkspaceRoot, toolkitProject],
      scopedProject: multiWithWorkspaceRoot,
      workspaceFallback,
    });
    expect(scoped.mode).toBe('auto-project-scope');
    expect(scoped.targetProject?.target).toBe('/home/user/.local/share/veasel/workspaces/veasel');
    expect(scoped.matchedRepoName).toBe('veasel-labs/website');

    const globalAuto = resolveAutoContext({
      task: 'Update the hero section on website',
      projects: [multiWithWorkspaceRoot, toolkitProject],
      workspaceFallback,
    });
    expect(globalAuto.mode).toBe('auto-matched-project');
    expect(globalAuto.targetProject?.target).toBe('/home/user/.local/share/veasel/workspaces/veasel');
    expect(globalAuto.matchedRepoName).toBe('veasel-labs/website');
  });
});
