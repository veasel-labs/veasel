import { afterEach, describe, expect, it } from 'vitest';
import {
  ATTENTION_PRIORITY,
  attentionToWorldActivity,
  classifyJobAttention,
  classifySessionAttention,
  matchesAttentionFilter,
  readLastFocusThreadId,
  saveLastFocusThreadId,
  summarizeFleetAttention,
} from './attentionState';

describe('attentionState classifier', () => {
  afterEach(() => {
    window.sessionStorage.clear();
  });

  it('classifies approvals, input waits, interviews, and errors as needs_you', () => {
    expect(classifySessionAttention({ threadStatus: 'awaiting-approval' })).toMatchObject({
      state: 'needs_you',
      label: 'Needs you',
      reason: 'Approval required',
      tone: 'warn',
    });
    expect(classifySessionAttention({ threadStatus: 'awaiting-input' })).toMatchObject({
      state: 'needs_you',
      reason: 'Waiting for your reply',
    });
    expect(classifySessionAttention({ threadStatus: 'idle', teamworkStatus: 'interviewing' })).toMatchObject({
      state: 'needs_you',
      reason: 'Teamwork interview waiting',
    });
    expect(classifySessionAttention({ threadStatus: 'error' })).toMatchObject({
      state: 'needs_you',
      tone: 'err',
    });
    expect(classifySessionAttention({ threadStatus: 'idle', operationStatus: 'failed' }).state).toBe('needs_you');
    expect(classifySessionAttention({ threadStatus: 'idle', operationStatus: 'uncertain' }).state).toBe('needs_you');
    expect(classifySessionAttention({ threadStatus: 'idle', teamworkStatus: 'failed' }).state).toBe('needs_you');
  });

  it('prioritizes needs_you over working and changed files', () => {
    const waitingWithChanges = classifySessionAttention({
      threadStatus: 'awaiting-approval',
      changedFileCount: 3,
    });
    expect(waitingWithChanges.state).toBe('needs_you');

    const failedEvenWhenRunning = classifySessionAttention({
      threadStatus: 'running',
      teamworkStatus: 'failed',
    });
    expect(failedEvenWhenRunning.state).toBe('needs_you');
  });

  it('classifies active turns, operations, and teamwork runs as working', () => {
    expect(classifySessionAttention({ threadStatus: 'running' }).state).toBe('working');
    expect(classifySessionAttention({ threadStatus: 'idle', operationStatus: 'queued' })).toMatchObject({
      state: 'working',
      reason: 'Queued',
    });
    expect(classifySessionAttention({ threadStatus: 'idle', teamworkStatus: 'verifying' })).toMatchObject({
      state: 'working',
      reason: 'Teamwork verifying',
    });
  });

  it('classifies completed/idle sessions with changed files or pending edits as in_review', () => {
    expect(classifySessionAttention({ threadStatus: 'idle', changedFileCount: 2 })).toMatchObject({
      state: 'in_review',
      label: 'In review',
      reason: '2 changed files',
    });
    expect(classifySessionAttention({ threadStatus: 'idle', pendingEditCount: 1 })).toMatchObject({
      state: 'in_review',
      reason: '1 proposed edit',
    });
  });

  it('classifies interrupted or cancelled sessions as stalled and clean sessions as idle', () => {
    expect(classifySessionAttention({ threadStatus: 'interrupted' }).state).toBe('stalled');
    expect(classifySessionAttention({ threadStatus: 'idle', operationStatus: 'cancelled' }).state).toBe('stalled');
    expect(classifySessionAttention({ threadStatus: 'idle' }).state).toBe('idle');
  });

  it('summarizes counts, sorts priorities, and maps world activities cleanly', () => {
    const items = [
      classifySessionAttention({ threadStatus: 'awaiting-approval' }),
      classifySessionAttention({ threadStatus: 'running' }),
      classifySessionAttention({ threadStatus: 'idle', changedFileCount: 1 }),
      classifySessionAttention({ threadStatus: 'interrupted' }),
      classifySessionAttention({ threadStatus: 'idle' }),
    ];
    expect(summarizeFleetAttention(items)).toEqual({
      all: 5,
      needs_you: 1,
      working: 1,
      in_review: 1,
      stalled: 1,
      idle: 1,
    });
    expect(matchesAttentionFilter(items[0]!, 'all')).toBe(true);
    expect(matchesAttentionFilter(items[0]!, 'needs_you')).toBe(true);
    expect(matchesAttentionFilter(items[1]!, 'needs_you')).toBe(false);
    expect(ATTENTION_PRIORITY.needs_you).toBeLessThan(ATTENTION_PRIORITY.working);
    expect(attentionToWorldActivity('needs_you')).toBe('blocked');
    expect(attentionToWorldActivity('working')).toBe('working');
    expect(attentionToWorldActivity('in_review')).toBe('calm');
  });

  it('classifies jobs and persists last focus thread id safely', () => {
    expect(classifyJobAttention('failed').state).toBe('needs_you');
    expect(classifyJobAttention('running').state).toBe('working');
    expect(classifyJobAttention('cancelled').state).toBe('stalled');
    expect(classifyJobAttention('done').state).toBe('idle');

    expect(readLastFocusThreadId()).toBeNull();
    saveLastFocusThreadId('thread-99');
    expect(readLastFocusThreadId()).toBe('thread-99');
    saveLastFocusThreadId(null);
    expect(readLastFocusThreadId()).toBeNull();
  });
});
