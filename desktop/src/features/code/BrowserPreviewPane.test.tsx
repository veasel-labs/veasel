import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusProvider, FocusStore } from '../../data/focus';
import type { FocusBridge, FocusProviderStatus, FocusThread } from '../../types/focus';
import { Conversation } from '../focus/Conversation';
import { resetPendingPromptInjectionForTest } from '../focus/composerBridge';
import { resetPromptStashForTest } from '../focus/promptStashStore';
import {
  BrowserPreviewPane,
  buildCssSelectorFromElement,
  isAllowedLoopbackPreviewUrl,
  PREVIEW_ELEMENT_SELECTED_MESSAGE,
  validateLoopbackPreviewUrl,
} from './BrowserPreviewPane';

const SAMPLE_THREAD: FocusThread = {
  id: 'th_preview_1',
  title: 'Refine checkout button',
  workspace: '/ws',
  projectName: 'demo',
  cwd: '/ws/demo',
  provider: 'claude',
  model: null,
  resolvedModel: 'claude-sonnet',
  permissionMode: 'ask',
  providerSessionId: 's1',
  status: 'idle',
  createdAt: '2026-12-15T00:00:00.000Z',
  updatedAt: '2026-12-15T00:00:00.000Z',
  turns: 0,
  lastError: null,
  usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
};

const SAMPLE_PROVIDER: FocusProviderStatus = {
  id: 'claude',
  label: 'Claude Code',
  installed: true,
  binary: 'claude',
  version: '1.0.0',
  auth: 'ready',
  authDetail: 'Ready',
  signInHint: null,
  models: [],
  capabilities: {
    sessions: true,
    approvals: true,
    interrupt: true,
    resume: true,
    modelSwitch: false,
  },
  checkedAt: '2026-12-15T00:00:00.000Z',
};

function makeBridge(): FocusBridge {
  return {
    providers: async () => [],
    listThreads: async () => [SAMPLE_THREAD],
    listOperations: async () => [],
    createThread: async () => ({ ok: false, error: 'unused' }),
    readThread: async () => ({ thread: SAMPLE_THREAD, events: [] }),
    updateThread: async () => ({ ok: false, error: 'unused' }),
    deleteThread: async () => ({ ok: true, value: true }),
    send: async () => ({ ok: true, value: true }),
    respondApproval: async () => ({ ok: true, value: true }),
    respondUserInput: async () => ({ ok: true, value: true }),
    interrupt: async () => ({ ok: true, value: true }),
    gitChanges: async () => ({ ok: true, value: { branch: 'main', changes: [], truncated: false } }),
    gitDiff: async (_id, path, staged) => ({ ok: true, value: { path, staged, diff: '', truncated: false } }),
    onUpdate: () => () => undefined,
  };
}

describe('validateLoopbackPreviewUrl (fail-closed loopback guard)', () => {
  it('accepts http://127.0.0.1:<port>, http://localhost:<port>, and bare loopback shortcuts', () => {
    expect(validateLoopbackPreviewUrl('http://127.0.0.1:5173')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:5173/',
      origin: 'http://127.0.0.1:5173',
      port: 5173,
    });
    expect(validateLoopbackPreviewUrl('http://localhost:3000/dashboard?tab=1#top')).toEqual({
      ok: true,
      url: 'http://localhost:3000/dashboard?tab=1#top',
      origin: 'http://localhost:3000',
      port: 3000,
    });
    expect(validateLoopbackPreviewUrl('4173')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:4173/',
      origin: 'http://127.0.0.1:4173',
      port: 4173,
    });
    expect(validateLoopbackPreviewUrl('localhost:8080/health')).toEqual({
      ok: true,
      url: 'http://localhost:8080/health',
      origin: 'http://localhost:8080',
      port: 8080,
    });
  });

  it('rejects javascript:, file:, data:, https:, external hosts, credentials, and missing/invalid ports', () => {
    const blocked = [
      '',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(document.cookie)',
      'file:///etc/passwd',
      'data:text/html,<script>alert(1)</script>',
      'https://127.0.0.1:5173',
      'https://localhost:3000',
      'http://example.com:3000',
      'http://192.168.1.50:3000',
      'http://127.0.0.2:3000',
      'http://localhost.evil.com:3000',
      'http://user:pass@localhost:3000',
      'http://localhost',
      'http://127.0.0.1',
      'http://localhost:0',
      'http://localhost:70000',
    ];
    for (const candidate of blocked) {
      expect(isAllowedLoopbackPreviewUrl(candidate)).toBe(false);
      expect(validateLoopbackPreviewUrl(candidate).ok).toBe(false);
    }
  });
});

