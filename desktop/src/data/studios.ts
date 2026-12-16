import { useQuery } from '@tanstack/react-query';
import { qk } from '../lib/query/keys';
import { requireClient, useBackend } from './backend';

/**
 * Live studio profiles query shared by Shell navigation, World diorama, and
 * Studio/Creative/Social views. Invalidated immediately on `studio.updated` SSE.
 */
export function useStudios(workspace = '') {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.studios.list(workspace),
    queryFn: () => requireClient(client).listStudios(workspace || undefined),
    enabled: client !== null,
    staleTime: 10_000,
    retry: false,
  });
}

export function useEnabledStudioSurfaces(workspace = ''): {
  creativeEnabled: boolean;
  socialEnabled: boolean;
  studiosLoaded: boolean;
} {
  const studios = useStudios(workspace);
  const list = studios.data?.studios ?? [];
  const creativeEnabled = list.some(
    (s) => s.enabled && (s.id === 'creative-studio' || s.surfaces.includes('/creative')),
  );
  const socialEnabled = list.some((s) => s.enabled && (s.id === 'social-studio' || s.surfaces.includes('/social')));
  return {
    creativeEnabled,
    socialEnabled,
    studiosLoaded: studios.isSuccess,
  };
}

export function useContinuousLoops() {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.loops.continuous(),
    queryFn: () => requireClient(client).listContinuousLoops(),
    enabled: client !== null,
    staleTime: 10_000,
    retry: false,
  });
}

export function usePersonSessions(workspace = '') {
  const { client } = useBackend();
  return useQuery({
    queryKey: qk.people.sessions(workspace),
    queryFn: () => requireClient(client).personSessions(workspace),
    enabled: client !== null,
    staleTime: 5_000,
    retry: false,
  });
}
