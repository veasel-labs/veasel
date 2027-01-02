import { QueryClientContext } from '@tanstack/react-query';
import { lazy, Suspense, useContext, useEffect, useRef, useState } from 'react';
import { HashRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import {
  CLOSE_ASSISTANT_DRAWER_EVENT,
  OPEN_ASSISTANT_DRAWER_EVENT,
  OPEN_GUIDED_SETUP_EVENT,
  TOGGLE_ASSISTANT_DRAWER_EVENT,
  openAssistantDrawer,
  useAssistantState,
} from '../data/assistant';
import { useBackend, useHealth } from '../data/backend';
import { useOrganizations, useRunnerNodes } from '../data/enterprise';
import { FocusProvider, useFocusOperations } from '../data/focus';
import { LiveProvider } from '../data/live';
import { useLiveActivity } from '../data/liveActivity';
import { useProjects } from '../data/projects';
import { isProjectScopedLocation, resolveScopedProject } from '../data/projectScope';
import { useEnabledStudioSurfaces } from '../data/studios';
import { TerminalProvider } from '../data/terminal';
import { useVeaselFocusStore } from '../data/veasel-focus';
import {
  applyServerVisualRegisterDefault,
  clearCustomThemeOverrides,
  getChatWidth,
  getCustomCss,
  getDensity,
  importCustomThemeJson,
  isDarkTheme,
  nextChatWidth,
  nextDensity,
  setChatWidth,
  setCustomCss,
  setDensity,
  setThemePreference,
  setVisualRegister,
  THEME_OPTIONS,
  useAppearance,
  VISUAL_REGISTER_OPTIONS,
} from '../design/theme';
import { CompanionMascot } from '../features/assistant/CompanionMascot';
import { GlobalAssistantDrawer } from '../features/assistant/GlobalAssistantDrawer';
import { GuidedSetupModal, useGuidedSetupDismissed } from '../features/assistant/GuidedSetupModal';
import { readLastFocusThreadId, saveLastFocusThreadId } from '../features/focus/attentionState';
import { useOptionalFleetAttention } from '../features/focus/useOptionalFleetAttention';
import { LiveActivityObservatory } from '../features/live/LiveActivityObservatory';
import {
  Button,
  DestinationBoundary,
  Dialog,
  Kbd,
  LoadingState,
  ReceiptsProvider,
  TextArea,
  VeaselMark,
  VectorIcon,
  type VectorIconName,
} from '../ui';
import { CommandPalette, openCommandPalette } from './CommandPalette';
import { CHORD_DESTINATIONS } from './commands';
import { DESTINATIONS, isDestinationVisibleInNav } from './destinations';
import {
  OPEN_CODE_FILE_EVENT,
  OPEN_LIVE_ACTIVITY_EVENT,
  OPEN_THEME_STUDIO_EVENT,
  TOGGLE_LIVE_ACTIVITY_EVENT,
  TRAY_NAVIGATE_EVENT,
  selectFocusThreadIndex,
  toggleFocusRail,
  type OpenCodeFileDetail,
  type TrayNavigateDetail,
} from './events';
import { HOME_PATH } from './home';
import { HubSwitcher } from './HubSwitcher';
import { LimitsChip } from './LimitsChip';
import { LiveRefreshControl } from './LiveRefreshControl';
import { SelfHostedAuthGate } from './SelfHostedAuthGate';
import styles from './shell.module.css';
import { TerminalDock } from './TerminalDock';
import { ThreadNotifications } from './ThreadNotifications';
import { useSessionContext } from './useSessionContext';

const G_CHORD_TIMEOUT_MS = 1200;

type HealthTone = 'ok' | 'warn' | 'err' | 'idle';

function destinationVectorIcon(path: string): VectorIconName {
  if (path === '/projects') return 'projects';
  if (path === '/assistant') return 'assistant';
  if (path === '/code') return 'code';
  if (path === '/mission-control') return 'mission';
  if (path === '/world') return 'world';
  if (path === '/studios') return 'studios';
  if (path === '/people') return 'people';
  if (path === '/creative') return 'creative';
  if (path === '/social') return 'social';
  if (path === '/providers') return 'providers';
  if (path === '/library') return 'library';
  if (path === '/terminal') return 'terminal';
  return 'focus';
}

const ProjectWorkbench = lazy(() => import('../features/projects/ProjectWorkbench'));

function workspaceBasename(path: string | undefined | null): string {
  if (!path) return 'Veasel';
  const trimmed = path.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed || 'Veasel';
}

function useBackendHealthIndicator(): { tone: HealthTone; label: string; version: string | null } {
  const { backend } = useBackend();
  const health = useHealth();
  const version = health.data?.version ?? backend?.version ?? null;

  if (backend && (backend.status === 'crashed' || backend.status === 'failed' || backend.status === 'stopped')) {
    return { tone: 'err', label: backend.status === 'stopped' ? 'Stopped' : 'Down', version };
  }
  if (backend?.status === 'starting') {
    return { tone: 'warn', label: 'Starting', version };
  }
  if (health.isError) {
    return { tone: 'err', label: 'Offline', version };
  }
  if (health.data || backend?.status === 'ready') {
    return { tone: 'ok', label: 'Connected', version };
  }
  return { tone: 'idle', label: 'Connecting', version };
}

function NavBadge({ path }: { path: string }) {
  const { counts } = useOptionalFleetAttention();
  if ((path !== '/focus' && path !== '/mission-control') || counts.needs_you <= 0) return null;
  return (
    <span
      className={styles.railBadge}
      title={`${counts.needs_you} session${counts.needs_you === 1 ? '' : 's'} need you`}
      aria-label={`${counts.needs_you} need you`}
    >
      {counts.needs_you > 9 ? '9+' : counts.needs_you}
    </span>
  );
}

function TopBarProjectSwitcher({
  workspace,
  selectedProject,
  onSelect,
}: {
  workspace: string;
  selectedProject: string;
  onSelect: (projectId: string) => void;
}) {
  const { client } = useBackend();
  const hasProjectsClient = Boolean(client && typeof client.projects === 'function');
  const projectsQuery = useProjects(workspace, { enabled: hasProjectsClient && workspace.trim().length > 0 });
  const projects = projectsQuery.data?.projects ?? [];
  if (projects.length === 0) return null;
  const matchedOption = resolveScopedProject(projects, selectedProject);
  const normalizedValue = matchedOption ? matchedOption.id || matchedOption.name : '';
  return (
    <select
      aria-label="Switch active project"
      className={styles.contextSelect}
      data-scoped={normalizedValue ? 'true' : undefined}
      value={normalizedValue}
      onChange={(event) => onSelect(event.target.value)}
      title={
        matchedOption
          ? `Scoped to project ${matchedOption.name}. Switch to All projects to widen this view.`
          : 'Scope this view to a specific project'
      }
    >
      <option value="">All projects</option>
      {projects.map((proj) => {
        const id = proj.id || proj.name;
        return (
          <option key={id} value={id}>
            {proj.name}
          </option>
        );
      })}
    </select>
  );
}

function TopBarEnterpriseChip({ onOpenSharing }: { onOpenSharing: () => void }) {
  const orgsQuery = useOrganizations();
  const nodesQuery = useRunnerNodes();
  const orgs = orgsQuery.data?.orgs ?? [];
  const nodes = nodesQuery.data?.nodes ?? [];
  if (orgs.length === 0 && nodes.length === 0) return null;
  const orgLabel = orgs[0]?.name || orgs[0]?.slug || '';
  const onlineNodes = nodes.filter((n) => n.status === 'online' || n.status === 'busy').length;
  const nodeLabel = nodes.length > 0 ? `${onlineNodes}/${nodes.length} nodes` : '';
  return (
    <button
      type="button"
      className={styles.enterpriseChip}
      onClick={onOpenSharing}
      title="Open Organization, Shared Fleets & Runner Nodes"
    >
      {orgLabel ? <span className={styles.enterpriseChipOrg}>{orgLabel}</span> : null}
      {orgLabel && nodeLabel ? <span className={styles.contextPillSep}>·</span> : null}
      {nodeLabel ? <span className={styles.enterpriseChipNodes}>{nodeLabel}</span> : null}
    </button>
  );
}

function ThemeStudioDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { theme, visualRegister } = useAppearance();
  const [cssDraft, setCssDraft] = useState(() => getCustomCss());
  const [jsonDraft, setJsonDraft] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  if (!open) return null;

  const handleApplyCss = () => {
    const res = setCustomCss(cssDraft);
    if (!res.valid) {
      setFeedback({ tone: 'err', text: res.errors.join(' ') || 'Invalid custom CSS.' });
      return;
    }
    setFeedback({
      tone: 'ok',
      text: `Applied ${Object.keys(res.tokens).length} custom CSS token override${Object.keys(res.tokens).length === 1 ? '' : 's'}.`,
    });
  };

  const handleImportJson = () => {
    const res = importCustomThemeJson(jsonDraft);
    if (!res.valid) {
      setFeedback({ tone: 'err', text: res.error ?? 'Unable to import theme JSON.' });
      return;
    }
    setFeedback({
      tone: 'ok',
      text: `Imported ${res.name ?? 'custom theme'} (${res.appliedCount} token${res.appliedCount === 1 ? '' : 's'}).`,
    });
  };

  const handleReset = () => {
    clearCustomThemeOverrides();
    setCssDraft('');
    setJsonDraft('');
    setFeedback({ tone: 'ok', text: 'Cleared custom theme tokens and CSS overrides.' });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Theme & Token Studio"
      description="Switch between all 5 curated palettes or customize --surface-* and --accent-* CSS tokens safely."
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={handleReset}>
            Reset custom tokens
          </Button>
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className={styles.themeStudioBody}>
        <div className={styles.themeField}>
          <span>Visual register</span>
          <div className={styles.themeGrid} role="radiogroup" aria-label="Visual register">
            {VISUAL_REGISTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={visualRegister === opt.id}
                className={styles.themeCard}
                data-active={visualRegister === opt.id || undefined}
                onClick={() => setVisualRegister(opt.id)}
              >
                <strong>{opt.label}</strong>
                <span>{opt.description}</span>
              </button>
            ))}
          </div>
        </div>

        <div className={styles.themeGrid} role="radiogroup" aria-label="Theme palettes">
          <button
            type="button"
            role="radio"
            aria-checked={theme === 'system'}
            className={styles.themeCard}
            data-active={theme === 'system' || undefined}
            onClick={() => setThemePreference('system')}
          >
            <strong>System</strong>
            <span>Follow OS preference</span>
          </button>
          {THEME_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={theme === opt.id}
              className={styles.themeCard}
              data-active={theme === opt.id || undefined}
              onClick={() => setThemePreference(opt.id)}
            >
              <strong>{opt.label}</strong>
              <span>{opt.description}</span>
            </button>
          ))}
        </div>

        <div className={styles.themeField}>
          <label htmlFor="theme-studio-css">Custom CSS token overrides (--surface-* and --accent-* only)</label>
          <TextArea
            id="theme-studio-css"
            rows={4}
            value={cssDraft}
            onChange={(event) => setCssDraft(event.target.value)}
            placeholder="--surface-canvas: #0f172a;&#10;--accent-amber: #38bdf8;"
          />
          <div className={styles.themeActions}>
            <Button variant="secondary" size="sm" onClick={handleApplyCss}>
              Apply CSS tokens
            </Button>
          </div>
        </div>

        <div className={styles.themeField}>
          <label htmlFor="theme-studio-json">Import theme JSON</label>
          <TextArea
            id="theme-studio-json"
            rows={3}
            value={jsonDraft}
            onChange={(event) => setJsonDraft(event.target.value)}
            placeholder='{"name":"Slate","base":"dusk","tokens":{"--accent-amber":"#38bdf8"}}'
          />
          <div className={styles.themeActions}>
            <Button variant="secondary" size="sm" onClick={handleImportJson} disabled={!jsonDraft.trim()}>
              Import JSON
            </Button>
          </div>
        </div>

        {feedback ? (
          <p className={feedback.tone === 'err' ? styles.authGateError : styles.authGateInfo} role="status">
            {feedback.text}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

function TopBarSetupGuidePill({ onOpen }: { onOpen: () => void }) {
  const [dismissed] = useGuidedSetupDismissed();
  const stateQuery = useAssistantState();
  const state = stateQuery.data?.state;
  if (dismissed || !state) return null;
  if (state.model_ready && state.project_count > 0) return null;
  return (
    <button type="button" className={styles.setupGuidePill} onClick={onOpen} title="Open Veasel Guided Setup checklist">
      <span className={styles.dot} data-tone="warn" aria-hidden="true" />
      <span>Setup Guide</span>
    </button>
  );
}

function TopBar({
  assistantOpen,
  onToggleAssistant,
  liveActivityOpen,
  onToggleLiveActivity,
  onOpenGuidedSetup,
}: {
  assistantOpen: boolean;
  onToggleAssistant: () => void;
  liveActivityOpen: boolean;
  onToggleLiveActivity: () => void;
  onOpenGuidedSetup: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useContext(QueryClientContext);
  const { backend } = useBackend();
  const { context, setContext, href } = useSessionContext();
  const { counts, nextUrgentThread } = useOptionalFleetAttention();
  const liveActivity = useLiveActivity();
  const { resolvedTheme } = useAppearance();
  const health = useBackendHealthIndicator();
  const [themeStudioOpen, setThemeStudioOpen] = useState(false);
  const activeExecutionCount = liveActivity.activeTools.length + liveActivity.activeSessions.length;

  useEffect(() => {
    const onOpenThemeStudio = () => setThemeStudioOpen(true);
    window.addEventListener(OPEN_THEME_STUDIO_EVENT, onOpenThemeStudio);
    return () => window.removeEventListener(OPEN_THEME_STUDIO_EVENT, onOpenThemeStudio);
  }, []);

  const workspacePath = context.workspace || backend?.harness?.path || '';
  const workspaceLabel = workspaceBasename(workspacePath);
  const currentDest =
    DESTINATIONS.find((d) => d.path === location.pathname) ??
    (location.pathname.startsWith('/projects/') ? DESTINATIONS.find((d) => d.path === '/projects') : undefined);
  const isDark = isDarkTheme(resolvedTheme);

  const showProjectSwitcher = isProjectScopedLocation(location.pathname, location.search);

  const handleProjectSelect = (projectId: string) => {
    setContext({ project: projectId });
    if (location.pathname === '/projects' && projectId) {
      navigate(href(`/projects/${encodeURIComponent(projectId)}`, { project: projectId }));
    } else if (location.pathname.startsWith('/projects/')) {
      if (projectId) {
        navigate(href(`/projects/${encodeURIComponent(projectId)}`, { project: projectId }));
      } else {
        navigate(href('/projects', { project: undefined }));
      }
    }
  };

  const handleAgentRibbonClick = () => {
    if (nextUrgentThread) {
      saveLastFocusThreadId(nextUrgentThread.id);
      navigate(href('/focus', { thread: nextUrgentThread.id }));
      return;
    }
    navigate(href('/focus'));
  };

  const toggleTheme = () => {
    setThemePreference(isDark ? 'meadow' : 'dusk');
  };

  return (
    <header className={styles.topBar}>
      <div className={styles.topBarLeft}>
        <div className={styles.contextPill} title={workspacePath || 'Veasel workspace'}>
          <VectorIcon name="git-branch" size={13} className={styles.contextPillIcon} />
          <span className={styles.contextPillName}>{workspaceLabel}</span>
          {context.project && !showProjectSwitcher ? (
            <>
              <span className={styles.contextPillSep} aria-hidden="true">
                /
              </span>
              <span className={styles.contextPillName}>{context.project}</span>
            </>
          ) : null}
          {currentDest ? (
            <>
              <span className={styles.contextPillSep} aria-hidden="true">
                /
              </span>
              <span className={styles.contextPillRoute}>{currentDest.label}</span>
            </>
          ) : null}
        </div>
        {queryClient && showProjectSwitcher ? (
          <TopBarProjectSwitcher
            workspace={workspacePath}
            selectedProject={context.project ?? ''}
            onSelect={handleProjectSelect}
          />
        ) : null}
        {queryClient ? (
          <TopBarEnterpriseChip onOpenSharing={() => navigate(href('/mission-control', { tab: 'sharing' }))} />
        ) : null}
      </div>

      <div className={styles.topBarCenter}>
        <button
          type="button"
          className={styles.commandTrigger}
          onClick={openCommandPalette}
          aria-haspopup="dialog"
          aria-label="Search commands, sessions… Ctrl+K"
          title="Open commands & session breadcrumbs (Ctrl+K)"
        >
          <VectorIcon name="search" size={13} className={styles.commandTriggerIcon} />
          <span className={styles.commandTriggerLabel}>Search commands, sessions…</span>
          <kbd className={styles.hudKbd}>Ctrl+K</kbd>
        </button>
      </div>

      <div className={styles.topBarRight}>
        <button
          type="button"
          className={styles.agentRibbon}
          onClick={handleAgentRibbonClick}
          data-attention={counts.needs_you > 0 ? 'needs-you' : counts.working > 0 ? 'working' : 'idle'}
          title={
            counts.needs_you > 0
              ? `${counts.needs_you} waiting for you · ${counts.working} active`
              : `${counts.working} active agent${counts.working === 1 ? '' : 's'}`
          }
        >
          {counts.working > 0 ? (
            <span className={styles.agentMetric} data-tone="active">
              <span className={styles.dot} data-tone="active" aria-hidden="true" />
              <span>{counts.working} active</span>
            </span>
          ) : null}
          {counts.needs_you > 0 ? (
            <span className={styles.agentMetric} data-tone="warn">
              <span className={styles.dot} data-tone="warn" aria-hidden="true" />
              <span>{counts.needs_you} pending</span>
            </span>
          ) : null}
          {counts.working === 0 && counts.needs_you === 0 ? (
            <span className={styles.agentMetric} data-tone="idle">
              <span className={styles.dot} data-tone="idle" aria-hidden="true" />
              <span>0 active</span>
            </span>
          ) : null}
        </button>

        <button
          type="button"
          className={styles.liveActivityTrigger}
          data-testid="live-activity-trigger"
          data-active={liveActivityOpen || undefined}
          data-executing={activeExecutionCount > 0 ? 'true' : undefined}
          aria-expanded={liveActivityOpen}
          aria-label={
            activeExecutionCount > 0
              ? `Live Activity Observatory (${activeExecutionCount} active)`
              : 'Live Activity Observatory'
          }
          title="Toggle Live Activity Observatory (Alt+L)"
          onClick={onToggleLiveActivity}
        >
          <span
            className={styles.liveActivityDot}
            data-state={
              activeExecutionCount > 0
                ? 'executing'
                : liveActivity.connectionState === 'live'
                  ? 'live'
                  : liveActivity.connectionState === 'offline'
                    ? 'offline'
                    : 'idle'
            }
            aria-hidden="true"
          />
          <svg
            width={12}
            height={12}
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M1.5 8h2.75l2-4.5 3.25 9 2-4.5h3" />
          </svg>
          <span className={styles.liveActivityLabel}>Live Activity</span>
          {activeExecutionCount > 0 ? (
            <span className={styles.liveActivityCount} data-testid="live-activity-active-count">
              {activeExecutionCount}
            </span>
          ) : null}
        </button>

        {queryClient ? <TopBarSetupGuidePill onOpen={onOpenGuidedSetup} /> : null}

        {queryClient ? <LimitsChip /> : null}

        {queryClient ? <HubSwitcher /> : null}

        <span
          className={styles.healthPill}
          role="status"
          aria-live="polite"
          title={`Backend: ${health.label}${health.version ? ` (veasel ${health.version})` : ''}`}
        >
          <span className={styles.dot} data-tone={health.tone} aria-hidden="true" />
          <span className={styles.healthLabel}>{health.label}</span>
        </span>

        {queryClient ? <LiveRefreshControl /> : null}

        <button
          type="button"
          className={styles.assistantButton}
          data-active={assistantOpen || undefined}
          aria-expanded={assistantOpen}
          aria-label="Assistant"
          onClick={onToggleAssistant}
          title="Toggle Veasel Management Assistant (Ctrl+Shift+A)"
        >
          <VectorIcon name="assistant" size={14} className={styles.assistantButtonIcon} />
          <span>Assistant</span>
        </button>

        <button
          type="button"
          className={styles.iconButton}
          onClick={() => setThemeStudioOpen(true)}
          aria-label="Customize theme and CSS tokens"
          title="Customize theme and CSS tokens"
        >
          <VectorIcon name="theme" size={15} />
        </button>

        <button
          type="button"
          className={styles.iconButton}
          onClick={toggleTheme}
          aria-label={isDark ? 'Switch to Daylight light theme' : 'Switch to Obsidian dark theme'}
          title={isDark ? 'Switch to Daylight light theme' : 'Switch to Obsidian dark theme'}
        >
          <VectorIcon name={isDark ? 'sun' : 'moon'} size={15} />
        </button>
      </div>
      <ThemeStudioDialog open={themeStudioOpen} onClose={() => setThemeStudioOpen(false)} />
    </header>
  );
}

function StudioSurfacesRailSync({
  workspace,
  onChange,
}: {
  workspace: string;
  onChange: (surfaces: { creativeEnabled: boolean; socialEnabled: boolean }) => void;
}) {
  const { creativeEnabled, socialEnabled } = useEnabledStudioSurfaces(workspace);
  useEffect(() => {
    onChange({ creativeEnabled, socialEnabled });
  }, [creativeEnabled, onChange, socialEnabled]);
  return null;
}

function LeftRail() {
  const location = useLocation();
  const queryClient = useContext(QueryClientContext);
  const { context, href } = useSessionContext();
  const { visualRegister } = useAppearance();
  const health = useHealth();
  const [surfaces, setSurfaces] = useState({ creativeEnabled: false, socialEnabled: false });

  useEffect(() => {
    const preset = (health.data as { ui_preset?: string } | undefined)?.ui_preset;
    if (preset) applyServerVisualRegisterDefault(preset);
  }, [health.data]);

  const visibleDestinations = DESTINATIONS.filter((destination) =>
    isDestinationVisibleInNav(destination, surfaces, { visualRegister }),
  );

  return (
    <nav className={styles.rail} aria-label="Destinations">
      {queryClient ? <StudioSurfacesRailSync workspace={context.workspace} onChange={setSurfaces} /> : null}
      <div className={styles.railBrand} title="Veasel">
        <VeaselMark size={20} />
      </div>
      <ul className={styles.railList}>
        {visibleDestinations.map((destination) => {
          const isActive =
            location.pathname === destination.path ||
            (destination.path === '/projects' && location.pathname.startsWith('/projects/'));
          return (
            <li key={destination.path} className={styles.railItem}>
              <Link
                to={href(destination.path)}
                className={`${styles.railLink}${isActive ? ' active' : ''}`}
                aria-label={`${destination.label} - ${destination.question}`}
                data-tooltip={destination.label}
                aria-current={isActive ? 'page' : undefined}
              >
                <span className={styles.railIcon} aria-hidden="true">
                  <VectorIcon name={destinationVectorIcon(destination.path)} size={16} />
                </span>
                <span className={styles.srOnly}>{destination.label}</span>
                <NavBadge path={destination.path} />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function StatusBar() {
  const location = useLocation();
  const { backend } = useBackend();
  const { context } = useSessionContext();
  const { counts } = useOptionalFleetAttention();
  const health = useBackendHealthIndicator();
  const workspacePath = context.workspace || backend?.harness?.path || '';
  const currentDest = DESTINATIONS.find((d) => d.path === location.pathname);

  return (
    <footer className={styles.statusBar} aria-label="Status bar">
      <div className={styles.statusBarLeft}>
        <span className={styles.statusSegment}>
          <span className={styles.dot} data-tone={health.tone} aria-hidden="true" />
          <span>{health.label}</span>
        </span>
        {health.version ? <span className={styles.statusSegmentMono}>{`veasel ${health.version}`}</span> : null}
        <span className={styles.statusSep} aria-hidden="true" />
        <span className={styles.statusSegment}>{currentDest?.label ?? location.pathname}</span>
        {workspacePath ? (
          <>
            <span className={styles.statusSep} aria-hidden="true" />
            <span className={styles.statusPath} title={workspacePath}>
              {workspacePath}
            </span>
          </>
        ) : null}
      </div>

      <div className={styles.statusBarRight}>
        <span className={styles.statusSegmentMono}>{`${counts.all} session${counts.all === 1 ? '' : 's'}`}</span>
        <span className={styles.statusSep} aria-hidden="true" />
        <button type="button" className={styles.statusHintButton} onClick={openCommandPalette}>
          <span>Ctrl+K</span>
          <span className={styles.statusHintText}>Commands</span>
        </button>
      </div>
    </footer>
  );
}

function RedirectTo({ path }: { path: string }) {
  const { href } = useSessionContext();
  return <Navigate to={href(path)} replace />;
}

function ShellCompanionMascotWithState({
  pathname,
  needsYouCount,
  onOpenAssistant,
  onOpenGuidedSetup,
}: {
  pathname: string;
  needsYouCount: number;
  onOpenAssistant: (prompt?: string) => void;
  onOpenGuidedSetup: () => void;
}) {
  const stateQuery = useAssistantState();
  const state = stateQuery.data?.state;
  return (
    <CompanionMascot
      pathname={pathname}
      needsYouCount={needsYouCount}
      projectCount={state?.project_count}
      modelReady={state?.model_ready}
      onOpenAssistant={onOpenAssistant}
      onOpenGuidedSetup={onOpenGuidedSetup}
    />
  );
}

function FocusOperationsSync() {
  useFocusOperations();
  return null;
}

function isEditableElement(target: EventTarget | null): boolean {
  const targetEl = target instanceof Element ? target : null;
  return (
    targetEl !== null &&
    (targetEl.tagName === 'INPUT' ||
      targetEl.tagName === 'TEXTAREA' ||
      targetEl.tagName === 'SELECT' ||
      (targetEl instanceof HTMLElement && targetEl.isContentEditable) ||
      Boolean(targetEl.closest('.xterm')))
  );
}

function isModifierOnlyKey(key: string): boolean {
  return key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta';
}

function hasOpenModal(): boolean {
  return Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'));
}

function ChordHud({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div
      className={styles.chordHud}
      role="status"
      aria-live="polite"
      aria-label="Go to destination chord active"
      data-testid="chord-hud"
    >
      <div className={styles.chordHudHeader}>
        <Kbd keys={['g']} />
        <span>then go to…</span>
      </div>
      <div className={styles.chordHudGrid}>
        {CHORD_DESTINATIONS.map((dest) => (
          <span key={dest.key} className={styles.chordHudItem}>
            <kbd className={styles.chordHudKey}>{dest.key}</kbd>
            <span>{dest.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function ShellFrame() {
  const location = useLocation();
  const navigate = useNavigate();
  const { href } = useSessionContext();
  const fleet = useOptionalFleetAttention();
  const queryClient = useContext(QueryClientContext);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [liveActivityOpen, setLiveActivityOpen] = useState(false);
  const [guidedSetupOpen, setGuidedSetupOpen] = useState(false);
  const [chordPending, setChordPending] = useState(false);
  const chordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chordPendingRef = useRef(false);

  const clearChord = () => {
    if (chordTimerRef.current !== null) {
      clearTimeout(chordTimerRef.current);
      chordTimerRef.current = null;
    }
    chordPendingRef.current = false;
    setChordPending(false);
  };

  useEffect(() => clearChord, []);

  useEffect(() => {
    const onOpen = () => setAssistantOpen(true);
    const onClose = () => setAssistantOpen(false);
    const onToggle = () => setAssistantOpen((open) => !open);
    const onOpenLiveActivity = () => setLiveActivityOpen(true);
    const onToggleLiveActivity = () => setLiveActivityOpen((open) => !open);
    const onOpenSetup = () => setGuidedSetupOpen(true);
    window.addEventListener(OPEN_ASSISTANT_DRAWER_EVENT, onOpen);
    window.addEventListener(CLOSE_ASSISTANT_DRAWER_EVENT, onClose);
    window.addEventListener(TOGGLE_ASSISTANT_DRAWER_EVENT, onToggle);
    window.addEventListener(OPEN_LIVE_ACTIVITY_EVENT, onOpenLiveActivity);
    window.addEventListener(TOGGLE_LIVE_ACTIVITY_EVENT, onToggleLiveActivity);
    window.addEventListener(OPEN_GUIDED_SETUP_EVENT, onOpenSetup);
    return () => {
      window.removeEventListener(OPEN_ASSISTANT_DRAWER_EVENT, onOpen);
      window.removeEventListener(CLOSE_ASSISTANT_DRAWER_EVENT, onClose);
      window.removeEventListener(TOGGLE_ASSISTANT_DRAWER_EVENT, onToggle);
      window.removeEventListener(OPEN_LIVE_ACTIVITY_EVENT, onOpenLiveActivity);
      window.removeEventListener(TOGGLE_LIVE_ACTIVITY_EVENT, onToggleLiveActivity);
      window.removeEventListener(OPEN_GUIDED_SETUP_EVENT, onOpenSetup);
    };
  }, []);

  useEffect(() => {
    if (location.pathname !== '/focus') return;
    const currentThread = new URLSearchParams(location.search).get('thread');
    if (currentThread) saveLastFocusThreadId(currentThread);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onChordCapture = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (isModifierOnlyKey(event.key)) return;

      const inEditable = isEditableElement(event.target);
      const modalOpen = hasOpenModal();

      if (chordPendingRef.current) {
        clearChord();
        if (inEditable || modalOpen || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        const match = CHORD_DESTINATIONS.find((dest) => dest.key === event.key.toLowerCase());
        if (match) {
          event.preventDefault();
          event.stopImmediatePropagation();
          navigate(href(match.path));
        }
        return;
      }

      if (inEditable || modalOpen) return;

      if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key === 'g') {
        event.preventDefault();
        event.stopImmediatePropagation();
        chordPendingRef.current = true;
        setChordPending(true);
        chordTimerRef.current = setTimeout(clearChord, G_CHORD_TIMEOUT_MS);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (isModifierOnlyKey(event.key)) return;

      const targetEl = event.target instanceof Element ? event.target : null;
      const inEditable = isEditableElement(event.target);
      const modalOpen = hasOpenModal();
      const inFocusComposer = targetEl?.id === 'focus-composer' || targetEl?.id === 'focus-start-task';

      // Global Veasel Assistant drawer toggle (Ctrl+Shift+A) - allowed when #focus-composer is auto-focused
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'a') {
        if (modalOpen || (inEditable && !inFocusComposer)) return;
        event.preventDefault();
        setAssistantOpen((open) => !open);
        return;
      }

      if (inEditable || modalOpen) return;

      // Focus left thread rail toggle (Ctrl+B / Cmd+B)
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        toggleFocusRail();
        return;
      }

      // Quick jump to active Focus thread 1..9 (Alt+1..9)
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        const digitMatch = /^Digit([1-9])$/.exec(event.code) ?? /^([1-9])$/.exec(event.key);
        if (digitMatch) {
          const digit = Number(digitMatch[1]);
          const index = digit - 1;
          const targetThread = fleet.items[index]?.thread;
          event.preventDefault();
          selectFocusThreadIndex(index, targetThread?.id);
          if (targetThread) {
            saveLastFocusThreadId(targetThread.id);
            navigate(href('/focus', { thread: targetThread.id }));
          }
          return;
        }
      }

      // Toggle Live Activity Observatory (Alt+L)
      if (
        event.altKey &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key.toLowerCase() === 'l' || event.code === 'KeyL')
      ) {
        event.preventDefault();
        setLiveActivityOpen((open) => !open);
        return;
      }

      // Toggle density (Alt+Shift+D)
      if (
        event.altKey &&
        event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key.toLowerCase() === 'd' || event.code === 'KeyD')
      ) {
        event.preventDefault();
        setDensity(nextDensity(getDensity()));
        return;
      }

      // Cycle Focus reading width (Alt+Shift+W) - distinct from Alt+W & Ctrl+Shift+W
      if (
        event.altKey &&
        event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key.toLowerCase() === 'w' || event.code === 'KeyW')
      ) {
        event.preventDefault();
        setChatWidth(nextChatWidth(getChatWidth()));
        return;
      }

      // World <-> Focus toggle (Alt+W or Ctrl/Cmd+Shift+W)
      if (event.key.toLowerCase() !== 'w') return;
      const altToggle = event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey;
      const chordToggle = (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey;
      if (!altToggle && !chordToggle) return;
      event.preventDefault();
      if (location.pathname === '/world') {
        const lastId = readLastFocusThreadId();
        const targetId =
          (lastId && fleet.items.some((item) => item.thread.id === lastId) ? lastId : null) ??
          fleet.nextUrgentThread?.id ??
          null;
        navigate(href('/focus', targetId ? { thread: targetId } : undefined));
      } else {
        if (location.pathname === '/focus') {
          const currentThread = new URLSearchParams(location.search).get('thread');
          if (currentThread) saveLastFocusThreadId(currentThread);
        }
        navigate(href('/world'));
      }
    };
    window.addEventListener('keydown', onChordCapture, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onChordCapture, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [fleet.items, fleet.nextUrgentThread, href, location.pathname, location.search, navigate]);

  useEffect(() => {
    const onOpenFile = (event: Event) => {
      const detail = (event as CustomEvent<OpenCodeFileDetail | undefined>).detail;
      if (!detail?.path) return;
      navigate(
        href('/code', {
          file: detail.path,
          ...(detail.line ? { line: String(detail.line) } : {}),
          ...(detail.col ? { col: String(detail.col) } : {}),
        }),
      );
    };
    window.addEventListener(OPEN_CODE_FILE_EVENT, onOpenFile);
    return () => window.removeEventListener(OPEN_CODE_FILE_EVENT, onOpenFile);
  }, [href, navigate]);

  useEffect(() => {
    const onTrayNavigate = (event: Event) => {
      const detail = (event as CustomEvent<TrayNavigateDetail | undefined>).detail;
      if (!detail?.route || !detail.route.startsWith('/')) return;
      navigate(href(detail.route));
    };
    window.addEventListener(TRAY_NAVIGATE_EVENT, onTrayNavigate);
    return () => window.removeEventListener(TRAY_NAVIGATE_EVENT, onTrayNavigate);
  }, [href, navigate]);

  const showFloatingLauncher = !assistantOpen && location.pathname !== '/assistant' && location.pathname !== '/world';

  return (
    <div className={styles.shell} data-destination={location.pathname}>
      <a className={styles.skipLink} href="#main">
        Skip to content
      </a>
      <TopBar
        assistantOpen={assistantOpen}
        onToggleAssistant={() => setAssistantOpen((open) => !open)}
        liveActivityOpen={liveActivityOpen}
        onToggleLiveActivity={() => setLiveActivityOpen((open) => !open)}
        onOpenGuidedSetup={() => setGuidedSetupOpen(true)}
      />
      <div className={styles.workspace}>
        <LeftRail />
        <div className={styles.main}>
          <main id="main" className={styles.content} tabIndex={-1}>
            <Routes>
              <Route path="/" element={<RedirectTo path={HOME_PATH} />} />
              <Route
                path="/projects/:id"
                element={
                  <DestinationBoundary name="Project Workbench">
                    <Suspense fallback={<LoadingState label="Opening Project Workbench" />}>
                      <ProjectWorkbench />
                    </Suspense>
                  </DestinationBoundary>
                }
              />
              {DESTINATIONS.map(({ path, label, component: Destination }) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    <DestinationBoundary name={label}>
                      <Suspense fallback={<LoadingState label={`Opening ${label}`} />}>
                        <Destination />
                      </Suspense>
                    </DestinationBoundary>
                  }
                />
              ))}
              <Route path="*" element={<RedirectTo path={HOME_PATH} />} />
            </Routes>
          </main>
          <TerminalDock />
        </div>
      </div>
      <StatusBar />
      {showFloatingLauncher ? (
        queryClient ? (
          <ShellCompanionMascotWithState
            pathname={location.pathname}
            needsYouCount={fleet.counts.needs_you}
            onOpenAssistant={(prompt) => {
              if (prompt) {
                openAssistantDrawer({ prompt });
              } else {
                setAssistantOpen(true);
              }
            }}
            onOpenGuidedSetup={() => setGuidedSetupOpen(true)}
          />
        ) : (
          <CompanionMascot
            pathname={location.pathname}
            needsYouCount={fleet.counts.needs_you}
            onOpenAssistant={(prompt) => {
              if (prompt) {
                openAssistantDrawer({ prompt });
              } else {
                setAssistantOpen(true);
              }
            }}
            onOpenGuidedSetup={() => setGuidedSetupOpen(true)}
          />
        )
      ) : null}
      <LiveActivityObservatory open={liveActivityOpen} onClose={() => setLiveActivityOpen(false)} />
      {queryClient ? <GlobalAssistantDrawer open={assistantOpen} onClose={() => setAssistantOpen(false)} /> : null}
      {queryClient ? <GuidedSetupModal open={guidedSetupOpen} onClose={() => setGuidedSetupOpen(false)} /> : null}
      <CommandPalette />
      <ChordHud visible={chordPending} />
      <ThreadNotifications />
      {queryClient ? <SelfHostedAuthGate /> : null}
      {queryClient ? <FocusOperationsSync /> : null}
    </div>
  );
}

function ShellRoot() {
  const veaselStore = useVeaselFocusStore();
  if (!veaselStore) return <LoadingState label="Connecting to the Veasel backend" />;
  return (
    <FocusProvider store={veaselStore}>
      <ShellFrame />
    </FocusProvider>
  );
}

export default function Shell() {
  return (
    <HashRouter>
      <ReceiptsProvider>
        <LiveProvider>
          <TerminalProvider>
            <ShellRoot />
          </TerminalProvider>
        </LiveProvider>
      </ReceiptsProvider>
    </HashRouter>
  );
}
