import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { requireClient, useBackend } from '../../data/backend';
import { useContinuousLoops, useEnabledStudioSurfaces } from '../../data/studios';
import {
  type IntentDiffPreview,
  type PersistentIntent,
  type SocialCampaignItem,
  type SocialCostEstimateResult,
  type SocialLintResult,
  type YouTubeDiagnostics,
  type YouTubeQuotaEstimateResult,
  type YouTubeUploadCheckpoints,
} from '../../lib/api';
import { qk } from '../../lib/query/keys';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  BrandMark,
  Button,
  ButtonRow,
  EmptyState,
  ErrorState,
  Field,
  KeyValue,
  PageHeader,
  Panel,
  Select,
  Stack,
  StatusBadge,
  TextInput,
  useReceipts,
  type Tone,
} from '../../ui';
import { lintCopyLive } from './socialLint';
import styles from './social.module.css';

type SocialTab = 'inbox' | 'intents' | 'brand' | 'x-wizard' | 'youtube' | 'metrics';

export interface SocialViewProps {
  embedded?: boolean;
  projectId?: string;
}

function campaignTone(status: string): Tone {
  if (status === 'published' || status === 'approved') return 'ok';
  if (status === 'simulated' || status === 'exported' || status === 'dispatching' || status === 'publishing') {
    return 'info';
  }
  if (status === 'review_pending' || status === 'scheduled' || status === 'uncertain') return 'warn';
  if (status === 'failed' || status === 'missed_window' || status === 'rejected') return 'err';
  return 'idle';
}