describe('BrowserPreviewPane', () => {
  beforeEach(() => {
    resetPromptStashForTest();
    resetPendingPromptInjectionForTest();
  });

  afterEach(() => {
    resetPromptStashForTest();
    resetPendingPromptInjectionForTest();
    vi.restoreAllMocks();
  });

  it('switches ports, reloads preview, switches viewport presets, and blocks unsafe URLs fail-closed', async () => {
    const user = userEvent.setup();
    const probePort = vi.fn(async (port: number) => port === 3000);

    render(<BrowserPreviewPane worktreePort={4500} probePort={probePort} />);

    const iframe = screen.getByTitle(/Local dev preview/) as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe('http://127.0.0.1:4500/');
    expect(iframe.getAttribute('sandbox')).toContain('allow-scripts');

    // Attempt unsafe URL: must show alert and keep safe loopback src unchanged.
    const urlInput = screen.getByLabelText('Preview URL');
    await user.clear(urlInput);
    await user.type(urlInput, 'javascript:alert(1){Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Blocked protocol/i);
    expect(screen.getByTitle(/Local dev preview/).getAttribute('src')).toBe('http://127.0.0.1:4500/');

    await user.clear(urlInput);
    await user.type(urlInput, 'https://evil.example.com:443{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Only http:\/\/ loopback URLs/i);
    expect(screen.getByTitle(/Local dev preview/).getAttribute('src')).toBe('http://127.0.0.1:4500/');

    // Select port from port selector pill
    const portSelect = screen.getByLabelText('Local dev port');
    await user.selectOptions(portSelect, '5173');
    expect(screen.getByTitle(/Local dev preview/).getAttribute('src')).toBe('http://127.0.0.1:5173/');

    // Scan ports using probePort callback
    await user.click(screen.getByRole('button', { name: 'Scan' }));
    await waitFor(() => expect(probePort).toHaveBeenCalled());
    expect(screen.getByTitle(/Local dev preview/).getAttribute('src')).toBe('http://127.0.0.1:3000/');

    // Viewport presets update aria-pressed and frame width
    const desktopBtn = screen.getByRole('button', { name: 'Desktop 1440' });
    const tabletBtn = screen.getByRole('button', { name: 'Tablet 768' });
    const mobileBtn = screen.getByRole('button', { name: 'Mobile 390' });
    expect(desktopBtn).toHaveAttribute('aria-pressed', 'true');

    await user.click(tabletBtn);
    expect(tabletBtn).toHaveAttribute('aria-pressed', 'true');
    expect(desktopBtn).toHaveAttribute('aria-pressed', 'false');
    expect(document.querySelector('[data-viewport="tablet"]')).toHaveStyle({ width: '768px' });

    await user.click(mobileBtn);
    expect(mobileBtn).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelector('[data-viewport="mobile"]')).toHaveStyle({ width: '390px' });

    // Reload button remounts iframe cleanly while preserving URL
    const beforeFrame = screen.getByTitle(/Local dev preview/);
    await user.click(screen.getByRole('button', { name: 'Reload preview' }));
    const afterFrame = screen.getByTitle(/Local dev preview/);
    expect(afterFrame).not.toBe(beforeFrame);
    expect(afterFrame.getAttribute('src')).toBe('http://127.0.0.1:3000/');
  });

  it('dispatches Click-to-Prompt element metadata to Focus composer only from verified loopback origin', async () => {
    const user = userEvent.setup();
    const onSendToPrompt = vi.fn();
    const store = new FocusStore(makeBridge());
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <FocusProvider store={store}>
          <Conversation thread={SAMPLE_THREAD} provider={SAMPLE_PROVIDER} onError={vi.fn()} />
          <BrowserPreviewPane
            initialUrl="http://localhost:5173"
            threadId={SAMPLE_THREAD.id}
            onSendToPrompt={onSendToPrompt}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    const inspectBtn = screen.getByRole('button', { name: 'Click-to-Prompt' });
    await user.click(inspectBtn);
    expect(inspectBtn).toHaveAttribute('aria-pressed', 'true');

    // Spoofed message from untrusted origin must be ignored.
    fireEvent(
      window,
      new MessageEvent('message', {
        origin: 'https://attacker.example.com',
        data: {
          type: PREVIEW_ELEMENT_SELECTED_MESSAGE,
          selector: 'button.evil',
          textSnippet: 'Steal focus',
        },
      }),
    );
    expect(onSendToPrompt).not.toHaveBeenCalled();

    // Legitimate message from matching loopback origin injects into Focus composer.
    fireEvent(
      window,
      new MessageEvent('message', {
        origin: 'http://localhost:5173',
        data: {
          type: PREVIEW_ELEMENT_SELECTED_MESSAGE,
          selector: 'button#checkout-submit.primary',
          tagName: 'button',
          textSnippet: 'Complete Purchase',
          boundingBox: { x: 420, y: 610, width: 180, height: 44 },
          url: 'http://localhost:5173/checkout',
        },
      }),
    );

    await waitFor(() => expect(onSendToPrompt).toHaveBeenCalledTimes(1));
    const [promptText, meta] = onSendToPrompt.mock.calls[0]!;
    expect(meta).toMatchObject({
      selector: 'button#checkout-submit.primary',
      tagName: 'button',
      textSnippet: 'Complete Purchase',
      boundingBox: { x: 420, y: 610, width: 180, height: 44 },
      url: 'http://localhost:5173/checkout',
    });
    expect(promptText).toContain('button#checkout-submit.primary');
    expect(promptText).toContain('180×44 @ (420, 610)');
    expect(promptText).toContain('Complete Purchase');

    const composer = screen.getByLabelText('Message') as HTMLTextAreaElement;
    await waitFor(() => expect(composer.value).toContain('button#checkout-submit.primary'));
    expect(composer.value).toContain('Complete Purchase');
  });

  it('escapes backslashes before quotes in aria-label CSS selectors and cleans up same-origin click listener on inspect toggle off', async () => {
    const el = document.createElement('button');
    el.setAttribute('aria-label', 'Save \\"Draft\\"');
    expect(buildCssSelectorFromElement(el)).toBe('button[aria-label="Save \\\\\\"Draft\\\\\\""]');

    const user = userEvent.setup();
    const onSendToPrompt = vi.fn();
    render(<BrowserPreviewPane initialUrl="http://127.0.0.1:5173" onSendToPrompt={onSendToPrompt} />);

    const iframe = screen.getByTitle(/Local dev preview/) as HTMLIFrameElement;
    const mockDoc = document.implementation.createHTMLDocument('Preview');
    const targetBtn = mockDoc.createElement('button');
    targetBtn.id = 'cta-btn';
    targetBtn.textContent = 'Buy Now';
    mockDoc.body.appendChild(targetBtn);

    const addSpy = vi.spyOn(mockDoc, 'addEventListener');
    const removeSpy = vi.spyOn(mockDoc, 'removeEventListener');
    Object.defineProperty(iframe, 'contentDocument', { configurable: true, get: () => mockDoc });

    // Enable Click-to-Prompt inspector mode: listener attaches and captures clicks
    await user.click(screen.getByRole('button', { name: 'Click-to-Prompt' }));
    expect(addSpy).toHaveBeenCalledWith('click', expect.any(Function), true);

    targetBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(onSendToPrompt).toHaveBeenCalledTimes(1);
    expect(onSendToPrompt.mock.calls[0]?.[1]).toMatchObject({ selector: 'button#cta-btn', textSnippet: 'Buy Now' });

    // Toggle inspector mode OFF: listener is removed and further clicks do not dispatch
    await user.click(screen.getByRole('button', { name: 'Inspecting' }));
    expect(removeSpy).toHaveBeenCalledWith('click', expect.any(Function), true);

    targetBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(onSendToPrompt).toHaveBeenCalledTimes(1);
  });
});
