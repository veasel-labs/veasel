import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ReceiptsProvider } from '../../ui';
import SocialView from './SocialView';

const socialState = vi.hoisted(() => ({
  estimateSocialCost: vi.fn(async () => ({
    ok: true,
    platform: 'x',
    draft_only: false,
    estimated_cost_usd: 0.21,
    has_url: true,
    warnings: ['External URL card enrichment estimates ~$0.200/request on pay-per-use X API v2.'],
    breakdown: ['Post create: $0.010', 'URL metadata card: $0.200'],
    subscription_truth: 'Consumer X Premium / Basic does NOT include API v2 credits.',
  })),
  parseIntentDiff: vi.fn(async (instruction: string) => ({
    ok: true,
    intent_id: 'int_1',
    safe_to_apply: true,
    blocked_reasons: [],
    changes: [{ field: 'status', from: 'active', to: 'paused' }],
    proposed: {
      id: 'int_1',
      title: 'Weekly HorneroOS Dispatch',
      kind: 'campaign',
      scope: 'social',
      priority: 1,
      status: 'paused',
      natural_language_spec: instruction,
      constraints: {
        public_source_allowlist: ['HorneroOS'],
        auto_reply_enabled: false,
        review_required: true,
        max_budget_usd: 2,
        max_daily_posts: 2,
        channel_exclusions: [],
      },
      revisions: [],
    },
  })),
  applyIntentDiff: vi.fn(async () => ({ ok: true, intent: { id: 'int_1', status: 'paused' } })),
  pauseSocialGlobal: vi.fn(async () => ({
    ok: true,
    paused: true,
    pause_reason: 'Global operator freeze',
    updated_at: '',
  })),
  approveSocialCampaign: vi.fn(async () => ({ ok: true, campaign: { id: 'camp_1', status: 'approved' } })),
  estimateYouTubeQuota: vi.fn(async () => ({
    ok: true,
    total_units: 2102,
    daily_limit_units: 10000,
    remaining_after_run: 7898,
    max_full_uploads_day: 6,
    breakdown: ['videos.insert: 1600 units', 'thumbnails.set: 50 units', 'captions.insert x1: 400 units'],
    warnings: ['Unverified Google OAuth apps can only upload private videos.'],
  })),
  partialMode: false,
  partialNestedMode: false,
}));

vi.mock('../../data/studios', () => ({
  useEnabledStudioSurfaces: () => ({ creativeEnabled: false, socialEnabled: true, studiosLoaded: true }),
  useContinuousLoops: () => ({ data: { ok: true, loops: [] } }),
}));

