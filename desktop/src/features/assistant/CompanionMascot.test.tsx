import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMPANION_BUBBLE_DISMISSED_STORAGE_KEY,
  COMPANION_FALLBACK_SRC,
  COMPANION_MASCOTS,
  COMPANION_MASCOT_STORAGE_KEY,
  COMPANION_SNOOZED_STORAGE_KEY,
  COMPANION_SNOOZE_SRC,
  CompanionMascot,
  computeCompanionTip,
  useSelectedCompanionMascot,
} from './CompanionMascot';

function MascotSyncProbe() {
  const { mascot } = useSelectedCompanionMascot();
  return <span data-testid="synced-mascot">{`${mascot.id}:${mascot.label}:${mascot.src}`}</span>;
}

describe('CompanionMascot', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('exports all 10 mascots with valid artwork paths and default Veasel', () => {
    expect(COMPANION_MASCOTS).toHaveLength(10);
    expect(COMPANION_MASCOTS.map((m) => m.id)).toEqual([
      'veasel',
      'cat',
      'hedgehog',
      'owl',
      'sora',
      'lyra',
      'rowan',
      'mina',
      'kael',
      'theo',
    ]);
    expect(COMPANION_MASCOTS[0]).toMatchObject({
      id: 'veasel',
      label: 'Veasel',
      role: 'Studio Mascot',
      src: './veasel-companion.png',
      fallback: COMPANION_FALLBACK_SRC,
    });
  });

  it('computes contextual Clippy tips by priority: pending approvals > missing provider > route tips > default', () => {
    expect(computeCompanionTip({ pathname: '/providers', needsYouCount: 2, modelReady: false })).toMatchObject({
      key: 'needs-you',
      message: 'You have 2 pending approvals. Want me to summarize them?',
      actionLabel: 'Ask now',
      actionKind: 'prompt',
      prompt: 'Summarize my pending approvals and attention items so I can act on them quickly.',
    });

    expect(computeCompanionTip({ pathname: '/focus', needsYouCount: 1, modelReady: true }).message).toBe(
      'You have 1 pending approval. Want me to summarize them?',
    );

    expect(computeCompanionTip({ pathname: '/focus', needsYouCount: 0, modelReady: false })).toMatchObject({
      key: 'setup-provider',
      message: 'Want a 1-minute guided setup for your AI provider?',
      actionLabel: 'Open setup',
      actionKind: 'setup',
    });

    expect(computeCompanionTip({ pathname: '/providers', needsYouCount: 0, modelReady: true }).message).toBe(
      'Need help connecting a provider or MCP server?',
    );
    expect(computeCompanionTip({ pathname: '/social', needsYouCount: 0, modelReady: true }).message).toBe(
      'Want me to check Buffer slots or draft a campaign?',
    );
    expect(computeCompanionTip({ pathname: '/mission-control', needsYouCount: 0, modelReady: true }).message).toBe(
      'Want to inspect recent autopilot runs or add a schedule?',
    );
    expect(computeCompanionTip({ pathname: '/projects', needsYouCount: 0, modelReady: true }).message).toBe(
      'Want me to discover local repos or sync your manifest?',
    );
    expect(computeCompanionTip({ pathname: '/projects/veasel', needsYouCount: 0, modelReady: true }).message).toBe(
      'Want me to discover local repos or sync your manifest?',
    );
    expect(computeCompanionTip({ pathname: '/people', needsYouCount: 0, modelReady: true }).message).toBe(
      'Want help designing your agent team or picking models?',
    );
    expect(computeCompanionTip({ pathname: '/library', needsYouCount: 0, modelReady: true }).message).toBe(
      'Looking for plugins or skills for this workspace?',
    );
    expect(computeCompanionTip({ pathname: '/studios', needsYouCount: 0, modelReady: true }).message).toBe(
      'Need help configuring Creative or Social Studio?',
    );
    expect(computeCompanionTip({ pathname: '/focus', needsYouCount: 0, modelReady: true }).message).toBe(
      'Need a hand? Ask me anything about your Veasel workspace.',
    );
  });

  it('switches companion mascot, persists to localStorage, syncs via hook, and supports Escape and outside click', async () => {
    const user = userEvent.setup();
    const onOpenAssistant = vi.fn();
    const onOpenGuidedSetup = vi.fn();

    render(
      <div>
        <button type="button">Outside surface</button>
        <MascotSyncProbe />
        <CompanionMascot
          pathname="/focus"
          needsYouCount={0}
          modelReady
          onOpenAssistant={onOpenAssistant}
          onOpenGuidedSetup={onOpenGuidedSetup}
        />
      </div>,
    );

    const launcher = screen.getByTestId('floating-assistant-launcher');
    expect(launcher).toHaveAttribute('data-mascot-id', 'veasel');
    expect(screen.getByTestId('synced-mascot')).toHaveTextContent('veasel:Veasel:./veasel-companion.png');

    // Open mascot switcher -> speech bubble hides while picker is open
    const switcher = screen.getByTestId('companion-mascot-picker-trigger');
    expect(switcher).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('companion-speech-bubble')).toBeInTheDocument();

    await user.click(switcher);
    expect(switcher).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('companion-speech-bubble')).not.toBeInTheDocument();

    const picker = screen.getByTestId('companion-mascot-picker');
    expect(within(picker).getByRole('radio', { name: /Veasel/i })).toHaveAttribute('aria-checked', 'true');

    // Pick Mochi (Atelier Cat)
    await user.click(screen.getByTestId('companion-option-cat'));
    expect(screen.queryByTestId('companion-mascot-picker')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(COMPANION_MASCOT_STORAGE_KEY)).toBe('cat');
    expect(screen.getByTestId('floating-assistant-launcher')).toHaveAttribute('data-mascot-id', 'cat');
    expect(screen.getByTestId('synced-mascot')).toHaveTextContent('cat:Mochi:./world-art/critter-cat.webp');
    expect(screen.getByTestId('companion-speech-bubble')).toHaveTextContent('Mochi · Atelier Cat');

    // Escape closes picker and restores focus to trigger
    await user.click(switcher);
    expect(screen.getByTestId('companion-mascot-picker')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('companion-mascot-picker')).not.toBeInTheDocument();
    expect(switcher).toHaveFocus();

    // Outside mousedown closes picker
    await user.click(switcher);
    expect(screen.getByTestId('companion-mascot-picker')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside surface' }));
    expect(screen.queryByTestId('companion-mascot-picker')).not.toBeInTheDocument();
  });

  it('dismisses speech bubble for the session and triggers prompt or guided setup actions', async () => {
    const user = userEvent.setup();
    const onOpenAssistant = vi.fn();
    const onOpenGuidedSetup = vi.fn();

    const { rerender } = render(
      <CompanionMascot
        pathname="/providers"
        needsYouCount={0}
        modelReady
        onOpenAssistant={onOpenAssistant}
        onOpenGuidedSetup={onOpenGuidedSetup}
      />,
    );

    const bubble = screen.getByTestId('companion-speech-bubble');
    expect(bubble).toHaveTextContent('Need help connecting a provider or MCP server?');

    await user.click(screen.getByTestId('companion-tip-action-btn'));
    expect(onOpenAssistant).toHaveBeenCalledWith('Help me connect a provider or configure an MCP server in Veasel.');

    // Dismissing hides tip and stores key in sessionStorage
    await user.click(screen.getByTestId('companion-dismiss-tip-btn'));
    expect(screen.queryByTestId('companion-speech-bubble')).not.toBeInTheDocument();
    expect(JSON.parse(window.sessionStorage.getItem(COMPANION_BUBBLE_DISMISSED_STORAGE_KEY) || '[]')).toContain(
      'route:/providers',
    );

    // Navigating to a route with a different tip key shows the new tip
    rerender(
      <CompanionMascot
        pathname="/focus"
        needsYouCount={0}
        modelReady={false}
        onOpenAssistant={onOpenAssistant}
        onOpenGuidedSetup={onOpenGuidedSetup}
      />,
    );
    expect(screen.getByTestId('companion-speech-bubble')).toHaveTextContent(
      'Want a 1-minute guided setup for your AI provider?',
    );
    await user.click(screen.getByTestId('companion-tip-action-btn'));
    expect(onOpenGuidedSetup).toHaveBeenCalledTimes(1);
  });

  it('snoozes into the sleeping Veasel rug pill, persists state, and wakes with 1-click open or Wake button', async () => {
    const user = userEvent.setup();
    const onOpenAssistant = vi.fn();

    render(
      <CompanionMascot
        pathname="/focus"
        needsYouCount={3}
        modelReady
        onOpenAssistant={onOpenAssistant}
        onOpenGuidedSetup={vi.fn()}
      />,
    );

    // Pending badge shows on active launcher
    expect(screen.getByTestId('floating-assistant-launcher')).toHaveTextContent('3');

    await user.click(screen.getByTestId('companion-snooze-btn'));
    expect(window.localStorage.getItem(COMPANION_SNOOZED_STORAGE_KEY)).toBe('true');

    const snoozedLauncher = screen.getByTestId('floating-assistant-launcher');
    expect(snoozedLauncher).toHaveAttribute('data-snoozed', 'true');
    expect(snoozedLauncher).toHaveTextContent('Zzz');
    expect(snoozedLauncher).toHaveTextContent('3');
    const snoozeImg = snoozedLauncher.querySelector('img');
    expect(snoozeImg).toHaveAttribute('src', COMPANION_SNOOZE_SRC);

    // Wake-only button restores mascot without opening Assistant
    await user.click(screen.getByTestId('companion-wake-btn'));
    expect(window.localStorage.getItem(COMPANION_SNOOZED_STORAGE_KEY)).toBeNull();
    expect(onOpenAssistant).not.toHaveBeenCalled();
    expect(screen.getByTestId('floating-assistant-launcher')).not.toHaveAttribute('data-snoozed');

    // Snooze again and click the snoozed launcher -> wakes AND opens Assistant in one click
    await user.click(screen.getByTestId('companion-snooze-btn'));
    await user.click(screen.getByTestId('floating-assistant-launcher'));
    expect(window.localStorage.getItem(COMPANION_SNOOZED_STORAGE_KEY)).toBeNull();
    expect(onOpenAssistant).toHaveBeenCalledTimes(1);
  });

  it('falls back gracefully when portrait image errors or storage throws', () => {
    const storageSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });

    render(
      <CompanionMascot pathname="/focus" needsYouCount={0} onOpenAssistant={vi.fn()} onOpenGuidedSetup={vi.fn()} />,
    );

    const launcher = screen.getByTestId('floating-assistant-launcher');
    const img = launcher.querySelector('img');
    expect(img).toHaveAttribute('src', './veasel-companion.png');
    fireEvent.error(img!);
    expect(img).toHaveAttribute('src', COMPANION_FALLBACK_SRC);

    storageSpy.mockRestore();
  });
});
