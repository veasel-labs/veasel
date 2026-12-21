import { describe, expect, it, vi } from 'vitest';
import {
  authStatusLabel,
  fetchCliProviders,
  fetchMcpCatalog,
  fetchSkillsCatalog,
  mcpPath,
  mergeProvidersWithLocalCli,
  providerAuthTone,
  setMcpServerEnabled,
  skillsPath,
  veaselGet,
  type ConfiguredMcpServer,
} from './workspace-capabilities';

describe('provider authentication labels', () => {
  it('only calls the native verified state signed in', () => {
    expect(authStatusLabel('verified')).toBe('Sign-in verified');
    expect(authStatusLabel('probe-present')).toBe('Probe available; sign-in not verified');
    expect(authStatusLabel('probe-missing')).toBe('No native sign-in probe');
    expect(authStatusLabel('unknown')).toBe('Sign-in unknown');
  });

  it('does not style an unknown or unverified probe as authenticated', () => {
    expect(providerAuthTone('verified')).toBe('ok');
    expect(providerAuthTone('probe-present')).toBe('warn');
    expect(providerAuthTone('unknown')).toBe('idle');
  });
});

describe('workspace capability routes', () => {
  it('encodes a workspace path without altering it', () => {
    const workspace = '/home/user/Project with spaces';
    expect(new URL(skillsPath(workspace), 'http://localhost').searchParams.get('directory')).toBe(workspace);
    expect(new URL(mcpPath(workspace), 'http://localhost').searchParams.get('directory')).toBe(workspace);
  });

  it('leaves global capability discovery unscoped', () => {
    expect(skillsPath('')).toBe('/v1/skills');
    expect(mcpPath('')).toBe('/v1/mcp-servers');
  });

  it('fails closed for read-only imported MCP entries', async () => {
    const imported: ConfiguredMcpServer = {
      name: 'project-tool',
      scope: 'project-import',
      enabled: true,
      transport: 'stdio',
    };
    await expect(setMcpServerEnabled(imported, '/tmp/project', false)).rejects.toThrow('read-only');
  });

  it('normalizes null and partial payloads in veaselGet and capability catalog fetchers', async () => {
    const nullFetcher = vi.fn(async () => new Response('null', { status: 200 })) as unknown as typeof fetch;
    await expect(veaselGet('/v1/skills', nullFetcher)).resolves.toEqual({});
    await expect(fetchCliProviders(nullFetcher)).resolves.toEqual([]);
    await expect(fetchSkillsCatalog('', nullFetcher)).resolves.toEqual({
      skills: [],
      diagnostics: [],
      roots: [],
    });
    await expect(fetchMcpCatalog('', nullFetcher)).resolves.toEqual({
      scope: 'user',
      servers: [],
    });

    const partialFetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/v1/providers/cli')) {
        return new Response(JSON.stringify([{ id: 'claude-code', name: 'Claude', permission_modes: null }]), {
          status: 200,
        });
      }
      if (url.includes('/v1/skills')) {
        return new Response(JSON.stringify({ skills: [{ key: 'k1', name: 's1', allowed_tools: null }] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ servers: null }), { status: 200 });
    }) as unknown as typeof fetch;

    const providers = await fetchCliProviders(partialFetcher);
    expect(providers[0]?.permission_modes).toEqual([]);
    const skills = await fetchSkillsCatalog('/ws', partialFetcher);
    expect(skills.roots).toEqual([]);
    expect(skills.diagnostics).toEqual([]);
    expect(skills.skills[0]?.allowed_tools).toEqual([]);
    const mcp = await fetchMcpCatalog('/ws', partialFetcher);
    expect(mcp.servers).toEqual([]);
  });

  it('guards non-JSON 200 responses in setMcpServerEnabled and null provider entries in mergeProvidersWithLocalCli', async () => {
    vi.stubGlobal('window', { atk: { backendUrl: 'http://127.0.0.1:4097' } });
    try {
      const server: ConfiguredMcpServer = { name: 'kdenlive-mcp', scope: 'user', enabled: true, transport: 'stdio' };
      const htmlFetcher = vi.fn(
        async () => new Response('<html>splash</html>', { status: 200 }),
      ) as unknown as typeof fetch;
      const res = await setMcpServerEnabled(server, '', false, htmlFetcher);
      expect(res).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }

    expect(() =>
      mergeProvidersWithLocalCli(
        [null as never],
        [
          {
            id: 'claude',
            name: 'Claude',
            exec: 'claude',
            protocol: 'stream-json',
            installed: true,
            version: '1.0',
            auth_probe_present: true,
            auth_state: 'verified',
            auth_method: '',
            account_mode: '',
            auth_error: '',
            permission_modes: [],
            session_resume_verified: true,
            usage_reporting: '',
          },
        ],
      ),
    ).not.toThrow();
  });
});
