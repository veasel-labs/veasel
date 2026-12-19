import { QueryClient } from '@tanstack/react-query';
import { ApiClient, ApiError } from '../api';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Retry idempotent reads only on transport failures; a 4xx is an answer.
        retry: (failureCount, error) =>
          error instanceof ApiError ? error.kind === 'network' && failureCount < 2 : failureCount < 2,
        staleTime: 5_000,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

/**
 * Resolve the backend base URL. Inside Vulpi Desktop the native bridge owns the
 * supervised Veasel V backend; in self-hosted browser mode without an explicit
 * VITE_ATK_BACKEND_URL override, default to same-origin (`window.location.origin`).
 */
export async function resolveBackendUrl(): Promise<string> {
  const desktopUrl = await window.veaselDesktop?.getBackendUrl();
  if (desktopUrl) return desktopUrl;
  const fromEnv = import.meta.env.VITE_ATK_BACKEND_URL as string | undefined;
  if (fromEnv) return normalizeLoopback(fromEnv);
  if (typeof window !== 'undefined' && window.location?.origin && /^https?:\/\//i.test(window.location.origin)) {
    return window.location.origin.replace(/\/$/, '');
  }
  return 'http://127.0.0.1:4097';
}

/**
 * Normalize `localhost` to `127.0.0.1`: the CSP allowlists the IP literal,
 * the server binds it, and `localhost` may resolve to ::1 and fail.
 */
export function normalizeLoopback(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'localhost') {
      parsed.hostname = '127.0.0.1';
      return parsed.toString().replace(/\/$/, '');
    }
    return url;
  } catch {
    return url;
  }
}

export async function createApiClient(): Promise<ApiClient> {
  return new ApiClient(await resolveBackendUrl());
}