vi.mock('../../data/backend', () => ({
  requireClient: (c: unknown) => c,
  useBackend: () => ({
    client: {
      socialStatus: async () => ({ ok: true, paused: false, updated_at: '' }),
      listSocialAdapters: async () =>
        socialState.partialMode
          ? ({} as never)
          : socialState.partialNestedMode
            ? ({ ok: true, adapters: [{ id: 'x', name: 'X', tier: 1, available: true, notes: '' }] } as never)
            : {
                ok: true,
                adapters: [
                  {
                    id: 'x',
                    name: 'X (Twitter)',
                    tier: 1,
                    available: true,
                    notes: 'Draft-only safe without API credits',
                    capabilities: {
                      read_timeline: true,
                      read_metrics: true,
                      publish_text: true,
                      publish_media: true,
                      publish_thread: true,
                      schedule_native: false,
                      delete_post: true,
                      auth_mode: 'oauth2-pkce-or-draft-only',
                      cost_model: 'pay-per-use',
                      draft_only_fallback: true,
                    },
                  },
                ],
              },
      listSocialAccounts: async () =>
        socialState.partialMode
          ? ({} as never)
          : {
              ok: true,
              accounts: [
                {
                  id: 'x_unverified',
                  platform: 'x',
                  handle: '',
                  verified: false,
                  identity_label: 'Unverified / Draft-Only',
                  auth_mode: 'draft-only',
                  status: 'draft-only',
                  paused: false,
                  auto_reply_enabled: false,
                  updated_at: '',
                },
              ],
            },
      listSocialBrands: async () =>
        socialState.partialMode
          ? ({} as never)
          : {
              ok: true,
              brands: [
                {
                  id: 'founder',
                  owner: 'founder',
                  voice_traits: ['technical', 'direct'],
                  languages: ['en'],
                  banned_phrases: ['delve', 'game-changer'],
                  ban_em_dashes: true,
                  require_claim_links: true,
                  public_source_allowlist: ['HorneroOS'],
                  feedback_log: [],
                },
              ],
            },
      listIntents: async () =>
        socialState.partialMode
          ? ({} as never)
          : socialState.partialNestedMode
            ? ({
                ok: true,
                intents: [
                  {
                    id: 'int_nested',
                    title: 'Intent without constraints',
                    kind: 'campaign',
                    scope: 'global',
                    priority: 50,
                    status: 'active',
                  },
                ],
              } as never)
            : {
                ok: true,
                intents: [
                  {
                    id: 'int_1',
                    title: 'Weekly HorneroOS Dispatch',
                    kind: 'campaign',
                    scope: 'social',
                    priority: 1,
                    status: 'active',
                    natural_language_spec: 'Post concise changelog updates',
                    constraints: {
                      public_source_allowlist: ['HorneroOS'],
                      auto_reply_enabled: false,
                      review_required: true,
                      max_budget_usd: 2,
                      max_daily_posts: 2,
                      channel_exclusions: [],
                    },
                    revisions: [],
                  },
                ],
              },
      listSocialCampaigns: async () =>
        socialState.partialMode
          ? ({
              ok: true,
              campaigns: [{ id: 'camp_partial', title: 'Partial Camp', body: 'Body', status: 'draft' }],
            } as never)
          : socialState.partialNestedMode
            ? ({
                ok: true,
                campaigns: [
                  {
                    id: 'camp_yt_null',
                    platform: 'youtube',
                    title: 'YT Null Checkpoints',
                    body: 'Body',
                    status: 'draft',
                    checkpoints_json: 'null',
                  },
                ],
              } as never)
            : {
                ok: true,
                campaigns: [
                  {
                    id: 'camp_1',
                    platform: 'x',
                    account_id: 'x_unverified',
                    brand_id: 'founder',
                    title: 'HorneroOS 0.9',
                    body: 'Released deterministic scheduler.',
                    media_paths: [],
                    content_hash: 'hash1',
                    idempotency_key: 'idem1234567890',
                    status: 'review_pending',
                    lint_warnings: [],
                    cost_estimate_usd: 0,
                    created_at: '',
                    updated_at: '',
                  },
                  {
                    id: 'camp_sim',
                    platform: 'buffer',
                    account_id: '',
                    brand_id: 'founder',
                    title: 'Simulated Release',
                    body: 'Dry run preview.',
                    media_paths: [],
                    content_hash: 'hash_sim',
                    idempotency_key: 'idemsim1234567',
                    status: 'simulated',
                    lint_warnings: [],
                    cost_estimate_usd: 0,
                    created_at: '',
                    updated_at: '',
                  },
                  {
                    id: 'camp_exp',
                    platform: 'linkedin',
                    account_id: '',
                    brand_id: 'founder',
                    title: 'Exported Release',
                    body: 'Draft only export.',
                    media_paths: [],
                    content_hash: 'hash_exp',
                    idempotency_key: 'idemexp1234567',
                    status: 'exported',
                    lint_warnings: [],
                    cost_estimate_usd: 0,
                    created_at: '',
                    updated_at: '',
                  },
                  {
                    id: 'camp_yt',
                    platform: 'youtube',
                    account_id: '',
                    brand_id: 'founder',
                    title: 'Veasel Launch Demo',
                    body: 'Demo walkthrough.',
                    media_paths: ['export/demo.mp4'],
                    content_hash: 'hash_yt',
                    idempotency_key: 'idemyt12345678',
                    status: 'simulated',
                    upload_session_uri: 'simulated://youtube/resumable/abc',
                    checkpoints_json: JSON.stringify({
                      upload_session_uri: 'simulated://youtube/resumable/abc',
                      youtube_video_id: '',
                      thumbnail_done: true,
                      captions_done: ['en.srt'],
                      playlist_done: true,
                      processing_status: 'simulated',
                    }),
                    lint_warnings: [],
                    cost_estimate_usd: 0,
                    created_at: '',
                    updated_at: '',
                  },
                ],
              },
      listSocialMetrics: async () => (socialState.partialMode ? ({} as never) : { ok: true, metrics: [] }),
      listSocialExperiments: async () => (socialState.partialMode ? ({} as never) : { ok: true, experiments: [] }),
      estimateSocialCost: socialState.estimateSocialCost,
      parseIntentDiff: socialState.parseIntentDiff,
      applyIntentDiff: socialState.applyIntentDiff,
      pauseSocialGlobal: socialState.pauseSocialGlobal,
      approveSocialCampaign: socialState.approveSocialCampaign,
      estimateYouTubeQuota: socialState.estimateYouTubeQuota,
      resumeSocialGlobal: vi.fn(),
      upsertSocialAccount: vi.fn(),
      verifySocialAccount: vi.fn(),
      pauseSocialAccount: vi.fn(),
      saveSocialBrand: vi.fn(),
      lintSocialCopy: vi.fn(),
      createSocialCampaign: vi.fn(),
      scheduleSocialCampaign: vi.fn(),
      cancelSocialCampaign: vi.fn(),
      publishSocialCampaign: vi.fn(),
      reconcileSocialCampaign: vi.fn(),
      pauseIntent: vi.fn(),
      resumeIntent: vi.fn(),
      reprioritizeIntent: vi.fn(),
      recordSocialMetric: vi.fn(),
      createSocialExperiment: vi.fn(),
      tickContinuousLoop: vi.fn(),
      pauseContinuousLoop: vi.fn(),
      resumeContinuousLoop: vi.fn(),
    },
  }),
}));

