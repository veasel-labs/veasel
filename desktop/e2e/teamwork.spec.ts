import { expect, test } from '@playwright/test';

const SESSION_ID = 'sess-e2e-1';
const TEAM_ID = 'team-e2e-1';
const EDIT_ID = 'edit-e2e-1';

function buildSnapshot(overrides: {
  status?: string;
  phaseLabel?: string;
  phaseIndex?: number;
  generating?: boolean;
  round?: number;
  readyToLaunch?: boolean;
  summary?: string;
}) {
  const status = overrides.status ?? 'interviewing';
  return {
    run: {
      id: TEAM_ID,
      request_id: 'req-e2e-1',
      session_id: SESSION_ID,
      goal: 'Build teamwork E2E feature',
      refined_brief: 'Build teamwork E2E feature with verified tests.',
      status,
      phase_label: overrides.phaseLabel ?? 'Scoping Interview',
      phase_index: overrides.phaseIndex ?? 1,
      phase_total: 4,
      skip_interview: false,
      execution_policy: 'ask',
      summary: overrides.summary ?? '',
      error: '',
      cancel_requested: false,
      created_at: '2026-12-10T00:00:00.000Z',
      updated_at: '2026-12-10T00:01:00.000Z',
    },
    interview: {
      generating: overrides.generating ?? false,
      round: overrides.round ?? 1,
      max_rounds: 2,
      ready_to_launch: overrides.readyToLaunch ?? false,
      questions:
        status === 'interviewing' && !(overrides.generating ?? false)
          ? [
              {
                id: 'q1',
                header: 'Scope',
                question: 'Which package should be updated?',
                options: [
                  { label: 'Desktop only', description: 'Limit changes to desktop/' },
                  { label: 'Full stack', description: 'Update runtime and desktop' },
                ],
                allow_other: true,
              },
            ]
          : [],
      answers: [],
    },
    members:
      status === 'interviewing'
        ? []
        : [
            {
              id: 'm-coord',
              team_id: TEAM_ID,
              name: 'coordinator',
              role: 'coordinator',
              agent_id: '',
              status: status === 'completed' ? 'completed' : 'working',
              activity: status === 'completed' ? 'Synthesized result' : 'Coordinating team',
              owned_paths: [],
              created_at: '2026-12-10T00:00:00.000Z',
              updated_at: '2026-12-10T00:01:00.000Z',
            },
            {
              id: 'm-impl',
              team_id: TEAM_ID,
              name: 'implementer-1',
              role: 'implementer',
              agent_id: 'implementer',
              subagent_run_id: 'sub-e2e-1',
              task_id: 't1',
              status: 'completed',
              owned_paths: ['src/feature.ts'],
              model: 'claude-sonnet',
              result_summary: 'Implemented src/feature.ts',
              created_at: '2026-12-10T00:00:00.000Z',
              updated_at: '2026-12-10T00:01:00.000Z',
            },
          ],
    tasks:
      status === 'interviewing'
        ? []
        : [
            {
              id: 't1',
              team_id: TEAM_ID,
              seq: 1,
              title: 'Implement feature module',
              description: 'Create src/feature.ts',
              role: 'implementer',
              assigned_member: 'implementer-1',
              subagent_run_id: 'sub-e2e-1',
              owned_paths: ['src/feature.ts'],
              depends_on: [],
              status: 'completed',
              note: 'Tests pass',
              created_at: '2026-12-10T00:00:00.000Z',
              updated_at: '2026-12-10T00:01:00.000Z',
            },
          ],
    board:
      status === 'interviewing'
        ? []
        : [
            {
              id: 1,
              team_id: TEAM_ID,
              seq: 1,
              author: 'coordinator',
              kind: 'brief',
              body: 'Dispatched implementer-1 for #1',
              refs: ['src/feature.ts'],
              created_at: '2026-12-10T00:00:00.000Z',
            },
            {
              id: 2,
              team_id: TEAM_ID,
              seq: 2,
              author: 'implementer-1',
              kind: 'done',
              body: '[done] Implemented src/feature.ts',
              created_at: '2026-12-10T00:01:00.000Z',
            },
          ],
  };
}

