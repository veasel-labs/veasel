import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { Job, JobRegistry } from '../api';
import { qk } from '../query/keys';
import { applyBusEvent, applyLiveEvent, BUS_TYPE_FILTER, MAX_LIVE_LINES } from './applyEvent';

const job: Job = {
  id: 'job_1',
  cmd: 'doctor',
  args: ['doctor'],
  status: 'running',
  started_at: '2026-09-29T10:00:00Z',
  ended_at: '',
  exit_code: 0,
  workspace: '/ws',
  retry_of: '',
};

function client(): QueryClient {
  const queryClient = new QueryClient();
  queryClient.setQueryData<JobRegistry>(qk.jobs.list(), { [job.id]: job });
  return queryClient;
}

describe('applyLiveEvent', () => {
  it('writes status into the jobs registry without refetching', () => {
    const queryClient = client();
    applyLiveEvent(queryClient, { jobId: job.id, event: { type: 'status', status: 'queued' } });
    expect(queryClient.getQueryData<JobRegistry>(qk.jobs.list())?.[job.id]?.status).toBe('queued');
  });

  it('appends log lines and bounds the buffer', () => {
    const queryClient = client();
    for (let index = 0; index < MAX_LIVE_LINES + 5; index += 1) {
      applyLiveEvent(queryClient, { jobId: job.id, event: { type: 'log', line: `line ${index}` } });
    }
    const lines = queryClient.getQueryData<string[]>(qk.jobs.live(job.id)) ?? [];
    expect(lines).toHaveLength(MAX_LIVE_LINES);
    expect(lines.at(-1)).toBe(`line ${MAX_LIVE_LINES + 4}`);
    expect(lines[0]).toBe('line 5');
  });

  it('clears the buffer on reset because the server replays the log', () => {
    const queryClient = client();
    applyLiveEvent(queryClient, { jobId: job.id, event: { type: 'log', line: 'old' } });
    applyLiveEvent(queryClient, { jobId: job.id, event: { type: 'reset' } });
    expect(queryClient.getQueryData<string[]>(qk.jobs.live(job.id))).toEqual([]);
  });

  it('marks the job terminal and invalidates list and log on done', () => {
    const queryClient = client();
    queryClient.setQueryData(qk.jobs.log(job.id), 'partial');
    applyLiveEvent(queryClient, { jobId: job.id, event: { type: 'done', status: 'failed' } });
    expect(queryClient.getQueryData<JobRegistry>(qk.jobs.list())?.[job.id]?.status).toBe('failed');
    expect(queryClient.getQueryState(qk.jobs.list())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(qk.jobs.log(job.id))?.isInvalidated).toBe(true);
  });
});