vi.mock('../../shell/useSessionContext', () => ({
  useSessionContext: () => ({ context: { workspace: '/ws' }, href: (p: string) => p }),
}));

function renderSocial() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReceiptsProvider>
        <MemoryRouter>
          <SocialView />
        </MemoryRouter>
      </ReceiptsProvider>
    </QueryClientProvider>,
  );
}

describe('SocialView', () => {
  it('enforces live em-dash/AI-hype linting, NL intent diff preview, X honesty & cost estimation, Review Inbox, and Global Pause', async () => {
    const user = userEvent.setup();
    renderSocial();

    // Live linter flags em-dash, double-hyphen, and AI-hype words in Compose Draft Campaign dialog
    await user.click(await screen.findByRole('button', { name: '+ Compose Draft' }));
    const composeDialog = await screen.findByRole('dialog', { name: 'Compose Draft Campaign' });
    const copyBox = within(composeDialog).getByLabelText('Post copy');
    await user.type(copyBox, 'Let us delve into this game-changer — fast -- now');
    const warnList = within(composeDialog).getByRole('list', { name: 'Live editorial warnings' });
    expect(within(warnList).getByText(/Em dash/i)).toBeInTheDocument();
    expect(within(warnList).getByText(/Double-hyphen/i)).toBeInTheDocument();
    expect(within(warnList).getByText(/Generic AI hype phrase "delve"/i)).toBeInTheDocument();
    await user.click(within(composeDialog).getByRole('button', { name: 'Cancel' }));

    // Review Inbox Approve uses approval_revision_hash (never content_hash) & renders honest status pills
    expect(screen.getAllByText('simulated').length).toBeGreaterThan(0);
    expect(screen.getByText('exported')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      expect(socialState.approveSocialCampaign).toHaveBeenCalledWith(
        'camp_1',
        expect.not.objectContaining({ expected_revision_hash: 'hash1' }),
      );
    });
    await user.click(screen.getByRole('button', { name: 'Pause All Social' }));
    await waitFor(() => {
      expect(socialState.pauseSocialGlobal).toHaveBeenCalled();
    });

    // Switch to YouTube Tier-1 & Quota tab and verify aligned request/response + checkpoint fields
    await user.click(screen.getByRole('tab', { name: /YouTube Tier-1 & Quota/i }));
    await user.click(screen.getByRole('button', { name: 'Estimate YouTube Quota' }));
    await waitFor(() => {
      expect(socialState.estimateYouTubeQuota).toHaveBeenCalledWith(
        expect.objectContaining({
          caption_tracks: 1,
          include_playlist: false,
          status_poll_calls: 2,
        }),
      );
    });
    expect(await screen.findByText('2102 / 10000')).toBeInTheDocument();
    expect(screen.getByText('7898 units')).toBeInTheDocument();
    expect(screen.getByText('yes / 1 / yes')).toBeInTheDocument();

    // Switch to X Wizard, Cost & Adapters tab
    await user.click(screen.getByRole('tab', { name: /X Wizard, Cost & Adapters/i }));
    expect(await screen.findByText(/Consumer X subscriptions/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Unverified \/ Draft-Only/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/auto_reply_enabled: false/i).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Estimate Pre-Flight Cost' }));
    await waitFor(() => {
      expect(socialState.estimateSocialCost).toHaveBeenCalled();
    });
    expect(await screen.findByText('$0.210 USD')).toBeInTheDocument();

    // Switch to Persistent Intent Stack tab & preview/apply NL Intent Diff
    await user.click(screen.getByRole('tab', { name: /Persistent Intent Stack/i }));
    await user.selectOptions(screen.getByLabelText(/Target intent/i), 'int_1');
    const nlInput = screen.getByLabelText(/Natural-language instruction/i);
    await user.type(nlInput, 'pause social posting');
    await user.click(screen.getByRole('button', { name: 'Preview NL Diff' }));
    const confirmApply = await screen.findByRole('button', { name: 'Apply Verified Diff' });
    await user.click(confirmApply);
    await waitFor(() => {
      expect(socialState.applyIntentDiff).toHaveBeenCalledWith('int_1', 'pause social posting');
    });
  });

  it('supports Review Inbox sticky filters, Calendar grouping toggle, and modal YouTube comment ingestion', async () => {
    const user = userEvent.setup();
    renderSocial();

    expect(await screen.findByText('HorneroOS 0.9')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Calendar' }));
    expect(screen.getByText(/Unscheduled \(4\)/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search campaigns'), 'Veasel Launch');
    expect(screen.getByText('Veasel Launch Demo')).toBeInTheDocument();
    expect(screen.queryByText('HorneroOS 0.9')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /YouTube Tier-1 & Quota/i }));
    await user.click(screen.getByRole('button', { name: 'Ingest Comment' }));
    const commentDialog = await screen.findByRole('dialog', { name: /Ingest YouTube Comment: Veasel Launch Demo/i });
    expect(within(commentDialog).getByLabelText('Comment text')).toBeInTheDocument();
    await user.click(within(commentDialog).getByRole('button', { name: 'Cancel' }));
  });

  it('renders cleanly when social endpoints omit optional arrays on campaigns, experiments, NL diffs, and cost estimates', async () => {
    const user = userEvent.setup();
    socialState.partialMode = true;
    socialState.estimateSocialCost.mockResolvedValueOnce({
      ok: true,
      platform: 'x',
      draft_only: true,
      estimated_cost_usd: 0,
      has_url: false,
      subscription_truth: 'Draft-only mode',
    } as never);
    socialState.parseIntentDiff.mockResolvedValueOnce({
      ok: true,
      safe_to_apply: false,
    } as never);

    try {
      renderSocial();
      expect(await screen.findByText('Partial Camp')).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /X Wizard, Cost & Adapters/i }));
      await user.click(screen.getByRole('button', { name: 'Estimate Pre-Flight Cost' }));
      expect(await screen.findByText('$0.000 USD')).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /Persistent Intent Stack/i }));
      await user.type(screen.getByLabelText(/Natural-language instruction/i), 'pause');
      await user.click(screen.getByRole('button', { name: 'Preview NL Diff' }));
      expect(await screen.findByText('Blocked fail-closed')).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /Metrics, A\/B & Loops/i }));
      expect(await screen.findByText('A/B Experiments')).toBeInTheDocument();
    } finally {
      socialState.partialMode = false;
    }
  });

  it('renders cleanly when intents omit constraints, adapters omit capabilities, and youtube checkpoints_json is "null"', async () => {
    const user = userEvent.setup();
    socialState.partialNestedMode = true;
    try {
      renderSocial();
      expect(await screen.findByText('YT Null Checkpoints')).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /Persistent Intent Stack/i }));
      expect(await screen.findByText('Intent without constraints')).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /X Wizard, Cost & Adapters/i }));
      expect(await screen.findByText(/X \(Tier 1\)/)).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /YouTube Tier-1 & Quota/i }));
      expect(await screen.findByText('YT Null Checkpoints')).toBeInTheDocument();
    } finally {
      socialState.partialNestedMode = false;
    }
  });
});
