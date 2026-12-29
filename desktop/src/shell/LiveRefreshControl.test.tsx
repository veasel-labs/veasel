import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_RELOAD_STORAGE_KEY, LiveRefreshControl, SPIN_FEEDBACK_MS } from './LiveRefreshControl';

const mockHealth = vi.hoisted(() => ({ isError: false }));

vi.mock('../data/backend', () => ({
  useHealth: () => ({ isError: mockHealth.isError }),
}));

function renderControl(queryClient = new QueryClient()) {
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <LiveRefreshControl />
    </QueryClientProvider>,
  );
  return { ...utils, queryClient, invalidateSpy };
}

function setVisibilityState(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
}

describe('LiveRefreshControl', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockHealth.isError = false;
    setVisibilityState('visible');
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    setVisibilityState('visible');
    document.querySelectorAll('dialog, [role="dialog"]').forEach((el) => el.remove());
  });

  it('invalidates active queries on manual reload click and spins for at least 400ms', () => {
    const { invalidateSpy } = renderControl();
    const button = screen.getByTestId('global-reload-btn');
    const icon = button.querySelector('svg');
    expect(button).toHaveAttribute('aria-label', 'Reload current view');
    expect(icon).not.toHaveAttribute('data-spinning', 'true');

    fireEvent.click(button);

    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith({ refetchType: 'active' });
    expect(icon).toHaveAttribute('data-spinning', 'true');

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(icon).toHaveAttribute('data-spinning', 'true');

    act(() => {
      vi.advanceTimersByTime(SPIN_FEEDBACK_MS - 400);
    });
    expect(icon).not.toHaveAttribute('data-spinning', 'true');
  });

  it('triggers reload on Alt+R and ignores Alt+R inside inputs, modals, or with extra modifiers', () => {
    const { invalidateSpy } = renderControl();

    fireEvent.keyDown(window, { key: 'r', code: 'KeyR', altKey: true });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith({ refetchType: 'active' });

    // Ignore with Ctrl or Shift
    fireEvent.keyDown(window, { key: 'r', code: 'KeyR', altKey: true, ctrlKey: true });
    fireEvent.keyDown(window, { key: 'r', code: 'KeyR', altKey: true, shiftKey: true });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    // Ignore inside editable input
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: 'r', code: 'KeyR', altKey: true });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    input.remove();

    // Ignore when modal dialog is open
    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
    fireEvent.keyDown(window, { key: 'r', code: 'KeyR', altKey: true });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);
    modal.remove();
  });

  it('persists auto-reload interval in localStorage and defaults to 30s', () => {
    const first = renderControl();
    const select = screen.getByTestId('auto-reload-select') as HTMLSelectElement;
    expect(select.value).toBe('30000');

    fireEvent.change(select, { target: { value: '15000' } });
    expect(window.localStorage.getItem(AUTO_RELOAD_STORAGE_KEY)).toBe('15000');
    first.unmount();

    const second = renderControl();
    expect((screen.getByTestId('auto-reload-select') as HTMLSelectElement).value).toBe('15000');
    second.unmount();

    // Invalid stored value falls back cleanly to 30000
    window.localStorage.setItem(AUTO_RELOAD_STORAGE_KEY, 'not-a-number');
    renderControl();
    expect((screen.getByTestId('auto-reload-select') as HTMLSelectElement).value).toBe('30000');
  });

  it('ticks on fake timers and skips when hidden, modal open, offline, or set to Manual', () => {
    const { invalidateSpy } = renderControl();
    const select = screen.getByTestId('auto-reload-select');

    // Default 30s tick
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    // Skip when document is hidden
    setVisibilityState('hidden');
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    // Becoming visible after >= intervalMs triggers a smooth catch-up refresh
    setVisibilityState('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(2);

    // Skip when a modal dialog is open
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.appendChild(dialog);
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(2);
    dialog.remove();

    // Skip when backend health is offline
    mockHealth.isError = true;
    const offlineClient = new QueryClient();
    const offlineSpy = vi.spyOn(offlineClient, 'invalidateQueries');
    const { unmount } = render(
      <QueryClientProvider client={offlineClient}>
        <LiveRefreshControl />
      </QueryClientProvider>,
    );
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(offlineSpy).not.toHaveBeenCalled();
    unmount();

    // Setting Manual (0) stops automatic ticks
    mockHealth.isError = false;
    fireEvent.change(select, { target: { value: '0' } });
    const countBefore = invalidateSpy.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(invalidateSpy).toHaveBeenCalledTimes(countBefore);
  });
});
