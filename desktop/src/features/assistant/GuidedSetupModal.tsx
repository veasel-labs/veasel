import { useCallback, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';
import { openAssistantDrawer, useAssistantState } from '../../data/assistant';
import { useSessionContext } from '../../shell/useSessionContext';
import { Button, ButtonRow, Dialog, StatusBadge, type Tone } from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './assistant.module.css';

const SETUP_DISMISSED_KEY = 'veasel.guidedSetup.dismissed';
const SETUP_DISMISSED_EVENT = 'veasel:guided-setup-dismissed-change';

export function readGuidedSetupDismissed(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(SETUP_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setGuidedSetupDismissed(dismissed: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (dismissed) {
      window.localStorage.setItem(SETUP_DISMISSED_KEY, '1');
    } else {
      window.localStorage.removeItem(SETUP_DISMISSED_KEY);
    }
    window.dispatchEvent(new Event(SETUP_DISMISSED_EVENT));
  } catch {
    // localStorage unavailable
  }
}

function subscribeDismissed(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onChange = () => onStoreChange();
  window.addEventListener(SETUP_DISMISSED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(SETUP_DISMISSED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export function useGuidedSetupDismissed(): [boolean, (dismissed: boolean) => void] {
  const dismissed = useSyncExternalStore(subscribeDismissed, readGuidedSetupDismissed, () => false);
  const setDismissed = useCallback((next: boolean) => {
    setGuidedSetupDismissed(next);
  }, []);
  return [dismissed, setDismissed];
}

interface SetupStepDescriptor {
  id: string;
  stepNumber: number;
  title: string;
  detail: string;
  badgeLabel: string;
  badgeTone: Tone;
  complete: boolean;
  primaryLabel: string;
  primaryRoute: string;
  primaryQuery?: Record<string, string>;
  extraLinks?: Array<{ label: string; route: string; query?: Record<string, string> }>;
  assistantLabel: string;
  assistantPrompt: string;
}

export function GuidedSetupModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const { href } = useSessionContext();
  const stateQuery = useAssistantState({ enabled: open });
  const [dismissed, setDismissed] = useGuidedSetupDismissed();

  if (!open) return null;

  const state = stateQuery.data?.state;
  const enabledStudioCount = state ? state.studios.filter((s) => s.enabled).length : 0;

  const providerReady = Boolean(state?.model_ready);
  const projectsReady = (state?.project_count ?? 0) > 0;
  const policyConfigured = Boolean(state?.execution_policy?.default_policy);
  const automationOrStudiosReady = (state?.automation_count ?? 0) > 0 || enabledStudioCount > 0;

  const steps: SetupStepDescriptor[] = [
    {
      id: 'provider',
      stepNumber: 1,
      title: 'Connect an AI provider or CLI',
      detail: state
        ? providerReady
          ? `Connected: ${state.active_provider || 'provider'}${state.active_model ? ` / ${state.active_model}` : ''}.`
          : 'No verified provider or coding CLI is active yet. Connect Claude Code, Codex, Gemini, or an API key.'
        : 'Checking connected providers and coding CLIs...',
      badgeLabel: state ? (providerReady ? 'Ready' : 'Needs setup') : 'Checking',
      badgeTone: state ? (providerReady ? 'ok' : 'warn') : 'idle',
      complete: providerReady,
      primaryLabel: 'Open Providers',
      primaryRoute: '/providers',
      primaryQuery: { panel: 'connect' },
      assistantLabel: 'Ask Assistant',
      assistantPrompt: 'Help me connect and verify an AI provider or coding CLI in Veasel step by step.',
    },
    {
      id: 'projects',
      stepNumber: 2,
      title: 'Add or link a Project',
      detail: state
        ? projectsReady
          ? `${state.project_count} project${state.project_count === 1 ? '' : 's'} linked (${state.repo_count} repo${state.repo_count === 1 ? '' : 's'}).`
          : 'Link local git repositories or create a non-git research, creative, or social project.'
        : 'Checking linked projects...',
      badgeLabel: state ? (projectsReady ? 'Ready' : 'Needs setup') : 'Checking',
      badgeTone: state ? (projectsReady ? 'ok' : 'warn') : 'idle',
      complete: projectsReady,
      primaryLabel: 'Open Projects',
      primaryRoute: '/projects',
      assistantLabel: 'Discover repos with Assistant',
      assistantPrompt: 'Discover unlinked local git repositories and help me organize them into Veasel projects.',
    },
    {
      id: 'safety',
      stepNumber: 3,
      title: 'Review Execution Policy & Safety',
      detail: state
        ? `Active policy: ${state.execution_policy.default_policy}. Auto-edit is ${state.execution_policy.effective_allow_auto_edit ? 'enabled' : 'disabled'}; autonomous mode is ${state.execution_policy.effective_allow_autonomous ? 'enabled' : 'disabled'}.`
        : 'Checking workspace execution policy...',
      badgeLabel: state ? `Policy: ${state.execution_policy.default_policy}` : 'Checking',
      badgeTone: state ? (policyConfigured ? 'info' : 'warn') : 'idle',
      complete: policyConfigured,
      primaryLabel: 'Runtime & Safety',
      primaryRoute: '/providers',
      primaryQuery: { panel: 'runtime' },
      assistantLabel: 'Explain safety modes',
      assistantPrompt:
        'Explain Veasel execution policies, permission modes (ask, accept-edits, plan, bypass), and safe defaults.',
    },
    {
      id: 'automations',
      stepNumber: 4,
      title: 'Activate People, Studios & Autopilots',
      detail: state
        ? `${state.automation_count} autopilot${state.automation_count === 1 ? '' : 's'} and ${enabledStudioCount} studio${enabledStudioCount === 1 ? '' : 's'} active. Build a durable agent team or scheduled workflow when ready.`
        : 'Checking studios and autopilots...',
      badgeLabel: state ? (automationOrStudiosReady ? 'Active' : 'Optional') : 'Checking',
      badgeTone: state ? (automationOrStudiosReady ? 'ok' : 'idle') : 'idle',
      complete: automationOrStudiosReady,
      primaryLabel: 'People',
      primaryRoute: '/people',
      extraLinks: [
        { label: 'Studios', route: '/studios' },
        { label: 'Mission Control', route: '/mission-control', query: { tab: 'autopilots' } },
      ],
      assistantLabel: 'Set up an autopilot',
      assistantPrompt: 'Help me set up an autonomous autopilot and choose durable agent collaborators for my work.',
    },
  ];

  const readyCount = steps.filter((step) => step.complete).length;

  const handleGo = (route: string, query?: Record<string, string>) => {
    onClose();
    navigate(href(route, query));
  };

  const handleAsk = (prompt: string) => {
    onClose();
    openAssistantDrawer({ prompt });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Veasel Guided Setup"
      description="Live checklist backed by your real Veasel workspace state. Jump straight into any step or let the Assistant walk you through it."
      size="wide"
      footer={
        <>
          {!dismissed ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setDismissed(true);
                onClose();
              }}
            >
              Hide TopBar reminder
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setDismissed(false)}>
              Show TopBar reminder
            </Button>
          )}
          <Button size="sm" variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className={styles.setupModalBody}>
        <div className={styles.setupProgressRow}>
          <span className={styles.setupProgressLabel}>
            {state ? `${readyCount} of ${steps.length} checks active` : 'Loading live readiness...'}
          </span>
          <span className={styles.setupProgressHint}>Re-open anytime via Ctrl+K or the Assistant drawer</span>
        </div>

        {stateQuery.isPending && !state ? (
          <Skeleton variant="card" height={120} label="Loading workspace readiness" />
        ) : (
          <ol className={styles.setupStepList}>
            {steps.map((step) => (
              <li key={step.id} className={styles.setupStepCard} data-complete={step.complete ? 'true' : undefined}>
                <div className={styles.setupStepHead}>
                  <div className={styles.setupStepTitleGroup}>
                    <span className={styles.setupStepNum} aria-hidden="true">
                      {step.stepNumber}
                    </span>
                    <strong className={styles.setupStepTitle}>{step.title}</strong>
                  </div>
                  <StatusBadge tone={step.badgeTone} label={step.badgeLabel} />
                </div>
                <p className={styles.setupStepDetail}>{step.detail}</p>
                <ButtonRow>
                  <Button
                    size="sm"
                    variant={step.complete ? 'secondary' : 'primary'}
                    onClick={() => handleGo(step.primaryRoute, step.primaryQuery)}
                  >
                    {step.primaryLabel}
                  </Button>
                  {step.extraLinks?.map((extra) => (
                    <Button
                      key={extra.label}
                      size="sm"
                      variant="ghost"
                      onClick={() => handleGo(extra.route, extra.query)}
                    >
                      {extra.label}
                    </Button>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => handleAsk(step.assistantPrompt)}>
                    {step.assistantLabel}
                  </Button>
                </ButtonRow>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Dialog>
  );
}
