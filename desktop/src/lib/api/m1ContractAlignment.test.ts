import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '../../../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

function collectBackendRoutes(): Set<string> {
  const routes = new Set<string>();
  for (const entry of fs.readdirSync(repoRoot, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.v') || entry.name.endsWith('_test.v')) continue;
    const text = fs.readFileSync(path.join(repoRoot, entry.name), 'utf8');
    for (const match of text.matchAll(/^@\['([^']+)';\s*([^\]]+)\]/gm)) {
      const routePath = match[1]!.replace(/:[A-Za-z0-9_]+/g, ':param');
      const methods = match[2]!
        .split(';')
        .map((m) => m.trim().toUpperCase())
        .filter(Boolean);
      for (const method of methods) {
        routes.add(`${method} ${routePath}`);
      }
    }
  }
  return routes;
}

function normalizeClientRoute(rawPath: string): string {
  return rawPath
    .replace(/^\/api(?=\/v1\/)/, '')
    .replace(/\?.*$/, '')
    .replace(/\{[^}]+\}|\$\{[^}]+\}/g, ':param');
}

describe('M1 backend <-> M2 desktop contract alignment', () => {
  const backendRoutes = collectBackendRoutes();

  it('ensures every new M2 client/bridge/image endpoint resolves to a real V backend route', () => {
    const clientTs = readRepoFile('desktop/src/lib/api/client.ts');
    const bridgeTs = readRepoFile('desktop/src/data/veasel-bridge.ts');
    const imagePreviewTsx = readRepoFile('desktop/src/features/code/ImagePreview.tsx');

    const calledEndpoints: Array<{ source: string; method: string; route: string }> = [];

    // Extract this.json('METHOD', '/api/v1/...' | fillPath('/api/v1/...', ...)) calls from client.ts
    for (const m of clientTs.matchAll(
      /this\.json\(\s*'([A-Z]+)'\s*,\s*(?:fillPath\(\s*)?'(\/api\/v1\/(?:autopilots|board\/workflows|projects\/\{id\}\/git\/(?:graph|push|pr)|providers\/cli\/quotas|analytics\/summary)[^']*)'/g,
    )) {
      calledEndpoints.push({
        source: 'client.ts',
        method: m[1]!,
        route: normalizeClientRoute(m[2]!),
      });
    }

    // Extract M2 bridge routes for approvals rules & git compare/push/pr
    for (const m of bridgeTs.matchAll(
      /request(?:<[^>]+>)?\(\s*`(\/v1\/sessions\/\$\{[^}]+\}\/(?:cli-approvals\/rules[^`]*|approval-rules[^`]*|workspace\/git\/(?:compare|push|pr)[^`]*))`(?:\s*,\s*\{\s*method:\s*'([A-Z]+)')?/g,
    )) {
      calledEndpoints.push({
        source: 'veasel-bridge.ts',
        method: m[2] ?? 'GET',
        route: normalizeClientRoute(m[1]!),
      });
    }
    for (const m of bridgeTs.matchAll(
      /request(?:<[^>]+>)?\(\s*`(\/v1\/approval-rules\/\$\{[^}]+\})`(?:\s*,\s*\{\s*method:\s*'([A-Z]+)')?/g,
    )) {
      calledEndpoints.push({
        source: 'veasel-bridge.ts',
        method: m[2] ?? 'GET',
        route: normalizeClientRoute(m[1]!),
      });
    }

    // Extract ImagePreview raw image URL
    for (const m of imagePreviewTsx.matchAll(/`(\/v1\/sessions\/\$\{[^}]+\}\/workspace\/[^`]+)`/g)) {
      calledEndpoints.push({
        source: 'ImagePreview.tsx',
        method: 'GET',
        route: normalizeClientRoute(m[1]!),
      });
    }

    expect(calledEndpoints.length).toBeGreaterThan(0);
    const missing = calledEndpoints.filter((ep) => !backendRoutes.has(`${ep.method} ${ep.route}`));
    expect(missing).toEqual([]);
  });

  it('aligns OpsBoardTab delivery_mode and TriggerPreviewTarget fields with kanban_board.v', () => {
    const kanbanV = readRepoFile('kanban_board.v');
    const contractsTs = readRepoFile('desktop/src/lib/api/contracts.ts');
    const opsBoardTsx = readRepoFile('desktop/src/features/mission-control/OpsBoardTab.tsx');

    expect(kanbanV).toContain("valid_board_delivery_modes = ['add_to_run', 'after_run', 'restart', 'comment_only']");
    for (const mode of ['add_to_run', 'after_run', 'restart', 'comment_only']) {
      expect(contractsTs).toContain(`'${mode}'`);
      expect(opsBoardTsx).toContain(`'${mode}'`);
    }

    expect(opsBoardTsx).not.toContain('target.target_id');
    expect(opsBoardTsx).not.toContain('target.label');
  });

  it('aligns LimitsChip and ProvidersView quota fields with provider_quota.v', () => {
    const quotaV = readRepoFile('provider_quota.v');
    const limitsChip = readRepoFile('desktop/src/shell/LimitsChip.tsx');
    const providersView = readRepoFile('desktop/src/features/providers/ProvidersView.tsx');

    expect(quotaV).toContain("@[json: 'provider_id']");
    expect(quotaV).toContain("@[json: 'window_5h_pct'");
    expect(quotaV).toContain("@[json: 'window_weekly_pct'");

    expect(limitsChip).toContain('provider_id');
    expect(limitsChip).toContain('window_5h_pct');
    expect(providersView).toContain('provider_id');
  });

  it('aligns AnalyticsSummary and AutopilotsTab payload fields with backend structs', () => {
    const quotaV = readRepoFile('provider_quota.v');
    const autopilotsV = readRepoFile('autopilots.v');
    const analyticsTsx = readRepoFile('desktop/src/features/mission-control/AnalyticsSummary.tsx');
    const autopilotsTsx = readRepoFile('desktop/src/features/mission-control/AutopilotsTab.tsx');
    const contractsTs = readRepoFile('desktop/src/lib/api/contracts.ts');

    expect(quotaV).toContain("@[json: 'total_cost_cents']");
    expect(quotaV).toContain("@[json: 'daily_activity']");
    expect(analyticsTsx).toContain('total_cost_cents');
    expect(analyticsTsx).toContain('daily_activity');

    expect(autopilotsV).toContain("'ci_failure', 'pr_comment'");
    expect(autopilotsTsx).toContain("'ci_failure'");
    expect(autopilotsTsx).toContain("'pr_comment'");
    expect(contractsTs).toContain('next_runs');
  });

  it('aligns SessionChanges gitCompare mode values with workspace_git_changes.v', () => {
    const gitChangesV = readRepoFile('workspace_git_changes.v');
    const bridgeTs = readRepoFile('desktop/src/data/veasel-bridge.ts');

    expect(gitChangesV).toContain("raw_mode.trim_space().to_lower() == 'two'");
    expect(bridgeTs).not.toContain("mode: 'two-dot' | 'three-dot'");
  });
});
