import { describe, expect, it } from 'vitest';
import type { ProjectListEntry } from '../lib/api';
import {
  isProjectScopedLocation,
  pathMatchesProject,
  personMatchesProject,
  projectIdMatches,
  resolveScopedProject,
  threadMatchesProject,
} from './projectScope';

const SAMPLE_PROJECTS: ProjectListEntry[] = [
  {
    id: 'veasel',
    name: 'Veasel Code',
    target: '/home/ulises/.local/share/veasel/repos/github.com/veasel-labs/veasel',
    workspace_root: '/home/ulises/.local/share/veasel/workspaces/veasel',
    repositories: [
      {
        id: 'veasel',
        name: 'veasel',
        path: '/home/ulises/.local/share/veasel/repos/github.com/veasel-labs/veasel',
      },
      {
        id: 'website',
        name: 'website',
        path: '/home/ulises/.local/share/veasel/repos/github.com/veasel-labs/website',
      },
    ],
    directories: [],
    status: 'active',
  },
  {
    id: 'create-awesome-app',
    name: 'Create Awesome App',
    target: '/home/ulises/.local/share/veasel/repos/github.com/Create-Node-App/create-node-app',
    workspace_root: '/home/ulises/.local/share/veasel/workspaces/create-awesome-app',
    repositories: [
      {
        id: 'create-node-app',
        name: 'create-node-app',
        path: '/home/ulises/.local/share/veasel/repos/github.com/Create-Node-App/create-node-app',
      },
      {
        id: 'create-rust-app',
        name: 'create-rust-app',
        path: '/home/ulises/.local/share/veasel/repos/github.com/Create-Rust-App/create-rust-app',
      },
    ],
    directories: [],
    status: 'active',
  },
];

describe('isProjectScopedLocation', () => {
  it('shows the global project switcher only on project-scoped routes and mission-control tabs', () => {
    expect(isProjectScopedLocation('/focus')).toBe(true);
    expect(isProjectScopedLocation('/projects')).toBe(true);
    expect(isProjectScopedLocation('/projects/veasel')).toBe(true);
    expect(isProjectScopedLocation('/code')).toBe(true);
    expect(isProjectScopedLocation('/world')).toBe(true);
    expect(isProjectScopedLocation('/people')).toBe(true);

    expect(isProjectScopedLocation('/mission-control', '')).toBe(true);
    expect(isProjectScopedLocation('/mission-control', '?tab=fleet')).toBe(true);
    expect(isProjectScopedLocation('/mission-control', '?tab=board')).toBe(true);
    expect(isProjectScopedLocation('/mission-control', '?tab=autopilots')).toBe(true);
    expect(isProjectScopedLocation('/mission-control', '?tab=bots')).toBe(true);
    expect(isProjectScopedLocation('/mission-control', '?tab=evals')).toBe(true);
  });

  it('hides the global project switcher on org-global tabs and separate studio routes', () => {
    expect(isProjectScopedLocation('/mission-control', '?tab=governance')).toBe(false);
    expect(isProjectScopedLocation('/mission-control', '?tab=sharing')).toBe(false);
    expect(isProjectScopedLocation('/mission-control', '?tab=goals')).toBe(false);
    expect(isProjectScopedLocation('/mission-control', '?tab=tasks')).toBe(false);
    expect(isProjectScopedLocation('/creative')).toBe(false);
    expect(isProjectScopedLocation('/social')).toBe(false);
    expect(isProjectScopedLocation('/studios')).toBe(false);
    expect(isProjectScopedLocation('/providers')).toBe(false);
    expect(isProjectScopedLocation('/library')).toBe(false);
    expect(isProjectScopedLocation('/terminal')).toBe(false);
    expect(isProjectScopedLocation('/assistant')).toBe(false);
  });
});

describe('projectScope matching helpers', () => {
  it('resolves projects by id or display name case-insensitively', () => {
    expect(resolveScopedProject(SAMPLE_PROJECTS, 'veasel')?.id).toBe('veasel');
    expect(resolveScopedProject(SAMPLE_PROJECTS, 'Veasel Code')?.id).toBe('veasel');
    expect(resolveScopedProject(SAMPLE_PROJECTS, 'CREATE-AWESOME-APP')?.id).toBe('create-awesome-app');
    expect(resolveScopedProject(SAMPLE_PROJECTS, '')).toBeNull();
  });

  it('matches multi-repo threads and paths across all repositories of a project', () => {
    const caa = resolveScopedProject(SAMPLE_PROJECTS, 'create-awesome-app');
    expect(
      threadMatchesProject(
        { cwd: '/home/ulises/.local/share/veasel/repos/github.com/Create-Rust-App/create-rust-app/src' },
        'create-awesome-app',
        caa,
      ),
    ).toBe(true);
    expect(
      threadMatchesProject(
        { cwd: '/home/ulises/.local/share/veasel/workspaces/create-awesome-app' },
        'create-awesome-app',
        caa,
      ),
    ).toBe(true);
    expect(
      threadMatchesProject(
        { cwd: '/home/ulises/.local/share/veasel/repos/github.com/veasel-labs/veasel' },
        'create-awesome-app',
        caa,
      ),
    ).toBe(false);
    expect(pathMatchesProject('/any/path', '', null)).toBe(true);
  });

  it('matches project ids and person project_bindings cleanly', () => {
    const veasel = resolveScopedProject(SAMPLE_PROJECTS, 'veasel');
    expect(projectIdMatches('veasel', 'veasel', veasel)).toBe(true);
    expect(projectIdMatches('Veasel Code', 'veasel', veasel)).toBe(true);
    expect(projectIdMatches('vulpi', 'veasel', veasel)).toBe(false);
    expect(personMatchesProject({ project_bindings: ['veasel', 'vulpi'] }, 'veasel', veasel)).toBe(true);
    expect(personMatchesProject({ project_bindings: ['hornero-os'] }, 'veasel', veasel)).toBe(false);
    expect(personMatchesProject({ project_bindings: [] }, '', null)).toBe(true);
  });
});
