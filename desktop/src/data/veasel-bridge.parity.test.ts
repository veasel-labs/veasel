import { render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { NewSession } from '../features/focus/NewSession';
import { createVeaselFocusBridge, toFocusProviderId, type FetchLike } from './veasel-bridge';

function fakeFetch(routes: Record<string, unknown>): FetchLike {
  return async (input: string) => {
    const path = input.replace('http://veasel.test', '');
    if (path in routes) {
      return { ok: true, status: 200, json: async () => routes[path] };
    }
    return { ok: false, status: 404, json: async () => ({ error: `no route ${path}` }) };
  };
}

describe('Focus / TUI provider and harness parity regressions', () => {
  it('fails closed for cursor-agent when backend omits launchable (matching TUI cliProviderOptions)', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/providers/cli': [
          {
            id: 'cursor-agent',
            name: 'Cursor Agent',
            exec: 'cursor-agent',
            protocol: 'acp',
            installed: true,
            version: '2026.09.15-d2fe57e',
            auth_probe_present: true,
            auth_state: 'verified',
            permission_modes: [],
            session_resume_verified: false,
            usage_reporting: 'unknown',
          },
        ],
      }),
    });

    const providers = await bridge.providers();
    const cursor = providers.find((entry) => entry.id === 'cursor-agent');
    expect(cursor?.capabilities.sessions).toBe(false);
  });

  it('preserves custom harness and catalog HTTP provider IDs in toFocusProviderId before providers() caches presets', () => {
    expect(toFocusProviderId('custom')).toBe('custom');
    expect(toFocusProviderId('moonshot')).toBe('moonshot');
  });

  it('surfaces model selection for agy CLI harness in Focus NewSession just like TUI and PersonStartDialog', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/providers/cli': [
          {
            id: 'agy',
            name: 'Antigravity CLI',
            exec: 'agy',
            protocol: 'acp',
            installed: true,
            version: '1.5.30',
            auth_probe_present: true,
            auth_state: 'probe-present',
            permission_modes: ['ask', 'accept-edits', 'plan', 'bypass'],
            session_resume_verified: true,
            usage_reporting: 'adapter-reported',
            launchable: true,
          },
        ],
        '/v1/config/models?provider=agy': {
          provider: 'agy',
          models: [{ id: 'gemini-3-pro', name: 'Gemini 3 Pro' }],
        },
      }),
    });

    const providers = await bridge.providers();
    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/ws/demo', status: 'ok' }],
        projectsLoading: false,
        providers,
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
      }),
    );

    expect(screen.getByLabelText('Model')).toBeInTheDocument();
  });
});