test.describe('Focus /teamwork end-to-end renderer flows', () => {
  test('intercepts /teamwork in composer, completes interview, tracks live board, integrates, and approves proposal', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    let currentSnapshot: ReturnType<typeof buildSnapshot> | null = null;
    let postedChatMessage = false;
    let interviewLaunchCalls = 0;
    let proposalStatus: 'pending' | 'applied' = 'pending';
    let proposalsVisible = false;

    await page.route('**/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();

      if (path === '/v1/events') {
        const sseLines = ['retry: 60000'];
        if (currentSnapshot) {
          sseLines.push(
            `event: teamwork.started`,
            `data: ${JSON.stringify({ id: 1, type: 'teamwork.started', session_id: SESSION_ID, data: { teamwork_id: TEAM_ID } })}`,
          );
        }
        await route.fulfill({
          status: 200,
          headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
          body: `${sseLines.join('\n')}\n\n`,
        });
        return;
      }

      if (path === '/v1/providers/cli') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: 'claude-code',
              name: 'Claude Code',
              exec: 'claude',
              protocol: 'stream-json',
              installed: true,
              version: '1.0.0',
              auth_probe_present: true,
              auth_state: 'verified',
              auth_method: 'oauth',
              account_mode: 'pro',
              auth_error: '',
              permission_modes: ['ask', 'accept-edits', 'plan', 'bypass'],
              session_resume_verified: true,
              usage_reporting: 'session',
              launchable: true,
            },
          ]),
        });
        return;
      }

      if (path === '/v1/sessions' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: SESSION_ID,
              title: 'Demo Repo Session',
              directory: '/ws/demo',
              created_at: '2026-12-10T00:00:00.000Z',
              preferred_provider: 'claude-code',
              permission_mode: 'ask',
            },
          ]),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}` && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: SESSION_ID,
            title: 'Demo Repo Session',
            directory: '/ws/demo',
            created_at: '2026-12-10T00:00:00.000Z',
            preferred_provider: 'claude-code',
            permission_mode: 'ask',
          }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/messages` && method === 'POST') {
        postedChatMessage = true;
        await route.fulfill({ status: 202, contentType: 'application/json', body: '{}' });
        return;
      }

      if (
        path === `/v1/sessions/${SESSION_ID}/messages` ||
        path === `/v1/sessions/${SESSION_ID}/events` ||
        path === `/v1/sessions/${SESSION_ID}/cli-approvals` ||
        path === `/v1/sessions/${SESSION_ID}/operations`
      ) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/workspace/git/changes`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            branch: 'feat/teamwork',
            changes:
              proposalStatus === 'applied'
                ? [{ index: 'M', worktree: ' ', path: 'src/feature.ts', untracked: false }]
                : [],
            truncated: false,
          }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/workspace/git/diff`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            path: 'src/feature.ts',
            staged: true,
            diff: '+export const feature = 1;',
            truncated: false,
          }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/teamwork` && method === 'GET') {
        const active =
          currentSnapshot && !['completed', 'failed', 'cancelled'].includes(currentSnapshot.run.status)
            ? currentSnapshot
            : null;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            session_id: SESSION_ID,
            active,
            runs: currentSnapshot ? [currentSnapshot.run] : [],
          }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/teamwork/${TEAM_ID}` && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentSnapshot),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/teamwork` && method === 'POST') {
        currentSnapshot = buildSnapshot({ status: 'interviewing', phaseLabel: 'Scoping Interview', phaseIndex: 1 });
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify(currentSnapshot),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/teamwork/${TEAM_ID}/interview` && method === 'POST') {
        if (!currentSnapshot || currentSnapshot.run.status !== 'interviewing') {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Teamwork run is no longer in the interview phase' }),
          });
          return;
        }
        const body = request.postDataJSON() as { action: string };
        if (body.action === 'answer') {
          currentSnapshot = buildSnapshot({
            status: 'interviewing',
            phaseLabel: 'Scoping Interview',
            phaseIndex: 1,
            round: 2,
            readyToLaunch: true,
          });
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(currentSnapshot),
          });
          return;
        }
        interviewLaunchCalls += 1;
        currentSnapshot = buildSnapshot({
          status: 'completed',
          phaseLabel: 'Completed',
          phaseIndex: 4,
          summary: 'Teamwork completed and verified.',
        });
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify(currentSnapshot),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/teamwork/${TEAM_ID}/integrate` && method === 'POST') {
        proposalsVisible = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            team_id: TEAM_ID,
            results: [],
            total_proposals: 1,
            total_conflicts: 0,
          }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/workspace/edits` && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            proposalsVisible
              ? [
                  {
                    id: EDIT_ID,
                    path: 'src/feature.ts',
                    status: proposalStatus,
                    created_at: '2026-12-10T00:01:00.000Z',
                    updated_at: '2026-12-10T00:01:00.000Z',
                  },
                ]
              : [],
          ),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/workspace/edits/${EDIT_ID}` && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: EDIT_ID,
            session_id: SESSION_ID,
            path: 'src/feature.ts',
            diff: '--- a/src/feature.ts\n+++ b/src/feature.ts\n+export const feature = 1;',
            status: proposalStatus,
            created_at: '2026-12-10T00:01:00.000Z',
            updated_at: '2026-12-10T00:01:00.000Z',
          }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/workspace/edits/${EDIT_ID}/approve` && method === 'POST') {
        proposalStatus = 'applied';
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: EDIT_ID, status: 'applied' }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/diff-comments` && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([]),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/diff-comments` && method === 'POST') {
        const body = request.postDataJSON() as { path: string; line: number; hunk: string; comment: string };
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'dc-e2e-1',
            session_id: SESSION_ID,
            team_id: TEAM_ID,
            worker_id: 'implementer-1',
            path: body.path,
            line: body.line,
            hunk: body.hunk,
            comment: body.comment,
            status: 'dispatched',
            created_at: '2026-12-10T00:02:00.000Z',
            target_session_id: 'sub-sess-1',
            dispatched: true,
            routed_to: 'teamwork_worker',
          }),
        });
        return;
      }

      await route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"unhandled mock"}' });
    });

    await page.goto(`/#/focus?thread=${SESSION_ID}`);
    const composer = page.getByLabel('Message');
    await expect(composer).toBeVisible();

    await composer.fill('/teamwork Build teamwork E2E feature');
    await expect(page.getByText('/teamwork', { exact: true })).toBeVisible();
    await composer.press('Enter');

    expect(postedChatMessage).toBe(false);

    // Interview dialog opens with scoping question
    const dialog = page.getByRole('dialog', { name: 'Teamwork Scoping Interview' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('radio', { name: 'Desktop only' }).check();
    await dialog.getByRole('button', { name: 'Submit Answers' }).click();

    await expect(dialog.getByRole('button', { name: 'Launch Team' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Launch Team' }).click();

    // Inspector switches to Teamwork tab and displays live team state across Roster / Tasks / Board sub-tabs
    const teamworkTab = page.getByRole('tab', { name: 'Teamwork' });
    await expect(teamworkTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('region', { name: 'Team roster' }).getByText('implementer-1')).toBeVisible();
    await page.getByRole('tab', { name: /Tasks/i }).click();
    await expect(page.getByText('#1 Implement feature module')).toBeVisible();
    await page.getByRole('tab', { name: /Board/i }).click();
    await expect(page.getByText('[done] Implemented src/feature.ts')).toBeVisible();

    // Integrate Changes switches to Working tree and exposes pending proposal
    await page.getByRole('button', { name: 'Integrate Changes' }).click();
    await expect(page.getByRole('tab', { name: 'Working tree' })).toHaveAttribute('aria-selected', 'true');

    const proposalBtn = page.getByRole('button', { name: /src\/feature\.ts/ });
    await expect(proposalBtn).toBeVisible();
    await proposalBtn.click();

    await expect(page.getByLabel('Changes to src/feature.ts')).toContainText('+export const feature = 1;');
    await page.getByRole('button', { name: 'Approve' }).click();

    await expect(page.getByRole('heading', { name: /Pending proposals/ })).toBeHidden();

    // Line-level Ask Worker diff review on applied file
    const diffLineBtn = page.getByRole('button', { name: 'Ask worker about src/feature.ts line 1' });
    await expect(diffLineBtn).toBeVisible();
    await diffLineBtn.click();
    await page.getByRole('textbox', { name: 'Diff comment' }).fill('Document this exported constant');
    await page.getByRole('button', { name: 'Ask Worker', exact: true }).click();
    await expect(page.getByText(/routed to worker implementer-1/)).toBeVisible();

    expect(interviewLaunchCalls).toBe(1);
    expect(pageErrors).toEqual([]);
  });

  test('launches Teamwork from NewSession with no active thread by creating a session first', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('veasel.focus.folders', JSON.stringify(['/ws/demo']));
    });

    let createdSession = false;
    let activeTeamwork: ReturnType<typeof buildSnapshot> | null = null;

    await page.route('**/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();

      if (path === '/v1/events') {
        await route.fulfill({
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
          body: 'retry: 60000\n\n',
        });
        return;
      }

      if (path === '/v1/providers/cli') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: 'claude-code',
              name: 'Claude Code',
              exec: 'claude',
              protocol: 'stream-json',
              installed: true,
              version: '1.0.0',
              auth_probe_present: true,
              auth_state: 'verified',
              auth_method: 'oauth',
              account_mode: 'pro',
              auth_error: '',
              permission_modes: ['ask'],
              session_resume_verified: true,
              usage_reporting: 'session',
              launchable: true,
            },
          ]),
        });
        return;
      }

      if (path === '/v1/sessions' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            createdSession
              ? [
                  {
                    id: SESSION_ID,
                    title: 'New Teamwork Goal',
                    directory: '/ws/demo',
                    created_at: '2026-12-10T00:00:00.000Z',
                    preferred_provider: 'claude-code',
                    permission_mode: 'ask',
                  },
                ]
              : [],
          ),
        });
        return;
      }

      if (path === '/v1/sessions' && method === 'POST') {
        createdSession = true;
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            id: SESSION_ID,
            title: 'New Teamwork Goal',
            directory: '/ws/demo',
            created_at: '2026-12-10T00:00:00.000Z',
            preferred_provider: 'claude-code',
            permission_mode: 'ask',
          }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}` && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: SESSION_ID,
            title: 'New Teamwork Goal',
            directory: '/ws/demo',
            created_at: '2026-12-10T00:00:00.000Z',
            preferred_provider: 'claude-code',
            permission_mode: 'ask',
          }),
        });
        return;
      }

      if (
        path === `/v1/sessions/${SESSION_ID}/messages` ||
        path === `/v1/sessions/${SESSION_ID}/events` ||
        path === `/v1/sessions/${SESSION_ID}/cli-approvals` ||
        path === `/v1/sessions/${SESSION_ID}/operations` ||
        path === `/v1/sessions/${SESSION_ID}/workspace/edits`
      ) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/workspace/git/changes`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ branch: 'main', changes: [], truncated: false }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/teamwork` && method === 'POST') {
        activeTeamwork = buildSnapshot({ status: 'running', phaseLabel: 'Executing', phaseIndex: 3 });
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify(activeTeamwork),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/teamwork` && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            session_id: SESSION_ID,
            active: activeTeamwork,
            runs: activeTeamwork ? [activeTeamwork.run] : [],
          }),
        });
        return;
      }

      await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    });

    await page.goto('/#/focus');
    await page.getByRole('button', { name: 'Start Teamwork' }).click();

    const dialog = page.getByRole('dialog', { name: 'New Teamwork Session' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Teamwork goal').fill('New Teamwork Goal');
    await dialog.getByRole('button', { name: 'Skip Interview & Launch' }).click();

    await expect(page).toHaveURL(new RegExp(`thread=${SESSION_ID}`));
    await expect(page.getByRole('tab', { name: 'Teamwork' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('region', { name: 'Team roster' }).getByText('implementer-1')).toBeVisible();
  });
});