describe('applyBusEvent', () => {
  it('invalidates jobs on job.created without inventing a record', () => {
    const queryClient = client();
    applyBusEvent(queryClient, {
      seq: 1,
      boot: 'b',
      type: 'job.created',
      at: '',
      subject: 'job_new',
      status: 'queued',
      exit_code: 0,
      ref: '',
      message: '',
    });
    expect(queryClient.getQueryData<JobRegistry>(qk.jobs.list())?.['job_new']).toBeUndefined();
    expect(queryClient.getQueryState(qk.jobs.list())?.isInvalidated).toBe(true);
  });

  it('drops a deleted job from the registry', () => {
    const queryClient = client();
    applyBusEvent(queryClient, {
      seq: 2,
      boot: 'b',
      type: 'job.deleted',
      at: '',
      subject: job.id,
      status: '',
      exit_code: 0,
      ref: '',
      message: '',
    });
    expect(queryClient.getQueryData<JobRegistry>(qk.jobs.list())?.[job.id]).toBeUndefined();
  });

  it('refetches operations and memory domains on backend.resync', () => {
    const queryClient = client();
    queryClient.setQueryData(qk.loops.status('demo'), { ok: true, message: '', data: {} });
    queryClient.setQueryData(qk.swarms.list(), []);
    queryClient.setQueryData(qk.memory.list(), { ok: true, message: '', entries: [] });
    applyBusEvent(queryClient, {
      seq: 3,
      boot: 'b',
      type: 'backend.resync',
      at: '',
      subject: 'serve',
      status: 'ok',
      exit_code: 0,
      ref: '',
      message: 'refetch',
    });
    expect(queryClient.getQueryState(qk.jobs.list())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(qk.memory.list())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(qk.loops.status('demo'))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(qk.swarms.list())?.isInvalidated).toBe(true);
  });

  it('invalidates memory on memory.changed without inventing an entry', () => {
    const queryClient = client();
    queryClient.setQueryData(qk.memory.list(), { ok: true, message: '', entries: [] });
    applyBusEvent(queryClient, {
      seq: 4,
      boot: 'b',
      type: 'memory.changed',
      at: '',
      subject: 'learning',
      status: 'ok',
      exit_code: 0,
      ref: '',
      message: 'add',
    });
    expect(queryClient.getQueryData(qk.memory.list())).toEqual({ ok: true, message: '', entries: [] });
    expect(queryClient.getQueryState(qk.memory.list())?.isInvalidated).toBe(true);
  });

  it('patches job status on job.updated before invalidate', () => {
    const queryClient = client();
    applyBusEvent(queryClient, {
      seq: 5,
      boot: 'b',
      type: 'job.updated',
      at: '',
      subject: job.id,
      status: 'failed',
      exit_code: 1,
      ref: '',
      message: '',
    });
    expect(queryClient.getQueryData<JobRegistry>(qk.jobs.list())?.[job.id]?.status).toBe('failed');
    expect(queryClient.getQueryState(qk.jobs.list())?.isInvalidated).toBe(true);
  });

  it('subscribes to autopilot, board, goal, task, and session prefixes and invalidates their domains', () => {
    for (const prefix of ['autopilot.', 'board.', 'goal.', 'task.', 'session.']) {
      expect(BUS_TYPE_FILTER).toContain(prefix);
    }

    const queryClient = client();
    queryClient.setQueryData(qk.automations.list(), { ok: true, automations: [] });
    queryClient.setQueryData(qk.board.issues(), { ok: true, issues: [] });
    queryClient.setQueryData(['mission-control', 'goals'], []);
    queryClient.setQueryData(['mission-control', 'tasks', 'all'], []);
    queryClient.setQueryData(qk.people.sessions(), { ok: true, sessions: [] });
    queryClient.setQueryData(['focus', 'operations'], []);
    queryClient.setQueryData(qk.attention.list(), { ok: true, items: [] });

    const baseEvent = { seq: 10, boot: 'b', at: '', subject: '', status: 'ok', exit_code: 0, ref: '', message: '' };

    applyBusEvent(queryClient, { ...baseEvent, type: 'autopilot.run.finished' });
    expect(queryClient.getQueryState(qk.automations.list())?.isInvalidated).toBe(true);

    applyBusEvent(queryClient, { ...baseEvent, type: 'board.issue.updated' });
    expect(queryClient.getQueryState(qk.board.issues())?.isInvalidated).toBe(true);

    applyBusEvent(queryClient, { ...baseEvent, type: 'goal.progressed' });
    expect(queryClient.getQueryState(['mission-control', 'goals'])?.isInvalidated).toBe(true);

    applyBusEvent(queryClient, { ...baseEvent, type: 'task.completed' });
    expect(queryClient.getQueryState(['mission-control', 'tasks', 'all'])?.isInvalidated).toBe(true);

    applyBusEvent(queryClient, { ...baseEvent, type: 'session.updated' });
    expect(queryClient.getQueryState(qk.people.sessions())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['focus', 'operations'])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(qk.attention.list())?.isInvalidated).toBe(true);
  });

  it('invalidates mission-control, board, automations, and session domains on backend.resync', () => {
    const queryClient = client();
    queryClient.setQueryData(qk.automations.list(), { ok: true, automations: [] });
    queryClient.setQueryData(qk.board.issues(), { ok: true, issues: [] });
    queryClient.setQueryData(['mission-control', 'goals'], []);
    queryClient.setQueryData(['mission-control', 'tasks', 'all'], []);
    queryClient.setQueryData(['focus', 'operations'], []);
    queryClient.setQueryData(['assistant', 'state'], { ok: true });

    applyBusEvent(queryClient, {
      seq: 11,
      boot: 'b',
      type: 'backend.resync',
      at: '',
      subject: 'serve',
      status: 'ok',
      exit_code: 0,
      ref: '',
      message: 'refetch',
    });

    expect(queryClient.getQueryState(qk.automations.list())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(qk.board.issues())?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['mission-control', 'goals'])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['mission-control', 'tasks', 'all'])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['focus', 'operations'])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['assistant', 'state'])?.isInvalidated).toBe(true);
  });
});