export default function SocialView(props: SocialViewProps = {}) {
  const { embedded = false, projectId } = props;
  const { backend, client } = useBackend();
  const { context } = useSessionContext();
  const queryClient = useQueryClient();
  const { push: pushReceipt } = useReceipts();
  const workspace = context.workspace || backend?.harness?.path || '';

  const { socialEnabled, studiosLoaded } = useEnabledStudioSurfaces(workspace);
  const [tab, setTab] = useState<SocialTab>('inbox');

  const statusQuery = useQuery({
    queryKey: qk.social.status(),
    queryFn: () => requireClient(client).getSocialStatus(),
    enabled: client !== null,
  });
  const adaptersQuery = useQuery({
    queryKey: qk.social.adapters(),
    queryFn: () => requireClient(client).listSocialAdapters(),
    enabled: client !== null,
  });
  const accountsQuery = useQuery({
    queryKey: qk.social.accounts(),
    queryFn: () => requireClient(client).listSocialAccounts(),
    enabled: client !== null,
  });
  const brandsQuery = useQuery({
    queryKey: qk.social.brands(workspace),
    queryFn: () => requireClient(client).listSocialBrands(workspace || undefined),
    enabled: client !== null,
  });
  const campaignsQuery = useQuery({
    queryKey: qk.social.campaigns(),
    queryFn: () => requireClient(client).listSocialCampaigns(),
    enabled: client !== null,
  });
  const intentsQuery = useQuery({
    queryKey: qk.intents.list(workspace),
    queryFn: () => requireClient(client).listIntents(workspace || undefined),
    enabled: client !== null,
  });
  const metricsQuery = useQuery({
    queryKey: qk.social.metrics(),
    queryFn: () => requireClient(client).listSocialMetrics(),
    enabled: client !== null,
  });
  const experimentsQuery = useQuery({
    queryKey: qk.social.experiments(),
    queryFn: () => requireClient(client).listSocialExperiments(),
    enabled: client !== null,
  });
  const loopsQuery = useContinuousLoops();

  // --- Campaign composer state ---
  const [campPlatform, setCampPlatform] = useState('x');
  const [campAccountId, setCampAccountId] = useState('');
  const [campTitle, setCampTitle] = useState('');
  const [campBody, setCampBody] = useState('');
  const [campSourceRef, setCampSourceRef] = useState('');
  const [scheduleTargetId, setScheduleTargetId] = useState('');
  const [scheduleAt, setScheduleAt] = useState('2026-12-20T15:00:00Z');
  const [reconcilePostId, setReconcilePostId] = useState('');

  // --- Brand editor state ---
  const activeBrand = Array.isArray(brandsQuery.data?.brands) ? brandsQuery.data.brands[0] : undefined;
  const [brandId, setBrandId] = useState('default');
  const [brandOwner, setBrandOwner] = useState('default');
  const activeBrandId = activeBrand?.id || brandId.trim() || 'default';
  const [brandTraits, setBrandTraits] = useState('technical, concise, direct, no-hype');
  const [brandLanguages, setBrandLanguages] = useState('en, es-AR');
  const [brandBanned, setBrandBanned] = useState('delve, game-changer, revolutionize, tapestry, unlock the power');
  const [brandAllowlist, setBrandAllowlist] = useState('HorneroOS, vulpi-apps/vulpi, veasel-labs/veasel');
  const [brandBanEmDash, setBrandBanEmDash] = useState(true);
  const [brandRequireLinks, setBrandRequireLinks] = useState(true);
  const [serverLintResult, setServerLintResult] = useState<SocialLintResult | null>(null);

  useEffect(() => {
    if (!activeBrand) return;
    setBrandId(activeBrand.id);
    setBrandOwner(activeBrand.owner ?? '');
    setBrandTraits((Array.isArray(activeBrand.voice_traits) ? activeBrand.voice_traits : []).join(', '));
    setBrandLanguages((Array.isArray(activeBrand.languages) ? activeBrand.languages : []).join(', '));
    setBrandBanned((Array.isArray(activeBrand.banned_phrases) ? activeBrand.banned_phrases : []).join(', '));
    setBrandAllowlist(
      (Array.isArray(activeBrand.public_source_allowlist) ? activeBrand.public_source_allowlist : []).join(', '),
    );
    setBrandBanEmDash(Boolean(activeBrand.ban_em_dashes));
    setBrandRequireLinks(Boolean(activeBrand.require_claim_links));
  }, [activeBrand]);

  // --- Intent Stack state ---
  const [intentTitle, setIntentTitle] = useState('');
  const [intentKind, setIntentKind] = useState('campaign');
  const [intentScope, setIntentScope] = useState('studio:social-studio');
  const [intentPriority, setIntentPriority] = useState('60');
  const [intentSpec, setIntentSpec] = useState('');
  const [intentAllowlist, setIntentAllowlist] = useState('HorneroOS, vulpi-apps/vulpi, veasel-labs/veasel');
  const [nlInstruction, setNlInstruction] = useState('');
  const [nlTargetIntentId, setNlTargetIntentId] = useState('');
  const [nlPreview, setNlPreview] = useState<IntentDiffPreview | null>(null);

  // --- X Wizard & Cost Estimator state ---
  const [accountIdInput, setAccountIdInput] = useState('x-primary');
  const [accountPlatform, setAccountPlatform] = useState('x');
  const [accountHandle, setAccountHandle] = useState('');
  const [costAction, setCostAction] = useState('publish_post');
  const [costText, setCostText] = useState('');
  const [costReads, setCostReads] = useState('0');
  const [costDraftOnly, setCostDraftOnly] = useState(false);
  const [costResult, setCostResult] = useState<SocialCostEstimateResult | null>(null);

  // --- YouTube Tier-1 Adapter state ---
  const [ytAccountId, setYtAccountId] = useState('yt-primary');
  const [ytDiagnostics, setYtDiagnostics] = useState<YouTubeDiagnostics | null>(null);
  const [ytIncludeThumb, setYtIncludeThumb] = useState(true);
  const [ytCaptionsCount, setYtCaptionsCount] = useState('1');
  const [ytAddPlaylist, setYtAddPlaylist] = useState(false);
  const [ytVerifyReads, setYtVerifyReads] = useState('2');
  const [ytQuota, setYtQuota] = useState<YouTubeQuotaEstimateResult | null>(null);
  const [ytCommentAuthor, setYtCommentAuthor] = useState('@community-user');
  const [ytCommentText, setYtCommentText] = useState('');
  const [ytIngestResult, setYtIngestResult] = useState<string | null>(null);
  const [approvalConflictError, setApprovalConflictError] = useState<string | null>(null);

  // --- Metrics & Experiments state ---
  const [metricPlatform, setMetricPlatform] = useState('x');
  const [metricName, setMetricName] = useState('impressions');
  const [metricValue, setMetricValue] = useState('0');
  const [metricSource, setMetricSource] = useState<'direct_api' | 'estimate'>('estimate');
  const [expHypothesis, setExpHypothesis] = useState('');
  const [expVariantA, setExpVariantA] = useState('');
  const [expVariantB, setExpVariantB] = useState('');

  const liveWarnings = useMemo(
    () =>
      lintCopyLive(campBody, {
        banEmDashes: brandBanEmDash,
        extraBannedPhrases: brandBanned.split(','),
      }),
    [campBody, brandBanEmDash, brandBanned],
  );

  // --- Mutations ---
  const enableSocialStudio = useMutation({
    mutationFn: () =>
      requireClient(client).patchStudio('social-studio', {
        enabled: true,
        ...(workspace ? { workspace } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('studios') });
      pushReceipt({ tone: 'ok', title: 'Social Studio enabled' });
    },
  });

  const toggleGlobalPause = useMutation({
    mutationFn: (pause: boolean) =>
      pause
        ? requireClient(client).pauseSocialGlobal('Operator paused from Social Studio')
        : requireClient(client).resumeSocialGlobal(),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.social.status() });
      pushReceipt({
        tone: res.paused ? 'warn' : 'ok',
        title: res.paused ? 'Global Social Pause active' : 'Social runtime resumed',
      });
    },
  });

  const createCampaign = useMutation({
    mutationFn: () =>
      requireClient(client).createSocialCampaign({
        workspace: workspace || undefined,
        platform: campPlatform,
        account_id: campAccountId || undefined,
        brand_id: activeBrandId,
        title: campTitle.trim(),
        body: campBody,
        source_ref: campSourceRef.trim() || undefined,
      }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.social.campaigns() });
      setCampTitle('');
      setCampBody('');
      pushReceipt({ tone: 'ok', title: 'Created campaign draft', detail: res.campaign.id });
    },
  });

  const campaignAction = useMutation({
    mutationFn: async ({
      id,
      action,
      expectedRevisionHash,
    }: {
      id: string;
      action:
        'submit-review' | 'approve' | 'schedule' | 'publish-dry' | 'publish-buffer-draft' | 'cancel' | 'reconcile';
      expectedRevisionHash?: string;
    }) => {
      setApprovalConflictError(null);
      const api = requireClient(client);
      if (action === 'submit-review') return api.submitSocialCampaignReview(id);
      if (action === 'approve') {
        return api.approveSocialCampaign(
          id,
          expectedRevisionHash || workspace
            ? {
                ...(expectedRevisionHash ? { expected_revision_hash: expectedRevisionHash } : {}),
                ...(workspace ? { workspace } : {}),
              }
            : {},
        );
      }
      if (action === 'schedule') return api.scheduleSocialCampaign(id, scheduleAt, workspace || undefined);
      if (action === 'publish-dry')
        return api.publishSocialCampaign(id, { workspace: workspace || undefined, dry_run: true });
      if (action === 'publish-buffer-draft')
        return api.publishSocialCampaign(id, {
          workspace: workspace || undefined,
          dry_run: false,
          mode: 'saveToDraft',
        });
      if (action === 'cancel') return api.cancelSocialCampaign(id);
      return api.reconcileSocialCampaign(id, reconcilePostId.trim() || undefined);
    },
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.social.campaigns() });
      await queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
      setScheduleTargetId('');
      pushReceipt({ tone: 'info', title: `Campaign ${res.campaign.status}`, detail: res.campaign.title });
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('revision conflict')) {
        setApprovalConflictError(msg);
      }
    },
  });

  const estimateYtQuota = useMutation({
    mutationFn: () =>
      requireClient(client).estimateYouTubeQuota({
        include_video: true,
        include_thumbnail: ytIncludeThumb,
        caption_tracks: Number(ytCaptionsCount) || 0,
        include_playlist: ytAddPlaylist,
        status_poll_calls: Number(ytVerifyReads) || 0,
      }),
    onSuccess: (res) => setYtQuota(res),
  });

  const inspectYtDiagnostics = useMutation({
    mutationFn: () => requireClient(client).getYouTubeAccountDiagnostics(ytAccountId.trim() || 'yt-primary'),
    onSuccess: (res) => setYtDiagnostics(res),
  });

  const uploadYtCampaign = useMutation({
    mutationFn: (id: string) =>
      requireClient(client).uploadYouTubeCampaign(id, {
        workspace: workspace || undefined,
        dry_run: true,
      }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.social.campaigns() });
      pushReceipt({ tone: 'ok', title: 'YouTube resumable upload checkpoint updated', detail: res.campaign.id });
    },
  });

  const ingestYtComments = useMutation({
    mutationFn: (campaignId: string) =>
      requireClient(client).ingestYouTubeComments(campaignId, {
        project_id: projectId,
        comments: [
          {
            id: `ytc_${Date.now()}`,
            author: ytCommentAuthor.trim() || '@viewer',
            text: ytCommentText.trim(),
          },
        ],
      }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('feedback') });
      await queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
      const ingested = Array.isArray(res.ingested) ? res.ingested : [];
      setYtCommentText('');
      setYtIngestResult(`Ingested ${ingested.length} comment(s) into Feedback Triage.`);
    },
  });

  const saveBrand = useMutation({
    mutationFn: () =>
      requireClient(client).putSocialBrand(brandId.trim() || 'default', workspace, {
        owner: brandOwner.trim() || brandId.trim() || 'default',
        voice_traits: brandTraits
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        languages: brandLanguages
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        banned_phrases: brandBanned
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        public_source_allowlist: brandAllowlist
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        ban_em_dashes: brandBanEmDash,
        require_claim_links: brandRequireLinks,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.social.brands(workspace) });
      pushReceipt({ tone: 'ok', title: `Saved brands/${brandId}.yaml` });
    },
  });

  const runServerLint = useMutation({
    mutationFn: () =>
      requireClient(client).lintSocialBrandCopy(brandId.trim() || 'default', {
        workspace: workspace || undefined,
        text: campBody,
        source_ref: campSourceRef.trim() || undefined,
      }),
    onSuccess: (res) => setServerLintResult(res),
  });

  const createIntent = useMutation({
    mutationFn: () =>
      requireClient(client).createIntent({
        title: intentTitle.trim(),
        kind: intentKind,
        scope: intentScope.trim() || 'global',
        priority: Number(intentPriority) || 50,
        natural_language_spec: intentSpec.trim(),
        constraints: {
          public_source_allowlist: intentAllowlist
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          auto_reply_enabled: false,
          review_required: true,
        },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.intents.list(workspace) });
      setIntentTitle('');
      setIntentSpec('');
      pushReceipt({ tone: 'ok', title: 'Intent added to Persistent Intent Stack' });
    },
  });

  const mutateIntent = useMutation({
    mutationFn: async ({
      id,
      action,
      priority,
    }: {
      id: string;
      action: 'pause' | 'resume' | 'reprioritize' | 'delete';
      priority?: number;
    }) => {
      const api = requireClient(client);
      if (action === 'pause') return api.pauseIntent(id);
      if (action === 'resume') return api.resumeIntent(id);
      if (action === 'reprioritize') return api.reprioritizeIntent(id, priority ?? 80);
      return api.deleteIntent(id);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.intents.list(workspace) });
    },
  });

  const previewNlDiff = useMutation({
    mutationFn: () => requireClient(client).parseIntentDiff(nlInstruction.trim(), nlTargetIntentId || undefined),
    onSuccess: (res) => setNlPreview(res),
  });

  const applyNlDiff = useMutation({
    mutationFn: () => requireClient(client).applyIntentDiff(nlTargetIntentId, nlInstruction.trim()),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.intents.list(workspace) });
      setNlPreview(null);
      setNlInstruction('');
      pushReceipt({ tone: 'ok', title: 'Applied NL intent diff' });
    },
  });

  const upsertAccount = useMutation({
    mutationFn: () =>
      requireClient(client).upsertSocialAccount({
        id: accountIdInput.trim(),
        platform: accountPlatform,
        handle: accountHandle.trim(),
        auto_reply_enabled: false,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.social.accounts() });
      pushReceipt({ tone: 'ok', title: 'Saved social account (Unverified / Draft-Only until live check)' });
    },
  });

  const verifyAccount = useMutation({
    mutationFn: (id: string) => requireClient(client).verifySocialAccount(id),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.social.accounts() });
      pushReceipt({ tone: res.account.verified ? 'ok' : 'info', title: res.account.identity_label });
    },
  });

  const pauseAccount = useMutation({
    mutationFn: ({ id, paused }: { id: string; paused: boolean }) =>
      requireClient(client).pauseSocialAccount(id, paused),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.social.accounts() });
    },
  });

  const estimateCost = useMutation({
    mutationFn: () =>
      requireClient(client).estimateSocialCost({
        platform: 'x',
        action: costAction,
        text: costText,
        post_reads: Number(costReads) || 0,
        draft_only: costDraftOnly,
      }),
    onSuccess: (res) => setCostResult(res),
  });

  const recordMetric = useMutation({
    mutationFn: () =>
      requireClient(client).recordSocialMetric({
        platform: metricPlatform,
        metric_name: metricName.trim(),
        metric_value: Number(metricValue) || 0,
        source: metricSource,
        window_label: '7d',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.social.metrics() });
    },
  });

  const createExperiment = useMutation({
    mutationFn: () =>
      requireClient(client).createSocialExperiment({
        hypothesis: expHypothesis.trim(),
        variant_a: expVariantA.trim(),
        variant_b: expVariantB.trim(),
        metric_window: '7d',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.social.experiments() });
      setExpHypothesis('');
      setExpVariantA('');
      setExpVariantB('');
    },
  });

  const toggleLoop = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'tick' | 'pause' | 'resume' }) => {
      const api = requireClient(client);
      if (action === 'tick') return api.tickContinuousLoop(id, { force: true });
      if (action === 'pause') return api.pauseContinuousLoop(id);
      return api.resumeContinuousLoop(id);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.loops.continuous() });
    },
  });

  const globalPaused = statusQuery.data?.paused ?? false;
  const campaigns = Array.isArray(campaignsQuery.data?.campaigns) ? campaignsQuery.data.campaigns : [];
  const intents: PersistentIntent[] = Array.isArray(intentsQuery.data?.intents) ? intentsQuery.data.intents : [];
  const accounts = Array.isArray(accountsQuery.data?.accounts) ? accountsQuery.data.accounts : [];
  const adapters = Array.isArray(adaptersQuery.data?.adapters) ? adaptersQuery.data.adapters : [];
  const metrics = Array.isArray(metricsQuery.data?.metrics) ? metricsQuery.data.metrics : [];
  const experiments = Array.isArray(experimentsQuery.data?.experiments) ? experimentsQuery.data.experiments : [];
  const loops = Array.isArray(loopsQuery.data?.loops) ? loopsQuery.data.loops : [];

  return (
    <div className={styles.social}>
      {!embedded ? (
        <PageHeader
          eyebrow="Social Studio"
          title="Social & Community Operations"
          lede="Project-aware AI Community Manager with Draft-Only safety, Persistent Intent Stack, deterministic brand linting (zero em dashes, zero AI hype), and bounded continuous loops."
          actions={
            <ButtonRow>
              <StatusBadge
                tone={globalPaused ? 'warn' : 'ok'}
                label={globalPaused ? 'Global Pause Active' : 'Pipeline Active'}
              />
              <Button
                size="sm"
                variant={globalPaused ? 'primary' : 'danger'}
                busy={toggleGlobalPause.isPending}
                onClick={() => toggleGlobalPause.mutate(!globalPaused)}
              >
                {globalPaused ? 'Resume Social' : 'Pause All Social'}
              </Button>
            </ButtonRow>
          }
        />
      ) : (
        <ButtonRow>
          <StatusBadge
            tone={globalPaused ? 'warn' : 'ok'}
            label={globalPaused ? 'Global Pause Active' : 'Pipeline Active'}
          />
          <Button
            size="sm"
            variant={globalPaused ? 'primary' : 'danger'}
            busy={toggleGlobalPause.isPending}
            onClick={() => toggleGlobalPause.mutate(!globalPaused)}
          >
            {globalPaused ? 'Resume Social' : 'Pause All Social'}
          </Button>
        </ButtonRow>
      )}

      {studiosLoaded && !socialEnabled ? (
        <Panel
          tone="notice"
          title="Social Studio profile is currently disabled"
          meta="Zero background social loops running"
          actions={
            <Button
              size="sm"
              variant="primary"
              busy={enableSocialStudio.isPending}
              onClick={() => enableSocialStudio.mutate()}
            >
              Enable Social Studio
            </Button>
          }
        >
          <p className={styles.notice}>
            Enable Social Studio to surface it in navigation while keeping Draft-Only safety and zero unauthorized live
            posting enforced.
          </p>
        </Panel>
      ) : null}

      <div className={styles.tabBar} role="tablist" aria-label="Social Studio sections">
        {(
          [
            ['inbox', 'Review Inbox & Calendar'],
            ['intents', 'Persistent Intent Stack'],
            ['brand', 'Brand & Editorial Profile'],
            ['x-wizard', 'X Wizard, Cost & Adapters'],
            ['youtube', 'YouTube Tier-1 & Quota'],
            ['metrics', 'Metrics, A/B & Loops'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={styles.tabBtn}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'inbox' ? (
        <div className={styles.columns}>
          <Panel title="Compose Draft Campaign" meta="Brand & public-source checked before save">
            <form
              className={styles.list}
              onSubmit={(event) => {
                event.preventDefault();
                createCampaign.mutate();
              }}
            >
              <div className={styles.formGrid}>
                <Field label="Platform">
                  {(control) => (
                    <Select {...control} value={campPlatform} onChange={(event) => setCampPlatform(event.target.value)}>
                      <option value="x">X (Twitter)</option>
                      <option value="buffer">Buffer (GraphQL)</option>
                      <option value="linkedin">LinkedIn (Posts API)</option>
                      <option value="youtube">YouTube (Data API v3)</option>
                      <option value="github-discussions">GitHub Discussions</option>
                      <option value="bluesky">Bluesky</option>
                      <option value="mastodon">Mastodon</option>
                    </Select>
                  )}
                </Field>
                <Field label="Account (optional)">
                  {(control) => (
                    <Select
                      {...control}
                      value={campAccountId}
                      onChange={(event) => setCampAccountId(event.target.value)}
                    >
                      <option value="">Draft-only / select later</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.id} ({acc.identity_label})
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="Title">
                  {(control) => (
                    <TextInput
                      {...control}
                      required
                      value={campTitle}
                      placeholder="HorneroOS release announcement"
                      onChange={(event) => setCampTitle(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Public source ref (optional)">
                  {(control) => (
                    <TextInput
                      {...control}
                      mono
                      value={campSourceRef}
                      placeholder="HorneroOS/hornero"
                      onChange={(event) => setCampSourceRef(event.target.value)}
                    />
                  )}
                </Field>
              </div>
              <Field
                label="Post copy"
                hint="Live linter checks for em dashes (— / --), generic AI hype, and private client leaks."
              >
                {(control) => (
                  <textarea
                    {...control}
                    className={styles.textarea}
                    rows={4}
                    required
                    value={campBody}
                    onChange={(event) => setCampBody(event.target.value)}
                  />
                )}
              </Field>
              {liveWarnings.length > 0 ? (
                <ul className={styles.warnList} aria-label="Live editorial warnings">
                  {liveWarnings.map((w, idx) => (
                    <li key={`${w.rule}-${idx}`}>{w.message}</li>
                  ))}
                </ul>
              ) : null}
              {serverLintResult ? (
                <p className={styles.notice} role="status">
                  Server lint:{' '}
                  {serverLintResult.passed
                    ? 'Passed'
                    : `${(Array.isArray(serverLintResult.violations) ? serverLintResult.violations : []).length} violation(s)`}
                </p>
              ) : null}
              <ButtonRow>
                <Button type="button" size="sm" onClick={() => runServerLint.mutate()} disabled={!campBody.trim()}>
                  Run Server Brand Lint
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  busy={createCampaign.isPending}
                  disabled={!campTitle.trim() || !campBody.trim()}
                >
                  Create Draft
                </Button>
              </ButtonRow>
              {createCampaign.isError ? <ErrorState title="Campaign rejected" error={createCampaign.error} /> : null}
            </form>
          </Panel>

          <Panel title="Review Inbox & Content Calendar" meta={`${campaigns.length} campaigns`}>
            {approvalConflictError ? (
              <p className={styles.warnList} role="alert">
                Stale revision conflict ({approvalConflictError}). Reload and re-approve the updated copy/media hash.
              </p>
            ) : null}
            {campaigns.length === 0 ? (
              <EmptyState title="Review Inbox is empty.">
                Create a draft or hand off an export from Creative Studio.
              </EmptyState>
            ) : (
              <ul className={styles.list}>
                {campaigns.map((camp) => {
                  const lintWarnings = Array.isArray(camp.lint_warnings) ? camp.lint_warnings : [];
                  return (
                    <li key={camp.id} className={styles.card}>
                      <div className={styles.cardHeader}>
                        <span className={styles.brandTitle}>
                          <BrandMark brand={camp.platform} size={15} tinted />
                          <strong>{camp.title}</strong>
                        </span>
                        <StatusBadge tone={campaignTone(camp.status)} label={camp.status} />
                      </div>
                      <p className={styles.notice}>{camp.body}</p>
                      <span className={styles.meta}>
                        <span className={styles.platformBadge}>
                          <BrandMark brand={camp.platform} size={13} tinted />
                          <span>{camp.platform}</span>
                        </span>
                        {' · '}idem:{(camp.idempotency_key ?? '').slice(0, 12)}
                        {camp.scheduled_at ? ` · scheduled ${camp.scheduled_at}` : ''}
                        {camp.external_post_id ? ` · post ${camp.external_post_id}` : ''}
                      </span>
                      {camp.approval_invalidated_reason ? (
                        <p className={styles.warnList} role="status">
                          Approval invalidated ({camp.approval_invalidated_reason}) — re-approval required before
                          publishing.
                        </p>
                      ) : null}
                      {lintWarnings.length > 0 ? (
                        <p className={styles.warnList}>Warnings: {lintWarnings.join('; ')}</p>
                      ) : null}
                      <ButtonRow>
                        {camp.status === 'draft' ? (
                          <Button
                            size="sm"
                            onClick={() => campaignAction.mutate({ id: camp.id, action: 'submit-review' })}
                          >
                            Submit Review
                          </Button>
                        ) : null}
                        {camp.status === 'draft' || camp.status === 'review_pending' ? (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() =>
                              campaignAction.mutate({
                                id: camp.id,
                                action: 'approve',
                                expectedRevisionHash: camp.approval_revision_hash || '',
                              })
                            }
                          >
                            Approve
                          </Button>
                        ) : null}
                        {camp.status === 'approved' || camp.status === 'missed_window' ? (
                          <Button size="sm" variant="secondary" onClick={() => setScheduleTargetId(camp.id)}>
                            Schedule
                          </Button>
                        ) : null}
                        {camp.status === 'approved' || camp.status === 'scheduled' ? (
                          <Button
                            size="sm"
                            onClick={() => campaignAction.mutate({ id: camp.id, action: 'publish-dry' })}
                          >
                            Dry-Run Publish
                          </Button>
                        ) : null}
                        {(camp.status === 'approved' || camp.status === 'scheduled') &&
                        (camp.provider_adapter === 'buffer' || camp.platform === 'buffer') ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => campaignAction.mutate({ id: camp.id, action: 'publish-buffer-draft' })}
                          >
                            Send to Buffer Draft
                          </Button>
                        ) : null}
                        {camp.status === 'uncertain' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => campaignAction.mutate({ id: camp.id, action: 'reconcile' })}
                          >
                            Reconcile Uncertain
                          </Button>
                        ) : null}
                        {camp.status !== 'cancelled' && camp.status !== 'published' ? (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => campaignAction.mutate({ id: camp.id, action: 'cancel' })}
                          >
                            Cancel
                          </Button>
                        ) : null}
                      </ButtonRow>
                      {scheduleTargetId === camp.id ? (
                        <div className={styles.formGrid}>
                          <Field label="Scheduled RFC3339 timestamp">
                            {(control) => (
                              <TextInput
                                {...control}
                                mono
                                value={scheduleAt}
                                onChange={(event) => setScheduleAt(event.target.value)}
                              />
                            )}
                          </Field>
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => campaignAction.mutate({ id: camp.id, action: 'schedule' })}
                          >
                            Confirm Schedule
                          </Button>
                        </div>
                      ) : null}
                      {camp.status === 'uncertain' ? (
                        <Field label="External post ID (optional for reconcile)">
                          {(control) => (
                            <TextInput
                              {...control}
                              mono
                              value={reconcilePostId}
                              onChange={(event) => setReconcilePostId(event.target.value)}
                            />
                          )}
                        </Field>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>
      ) : null}

      {tab === 'intents' ? (
        <div className={styles.columns}>
          <Stack>
            <Panel title="Natural-Language Intent Diff (Fail-Closed)" meta="POST /v1/intents/parse-diff + /apply-diff">
              <div className={styles.list}>
                <Field label="Target intent (optional — leave empty to preview draft)">
                  {(control) => (
                    <Select
                      {...control}
                      value={nlTargetIntentId}
                      onChange={(event) => setNlTargetIntentId(event.target.value)}
                    >
                      <option value="">Preview against draft intent</option>
                      {intents.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.title} (prio {i.priority}, {i.status})
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field
                  label="Natural-language instruction"
                  hint="Examples: 'pause', 'priority 80', 'budget $10', 'exclude linkedin'. Weakening allowlists or enabling auto_reply is blocked fail-closed."
                >
                  {(control) => (
                    <TextInput
                      {...control}
                      value={nlInstruction}
                      placeholder="Set priority 85 and exclude linkedin"
                      onChange={(event) => setNlInstruction(event.target.value)}
                    />
                  )}
                </Field>
                <ButtonRow>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!nlInstruction.trim()}
                    onClick={() => previewNlDiff.mutate()}
                  >
                    Preview NL Diff
                  </Button>
                  {nlPreview && nlPreview.safe_to_apply && nlTargetIntentId ? (
                    <Button
                      size="sm"
                      variant="primary"
                      busy={applyNlDiff.isPending}
                      onClick={() => applyNlDiff.mutate()}
                    >
                      Apply Verified Diff
                    </Button>
                  ) : null}
                </ButtonRow>
                {nlPreview
                  ? (() => {
                      const blockedReasons = Array.isArray(nlPreview.blocked_reasons) ? nlPreview.blocked_reasons : [];
                      const nlChanges = Array.isArray(nlPreview.changes) ? nlPreview.changes : [];
                      return (
                        <div className={styles.card} role="status">
                          <div className={styles.cardHeader}>
                            <strong>Diff Preview</strong>
                            <StatusBadge
                              tone={nlPreview.safe_to_apply ? 'ok' : 'err'}
                              label={nlPreview.safe_to_apply ? 'Safe to apply' : 'Blocked fail-closed'}
                            />
                          </div>
                          {blockedReasons.length > 0 ? (
                            <p className={styles.warnList}>Blocked: {blockedReasons.join('; ')}</p>
                          ) : null}
                          {nlChanges.map((c, idx) => (
                            <span key={idx} className={styles.meta}>
                              {c.field}: {c.from || '(empty)'} → {c.to}
                            </span>
                          ))}
                        </div>
                      );
                    })()
                  : null}
              </div>
            </Panel>

            <Panel title="Create Intent" meta="Structured Persistent Intent">
              <form
                className={styles.list}
                onSubmit={(event) => {
                  event.preventDefault();
                  createIntent.mutate();
                }}
              >
                <Field label="Title">
                  {(control) => (
                    <TextInput
                      {...control}
                      required
                      value={intentTitle}
                      placeholder="HorneroOS launch listening & drafts"
                      onChange={(event) => setIntentTitle(event.target.value)}
                    />
                  )}
                </Field>
                <div className={styles.formGrid}>
                  <Field label="Kind">
                    {(control) => (
                      <Select {...control} value={intentKind} onChange={(event) => setIntentKind(event.target.value)}>
                        <option value="strategic">strategic</option>
                        <option value="campaign">campaign</option>
                        <option value="maintenance">maintenance</option>
                        <option value="listening">listening</option>
                        <option value="creative">creative</option>
                      </Select>
                    )}
                  </Field>
                  <Field label="Scope">
                    {(control) => (
                      <TextInput
                        {...control}
                        mono
                        value={intentScope}
                        onChange={(event) => setIntentScope(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Priority (0-100)">
                    {(control) => (
                      <TextInput
                        {...control}
                        type="number"
                        min={0}
                        max={100}
                        value={intentPriority}
                        onChange={(event) => setIntentPriority(event.target.value)}
                      />
                    )}
                  </Field>
                </div>
                <Field label="Public source allowlist (comma-separated)">
                  {(control) => (
                    <TextInput
                      {...control}
                      mono
                      value={intentAllowlist}
                      onChange={(event) => setIntentAllowlist(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Natural-language spec">
                  {(control) => (
                    <TextInput
                      {...control}
                      value={intentSpec}
                      onChange={(event) => setIntentSpec(event.target.value)}
                    />
                  )}
                </Field>
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  busy={createIntent.isPending}
                  disabled={!intentTitle.trim()}
                >
                  Add Intent
                </Button>
              </form>
            </Panel>
          </Stack>

          <Panel title="Persistent Intent Stack" meta={`${intents.length} intents`}>
            {intents.length === 0 ? (
              <EmptyState title="No intents configured yet." />
            ) : (
              <ul className={styles.list}>
                {intents.map((intent) => (
                  <li key={intent.id} className={styles.card}>
                    <div className={styles.cardHeader}>
                      <strong>{intent.title}</strong>
                      <StatusBadge
                        tone={intent.status === 'active' ? 'ok' : 'idle'}
                        label={`${intent.status} · p${intent.priority}`}
                      />
                    </div>
                    <span className={styles.meta}>
                      {intent.kind} · {intent.scope} · auto_reply:
                      {String(Boolean(intent.constraints?.auto_reply_enabled))} · review:
                      {String(Boolean(intent.constraints?.review_required))}
                    </span>
                    <ButtonRow>
                      <Button
                        size="sm"
                        onClick={() =>
                          mutateIntent.mutate({
                            id: intent.id,
                            action: intent.status === 'paused' ? 'resume' : 'pause',
                          })
                        }
                      >
                        {intent.status === 'paused' ? 'Resume' : 'Pause'}
                      </Button>
                      <Button
                        size="sm"
                        onClick={() =>
                          mutateIntent.mutate({
                            id: intent.id,
                            action: 'reprioritize',
                            priority: Math.min(100, intent.priority + 10),
                          })
                        }
                      >
                        Boost +10
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => mutateIntent.mutate({ id: intent.id, action: 'delete' })}
                      >
                        Delete
                      </Button>
                    </ButtonRow>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      ) : null}

      {tab === 'brand' ? (
        <Panel
          title={`Personal Brand & Editorial Profile (brands/${brandId}.yaml)`}
          meta="Deterministic em-dash & hype linter"
        >
          <form
            className={styles.list}
            onSubmit={(event) => {
              event.preventDefault();
              saveBrand.mutate();
            }}
          >
            <div className={styles.formGrid}>
              <Field label="Brand ID">
                {(control) => (
                  <TextInput {...control} mono value={brandId} onChange={(event) => setBrandId(event.target.value)} />
                )}
              </Field>
              <Field label="Owner">
                {(control) => (
                  <TextInput {...control} value={brandOwner} onChange={(event) => setBrandOwner(event.target.value)} />
                )}
              </Field>
              <Field label="Voice traits">
                {(control) => (
                  <TextInput
                    {...control}
                    value={brandTraits}
                    onChange={(event) => setBrandTraits(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Languages">
                {(control) => (
                  <TextInput
                    {...control}
                    mono
                    value={brandLanguages}
                    onChange={(event) => setBrandLanguages(event.target.value)}
                  />
                )}
              </Field>
            </div>
            <Field label="Banned AI-hype phrases (comma-separated)">
              {(control) => (
                <TextInput {...control} value={brandBanned} onChange={(event) => setBrandBanned(event.target.value)} />
              )}
            </Field>
            <Field label="Public source allowlist (private/client repos hard-denied)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={brandAllowlist}
                  onChange={(event) => setBrandAllowlist(event.target.value)}
                />
              )}
            </Field>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={brandBanEmDash}
                onChange={(event) => setBrandBanEmDash(event.target.checked)}
              />
              <span>Ban em dashes (—) and double-hyphen (--) in personal social copy</span>
            </label>
            <label className={styles.checkboxLabel}>
              <input
                type="checkbox"
                checked={brandRequireLinks}
                onChange={(event) => setBrandRequireLinks(event.target.checked)}
              />
              <span>Require verified repo/commit/PR links for technical/benchmark claims</span>
            </label>
            <Button type="submit" size="sm" variant="primary" busy={saveBrand.isPending} disabled={!workspace}>
              Save Brand Profile
            </Button>
          </form>
        </Panel>
      ) : null}

      {tab === 'x-wizard' ? (
        <div className={styles.columns}>
          <Stack>
            <Panel title="Guided X Connection Wizard & Draft-Only Mode" meta="Honest identity & API tier guidance">
              <p className={styles.notice}>
                <strong>X Subscription Truth:</strong> Consumer X subscriptions (X Basic, Premium, Premium+) do{' '}
                <strong>not</strong> include X Developer API v2 access. Live API posting requires Pay-Per-Use prepaid
                credits in the X Developer Console plus <code>xurl</code> OAuth 2.0 PKCE login. Without credits, Social
                Studio runs cleanly in <strong>Draft-Only / Offline Mode</strong> ($0 spend), and automated unsolicited
                AI replies remain hard-disabled (<code>auto_reply_enabled: false</code>).
              </p>
              <form
                className={styles.list}
                onSubmit={(event) => {
                  event.preventDefault();
                  upsertAccount.mutate();
                }}
              >
                <div className={styles.formGrid}>
                  <Field label="Account ID">
                    {(control) => (
                      <TextInput
                        {...control}
                        mono
                        value={accountIdInput}
                        onChange={(event) => setAccountIdInput(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Platform">
                    {(control) => (
                      <Select
                        {...control}
                        value={accountPlatform}
                        onChange={(event) => setAccountPlatform(event.target.value)}
                      >
                        <option value="x">x</option>
                        <option value="buffer">buffer</option>
                        <option value="linkedin">linkedin</option>
                        <option value="github-discussions">github-discussions</option>
                        <option value="bluesky">bluesky</option>
                        <option value="mastodon">mastodon</option>
                      </Select>
                    )}
                  </Field>
                  <Field label="Handle (optional, unverified until live verification check)">
                    {(control) => (
                      <TextInput
                        {...control}
                        value={accountHandle}
                        placeholder="@handle"
                        onChange={(event) => setAccountHandle(event.target.value)}
                      />
                    )}
                  </Field>
                </div>
                <Button type="submit" size="sm" variant="primary" busy={upsertAccount.isPending}>
                  Add / Save Account (Draft-Only)
                </Button>
              </form>

              {accounts.length > 0 ? (
                <ul className={styles.list}>
                  {accounts.map((acc) => (
                    <li key={acc.id} className={styles.card}>
                      <div className={styles.cardHeader}>
                        <span className={styles.brandTitle}>
                          <BrandMark brand={acc.platform} size={15} tinted />
                          <strong>
                            {acc.id} ({acc.platform})
                          </strong>
                        </span>
                        <StatusBadge tone={acc.verified ? 'ok' : 'warn'} label={acc.identity_label} />
                      </div>
                      <span className={styles.meta}>
                        mode: {acc.auth_mode} · auto_reply_enabled: {String(acc.auto_reply_enabled)} · paused:{' '}
                        {String(acc.paused)}
                      </span>
                      <ButtonRow>
                        <Button size="sm" onClick={() => verifyAccount.mutate(acc.id)}>
                          Verify Live Identity
                        </Button>
                        <Button
                          size="sm"
                          variant={acc.paused ? 'primary' : 'secondary'}
                          onClick={() => pauseAccount.mutate({ id: acc.id, paused: !acc.paused })}
                        >
                          {acc.paused ? 'Resume Account' : 'Pause Account'}
                        </Button>
                      </ButtonRow>
                    </li>
                  ))}
                </ul>
              ) : null}
            </Panel>

            <Panel title="X Pay-Per-Use Pre-Flight Cost Estimator" meta="POST /v1/social/cost-estimate">
              <div className={styles.list}>
                <div className={styles.formGrid}>
                  <Field label="Action">
                    {(control) => (
                      <Select {...control} value={costAction} onChange={(event) => setCostAction(event.target.value)}>
                        <option value="publish_post">publish_post</option>
                        <option value="publish_thread">publish_thread</option>
                        <option value="listening_sweep">listening_sweep</option>
                        <option value="summoned_reply">summoned_reply</option>
                      </Select>
                    )}
                  </Field>
                  <Field label="Post reads">
                    {(control) => (
                      <TextInput
                        {...control}
                        type="number"
                        min={0}
                        value={costReads}
                        onChange={(event) => setCostReads(event.target.value)}
                      />
                    )}
                  </Field>
                </div>
                <Field label="Sample text (checks external URL ~$0.200 surcharge)">
                  {(control) => (
                    <TextInput
                      {...control}
                      value={costText}
                      placeholder="Check out https://hornero.org"
                      onChange={(event) => setCostText(event.target.value)}
                    />
                  )}
                </Field>
                <label className={styles.checkboxLabel}>
                  <input
                    type="checkbox"
                    checked={costDraftOnly}
                    onChange={(event) => setCostDraftOnly(event.target.checked)}
                  />
                  <span>Draft-Only mode ($0 API spend)</span>
                </label>
                <Button size="sm" variant="primary" onClick={() => estimateCost.mutate()}>
                  Estimate Pre-Flight Cost
                </Button>
                {costResult
                  ? (() => {
                      const costWarnings = Array.isArray(costResult.warnings) ? costResult.warnings : [];
                      return (
                        <div className={styles.card} role="status">
                          <KeyValue
                            items={[
                              {
                                label: 'Estimated cost',
                                value: `$${Number(costResult.estimated_cost_usd ?? 0).toFixed(3)} USD`,
                              },
                              { label: 'Contains URL', value: String(Boolean(costResult.has_url)) },
                              { label: 'Subscription truth', value: costResult.subscription_truth },
                            ]}
                          />
                          {costWarnings.length > 0 ? (
                            <ul className={styles.warnList}>
                              {costWarnings.map((w, i) => (
                                <li key={i}>{w}</li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      );
                    })()
                  : null}
              </div>
            </Panel>
          </Stack>

          <Panel title="Multi-Platform Adapter Registry" meta={`${adapters.length} adapters`}>
            <ul className={styles.list}>
              {adapters.map((adapter) => (
                <li key={adapter.id} className={styles.card}>
                  <div className={styles.cardHeader}>
                    <span className={styles.brandTitle}>
                      <BrandMark brand={adapter.id} size={15} tinted />
                      <strong>
                        {adapter.name} (Tier {adapter.tier})
                      </strong>
                    </span>
                    <StatusBadge
                      tone={adapter.available ? 'ok' : 'idle'}
                      label={adapter.available ? 'CLI/API Ready' : 'Draft-Only Fallback'}
                    />
                  </div>
                  <p className={styles.notice}>{adapter.notes}</p>
                  <div className={styles.chipRow}>
                    <span className={styles.chip}>auth:{adapter.capabilities?.auth_mode || 'unknown'}</span>
                    <span className={styles.chip}>cost:{adapter.capabilities?.cost_model || 'unknown'}</span>
                    {adapter.capabilities?.draft_only_fallback ? (
                      <span className={styles.chip}>draft_only_fallback</span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      ) : null}

      {tab === 'youtube' ? (
        <div className={styles.columns}>
          <Stack>
            <Panel title="YouTube OAuth & Unverified-App Diagnostics" meta="Tier-1 Data API v3 · Draft-Only Fallback">
              <div className={styles.list}>
                <Field label="YouTube account ID">
                  {(control) => (
                    <TextInput
                      {...control}
                      mono
                      value={ytAccountId}
                      onChange={(event) => setYtAccountId(event.target.value)}
                    />
                  )}
                </Field>
                <Button size="sm" variant="primary" onClick={() => inspectYtDiagnostics.mutate()}>
                  Check YouTube Diagnostics
                </Button>
                {ytDiagnostics ? (
                  <div className={styles.card} role="status">
                    <KeyValue
                      items={[
                        { label: 'OAuth configured', value: String(ytDiagnostics.oauth_configured) },
                        { label: 'Auth mode', value: ytDiagnostics.auth_mode },
                        { label: 'Effective visibility', value: ytDiagnostics.effective_visibility },
                        { label: 'Daily quota limit', value: `${ytDiagnostics.daily_quota_limit} units` },
                      ]}
                    />
                    <p className={styles.notice}>{ytDiagnostics.unverified_app_notice}</p>
                  </div>
                ) : null}
              </div>
            </Panel>

            <Panel title="YouTube Data API v3 Quota Estimator" meta="10,000 daily default · 1,600 upload units">
              <div className={styles.list}>
                <div className={styles.formGrid}>
                  <Field label="Captions tracks">
                    {(control) => (
                      <TextInput
                        {...control}
                        type="number"
                        value={ytCaptionsCount}
                        onChange={(event) => setYtCaptionsCount(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Verification reads">
                    {(control) => (
                      <TextInput
                        {...control}
                        type="number"
                        value={ytVerifyReads}
                        onChange={(event) => setYtVerifyReads(event.target.value)}
                      />
                    )}
                  </Field>
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={ytIncludeThumb}
                    onChange={(event) => setYtIncludeThumb(event.target.checked)}
                  />{' '}
                  Include custom thumbnail (`thumbnails.set` = 50 units)
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={ytAddPlaylist}
                    onChange={(event) => setYtAddPlaylist(event.target.checked)}
                  />{' '}
                  Insert into playlist (`playlistItems.insert` = 50 units)
                </label>
                <Button size="sm" variant="primary" onClick={() => estimateYtQuota.mutate()}>
                  Estimate YouTube Quota
                </Button>
                {ytQuota ? (
                  <div className={styles.card} role="status">
                    <KeyValue
                      items={[
                        {
                          label: 'Total estimated units',
                          value: `${ytQuota.total_units} / ${ytQuota.daily_limit_units}`,
                        },
                        { label: 'Remaining after run', value: `${ytQuota.remaining_after_run} units` },
                        { label: 'Max full uploads / day', value: String(ytQuota.max_full_uploads_day) },
                        {
                          label: 'Breakdown',
                          value: (Array.isArray(ytQuota.breakdown) ? ytQuota.breakdown : []).join(' · ') || 'none',
                        },
                      ]}
                    />
                    {Array.isArray(ytQuota.warnings) && ytQuota.warnings.length > 0 ? (
                      <ul className={styles.warnList}>
                        {ytQuota.warnings.map((w, idx) => (
                          <li key={`yt-warn-${idx}`}>{w}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </Panel>
          </Stack>

          <Panel title="Resumable Upload Checkpoints & Comment Triage" meta="YouTube campaigns">
            {campaigns.filter((c) => c.platform === 'youtube').length === 0 ? (
              <EmptyState title="No YouTube campaigns yet.">
                Create a campaign with Platform = YouTube in Review Inbox to track resumable checkpoints and ingest
                comments into Feedback Triage.
              </EmptyState>
            ) : (
              <ul className={styles.list}>
                {campaigns
                  .filter((c) => c.platform === 'youtube')
                  .map((camp: SocialCampaignItem) => {
                    let cp: Partial<YouTubeUploadCheckpoints> = {};
                    if (camp.checkpoints_json) {
                      try {
                        const parsed = JSON.parse(camp.checkpoints_json) as unknown;
                        cp =
                          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                            ? (parsed as Partial<YouTubeUploadCheckpoints>)
                            : {};
                      } catch {
                        cp = {};
                      }
                    }
                    return (
                      <li key={camp.id} className={styles.card}>
                        <div className={styles.cardHeader}>
                          <span className={styles.brandTitle}>
                            <BrandMark brand={camp.platform || 'youtube'} size={15} tinted />
                            <strong>{camp.title}</strong>
                          </span>
                          <StatusBadge tone={campaignTone(camp.status)} label={camp.status} />
                        </div>
                        <KeyValue
                          items={[
                            { label: 'Visibility', value: camp.visibility || 'private' },
                            {
                              label: 'Resumable session',
                              value: camp.upload_session_uri || cp.upload_session_uri ? 'created' : 'pending',
                            },
                            {
                              label: 'Video ID',
                              value: camp.youtube_video_id || cp.youtube_video_id || 'not uploaded',
                            },
                            {
                              label: 'Thumbnail / Captions / Playlist',
                              value: `${cp.thumbnail_done ? 'yes' : 'no'} / ${Array.isArray(cp.captions_done) ? cp.captions_done.length : 0} / ${cp.playlist_done ? 'yes' : 'no'}`,
                            },
                            { label: 'Processing', value: cp.processing_status || 'pending' },
                            { label: 'Bytes uploaded', value: String(camp.bytes_uploaded ?? cp.bytes_uploaded ?? 0) },
                          ]}
                        />
                        <ButtonRow>
                          <Button
                            size="sm"
                            variant="primary"
                            busy={uploadYtCampaign.isPending}
                            onClick={() => uploadYtCampaign.mutate(camp.id)}
                          >
                            Run Resumable Upload (Dry-Run)
                          </Button>
                        </ButtonRow>
                        <div className={styles.formGrid}>
                          <Field label="Comment author">
                            {(control) => (
                              <TextInput
                                {...control}
                                value={ytCommentAuthor}
                                onChange={(event) => setYtCommentAuthor(event.target.value)}
                              />
                            )}
                          </Field>
                          <Field label="Comment text">
                            {(control) => (
                              <TextInput
                                {...control}
                                value={ytCommentText}
                                placeholder="Found an audio sync bug at 02:14"
                                onChange={(event) => setYtCommentText(event.target.value)}
                              />
                            )}
                          </Field>
                        </div>
                        <Button
                          size="sm"
                          disabled={!ytCommentText.trim()}
                          onClick={() => ingestYtComments.mutate(camp.id)}
                        >
                          Ingest Comment to Feedback Triage
                        </Button>
                      </li>
                    );
                  })}
              </ul>
            )}
            {ytIngestResult ? (
              <p className={styles.notice} role="status">
                {ytIngestResult}
              </p>
            ) : null}
          </Panel>
        </div>
      ) : null}

      {tab === 'metrics' ? (
        <div className={styles.columns}>
          <Panel
            title="Growth Metrics (direct_api vs estimate)"
            meta="Reported metrics strictly separated from estimates"
          >
            <div className={styles.list}>
              <div className={styles.formGrid}>
                <Field label="Platform">
                  {(control) => (
                    <TextInput
                      {...control}
                      value={metricPlatform}
                      onChange={(event) => setMetricPlatform(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Metric">
                  {(control) => (
                    <TextInput
                      {...control}
                      value={metricName}
                      onChange={(event) => setMetricName(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Value">
                  {(control) => (
                    <TextInput
                      {...control}
                      type="number"
                      value={metricValue}
                      onChange={(event) => setMetricValue(event.target.value)}
                    />
                  )}
                </Field>
                <Field label="Source">
                  {(control) => (
                    <Select
                      {...control}
                      value={metricSource}
                      onChange={(event) => setMetricSource(event.target.value as 'direct_api' | 'estimate')}
                    >
                      <option value="direct_api">direct_api (Reported)</option>
                      <option value="estimate">estimate (Unreported)</option>
                    </Select>
                  )}
                </Field>
              </div>
              <Button size="sm" variant="primary" onClick={() => recordMetric.mutate()}>
                Record Metric
              </Button>
              {metrics.map((m) => (
                <div key={m.id} className={styles.card}>
                  <div className={styles.cardHeader}>
                    <strong>
                      {m.platform} · {m.metric_name}: {m.metric_value}
                    </strong>
                    <StatusBadge
                      tone={m.reported ? 'ok' : 'warn'}
                      label={m.reported ? 'direct_api · Reported' : 'estimate'}
                    />
                  </div>
                </div>
              ))}
            </div>
          </Panel>

          <Stack>
            <Panel title="A/B Experiments" meta={`${experiments.length} tracked`}>
              <div className={styles.list}>
                <Field label="Hypothesis">
                  {(control) => (
                    <TextInput
                      {...control}
                      value={expHypothesis}
                      placeholder="Technical clip outperforms link-only post"
                      onChange={(event) => setExpHypothesis(event.target.value)}
                    />
                  )}
                </Field>
                <div className={styles.formGrid}>
                  <Field label="Variant A">
                    {(control) => (
                      <TextInput
                        {...control}
                        value={expVariantA}
                        onChange={(event) => setExpVariantA(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Variant B">
                    {(control) => (
                      <TextInput
                        {...control}
                        value={expVariantB}
                        onChange={(event) => setExpVariantB(event.target.value)}
                      />
                    )}
                  </Field>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!expHypothesis.trim()}
                  onClick={() => createExperiment.mutate()}
                >
                  Create Experiment
                </Button>
                {experiments.map((exp) => (
                  <div key={exp.id} className={styles.card}>
                    <strong>{exp.hypothesis}</strong>
                    <span className={styles.meta}>
                      A: {exp.variant_a} · B: {exp.variant_b} · {exp.outcome || 'active'} ({exp.sample_size} samples)
                    </span>
                  </div>
                ))}
              </div>
            </Panel>

            <Panel title="Bounded Continuous Loops" meta="Host-local SQLite + workspace lease.json fencing">
              {loops.length === 0 ? (
                <EmptyState title="No continuous loops registered." />
              ) : (
                <ul className={styles.list}>
                  {loops.map((loop) => (
                    <li key={loop.id} className={styles.card}>
                      <div className={styles.cardHeader}>
                        <strong>{loop.name}</strong>
                        <StatusBadge
                          tone={loop.status === 'paused' ? 'warn' : loop.status === 'missed_window' ? 'err' : 'ok'}
                          label={`${loop.status} · token ${loop.fencing_token}`}
                        />
                      </div>
                      <span className={styles.meta}>
                        cadence: {loop.cadence} · missed: {loop.missed_windows}
                      </span>
                      <ButtonRow>
                        <Button size="sm" onClick={() => toggleLoop.mutate({ id: loop.id, action: 'tick' })}>
                          Tick
                        </Button>
                        <Button
                          size="sm"
                          onClick={() =>
                            toggleLoop.mutate({
                              id: loop.id,
                              action: loop.status === 'paused' ? 'resume' : 'pause',
                            })
                          }
                        >
                          {loop.status === 'paused' ? 'Resume' : 'Pause'}
                        </Button>
                      </ButtonRow>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </Stack>
        </div>
      ) : null}
    </div>
  );
}
