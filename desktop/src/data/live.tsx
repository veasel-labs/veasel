import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { liveEventToApiEvent, type ApiEvent } from '../lib/api';
import { applyLiveEvent, BUS_TYPE_FILTER, createThrottledBusDispatcher } from '../lib/live/applyEvent';
import { EventBusManager } from '../lib/live/eventBus';
import { JobStreamManager, type EventSourceLike, type LiveSnapshot } from '../lib/live/jobStreams';
import { AuthenticatedEventStreamManager } from '../lib/live/veaselEventStream';
import { useBackend, useHealth } from './backend';
import { activeJobIds, useJobs } from './jobs';
import { liveActivityStore } from './liveActivity';

export type ConnectionState = 'connecting' | 'online' | 'offline';

export interface LiveStatus {
  /** HTTP backend reachability from the health poll. */
  connection: ConnectionState;
  /** Per-job log streams (`GET /api/v1/jobs/{id}/events`). */
  streams: LiveSnapshot;
  /** Global bus (`GET /v1/events`). */
  bus: LiveSnapshot;
  /** Epoch ms of the last successful health answer; what "stale since" means. */
  lastHealthyAt: number | null;
}

const IDLE: LiveSnapshot = { state: 'idle', streams: 0, nextRetryAt: null };

const LiveContext = createContext<LiveStatus>({
  connection: 'connecting',
  streams: IDLE,
  bus: IDLE,
  lastHealthyAt: null,
});

export function useLiveStatus(): LiveStatus {
  return useContext(LiveContext);
}

function defaultSource(url: string): EventSourceLike {
  return new EventSource(url);
}

function readOptionalEnvToken(): string | undefined {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const token = env?.VITE_VEASEL_API_TOKEN?.trim();
  return token || undefined;
}

function apiEventToRawLiveEvent(event: ApiEvent) {
  return {
    id: event.seq > 0 ? String(event.seq) : '',
    seq: event.seq,
    type: event.type,
    sessionId: event.subject,
    at: event.at,
    boot: event.boot,
    subject: event.subject,
    status: event.status,
    exitCode: event.exit_code,
    ref: event.ref,
    message: event.message,
    data: {},
  };
}

/**
 * Mounted once in the shell. Streams every active job into the Query cache
 * and keeps one authenticated `GET /v1/events` SSE bus so Mission Control,
 * Ops Board, Goals, Autopilots, Social Studio, World, Focus, and the global
 * Live Activity Observatory stay synchronized in real time.
 */
export function LiveProvider({
  children,
  createSource,
  getAuthToken = readOptionalEnvToken,
}: {
  children: ReactNode;
  createSource?: (url: string) => EventSourceLike;
  getAuthToken?: () => string | null | undefined;
}) {
  const queryClient = useQueryClient();
  const { client, backend, backendUrl } = useBackend();
  const health = useHealth();
  const jobs = useJobs();
  const [streams, setStreams] = useState<LiveSnapshot>(IDLE);
  const [bus, setBus] = useState<LiveSnapshot>(IDLE);

  const busDispatcher = useMemo(() => createThrottledBusDispatcher(queryClient, 250), [queryClient]);
  useEffect(() => () => busDispatcher.dispose(), [busDispatcher]);

  const jobManager = useMemo(() => {
    if (!client) return null;
    return new JobStreamManager({
      urlFor: (id) => client.jobEventsUrl(id),
      createSource: createSource ?? defaultSource,
      onEvent: (event) => applyLiveEvent(queryClient, event),
      onSnapshot: setStreams,
    });
  }, [client, createSource, queryClient]);

  const streamBaseUrl = backend?.url || backendUrl || client?.url || null;

  const busManager = useMemo<EventBusManager | AuthenticatedEventStreamManager | null>(() => {
    // Preserve unit-test injection path when createSource is supplied.
    if (createSource) {
      if (!client) return null;
      return new EventBusManager({
        url: client.eventsUrl({ types: BUS_TYPE_FILTER }),
        createSource,
        onEvent: (event) => {
          liveActivityStore.ingest(apiEventToRawLiveEvent(event));
          busDispatcher.dispatch(event);
        },
        onSnapshot: setBus,
      });
    }
    if (!streamBaseUrl) return null;
    const canonicalEventsUrl = `${streamBaseUrl.replace(/\/$/, '')}/v1/events`;
    return new AuthenticatedEventStreamManager({
      url: canonicalEventsUrl,
      getAuthToken,
      onEvent: (rawEvent) => {
        liveActivityStore.ingest(rawEvent);
        busDispatcher.dispatch(liveEventToApiEvent(rawEvent));
      },
      onSnapshot: setBus,
    });
  }, [busDispatcher, client, createSource, getAuthToken, streamBaseUrl]);

  useEffect(() => {
    if (!jobManager) return;
    return () => {
      jobManager.dispose();
      setStreams(IDLE);
    };
  }, [jobManager]);

  useEffect(() => {
    if (!busManager) return;
    busManager.start();
    return () => {
      busManager.dispose();
      setBus(IDLE);
    };
  }, [busManager]);

  const connection: ConnectionState = health.isError ? 'offline' : health.isSuccess ? 'online' : 'connecting';

  useEffect(() => {
    jobManager?.setOffline(connection === 'offline');
    busManager?.setOffline(connection === 'offline');
  }, [jobManager, busManager, connection, health.dataUpdatedAt]);

  useEffect(() => {
    if (connection === 'offline') {
      liveActivityStore.setConnectionState('offline');
    } else {
      liveActivityStore.setConnectionState(bus.state);
    }
  }, [bus.state, connection]);

  const activeKey = activeJobIds(jobs.data).sort().join('\n');
  useEffect(() => {
    jobManager?.sync(activeKey === '' ? [] : activeKey.split('\n'));
  }, [jobManager, activeKey]);

  const lastHealthyAt = health.dataUpdatedAt > 0 ? health.dataUpdatedAt : null;
  const value = useMemo<LiveStatus>(
    () => ({ connection, streams, bus, lastHealthyAt }),
    [connection, streams, bus, lastHealthyAt],
  );

  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}
