import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useBackend } from '../data/backend';
import type { HubProfile } from '../types/desktop-bridge';
import { notifyHubChanged } from './events';
import styles from './shell.module.css';

function tokenSourceLabel(hub: HubProfile): string {
  if (!hub.isRemote) return 'Local loopback';
  if (hub.tokenSource === 'saved') return 'Token saved';
  if (hub.tokenSource === 'cli') return 'CLI auth token';
  if (hub.tokenSource === 'flag') return 'Launch token';
  return 'No token';
}

function browserHostLabel(): string {
  if (typeof window !== 'undefined' && window.location?.host) {
    return window.location.host;
  }
  return 'Local';
}

function isClientAllowedHubUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Remote hub URL is required.';
  try {
    const parsed = new URL(trimmed);
    const scheme = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (scheme === 'https:') return null;
    if (scheme === 'http:' && (host === '127.0.0.1' || host === 'localhost' || host === '::1')) {
      return null;
    }
    return 'Use https:// for remote hubs (plain http:// is only allowed for loopback).';
  } catch {
    return 'Enter a valid URL such as https://colibri.tailnet.ts.net.';
  }
}

export function HubSwitcher() {
  const { backend } = useBackend();
  const queryClient = useQueryClient();
  const bridge = typeof window !== 'undefined' ? window.atk : undefined;
  const isDesktopHubSupported = Boolean(bridge?.hubList && bridge?.hubSelect && bridge?.hubUpsert && bridge?.hubRemove);

  const [open, setOpen] = useState(false);
  const [hubs, setHubs] = useState<HubProfile[]>([]);
  const [activeHubId, setActiveHubId] = useState<string>('local');
  const [activeHub, setActiveHub] = useState<HubProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [urlDraft, setUrlDraft] = useState('');
  const [tokenDraft, setTokenDraft] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const refreshHubs = useCallback(async () => {
    if (!bridge?.hubList) return;
    setLoading(true);
    try {
      const res = await bridge.hubList();
      if (res && Array.isArray(res.hubs)) {
        setHubs(res.hubs);
        setActiveHubId(res.activeHubId || 'local');
        setActiveHub(res.activeHub ?? null);
      }
    } catch {
      setFeedback('Could not load saved hubs.');
    } finally {
      setLoading(false);
    }
  }, [bridge]);

  useEffect(() => {
    if (!isDesktopHubSupported) return;
    void refreshHubs();
  }, [isDesktopHubSupported, refreshHubs, backend?.hubId, backend?.isRemote]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (wrapRef.current && event.target instanceof Node && !wrapRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  if (!isDesktopHubSupported) {
    return (
      <span
        className={styles.hubSwitcherReadonly}
        data-testid="hub-switcher-readonly"
        title={`Current host: ${browserHostLabel()}`}
      >
        <span className={styles.hubSwitcherLabel}>{browserHostLabel()}</span>
      </span>
    );
  }

  const isRemote = Boolean(backend?.isRemote ?? activeHub?.isRemote);
  const effectiveHubName =
    (backend?.isRemote && backend.hubName) || activeHub?.name || (isRemote ? 'Remote Hub' : 'Local');
  const displayLabel = isRemote ? `Remote: ${effectiveHubName}` : 'Local';

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    setFeedback(null);
    if (next) {
      void refreshHubs();
    }
  };

  const handleSelect = async (id: string) => {
    if (!bridge?.hubSelect || busyId) return;
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await bridge.hubSelect(id);
      if (!res.ok) {
        setFeedback(res.error || 'Could not switch hub.');
        return;
      }
      setActiveHubId(res.activeHubId);
      setActiveHub(res.activeHub);
      queryClient.removeQueries();
      void queryClient.invalidateQueries();
      notifyHubChanged(res.activeHubId);
      await refreshHubs();
      setOpen(false);
    } catch {
      setFeedback('Could not switch hub.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (id: string) => {
    if (!bridge?.hubRemove || busyId || id === 'local') return;
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await bridge.hubRemove(id);
      if (!res.ok) {
        setFeedback(res.error || 'Could not remove hub.');
        return;
      }
      if (activeHubId === id) {
        queryClient.removeQueries();
        void queryClient.invalidateQueries();
        notifyHubChanged(res.activeHubId);
      }
      await refreshHubs();
    } catch {
      setFeedback('Could not remove hub.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveNewHub = async (event: FormEvent) => {
    event.preventDefault();
    if (!bridge?.hubUpsert) return;
    const cleanName = nameDraft.trim();
    const cleanUrl = urlDraft.trim();
    if (!cleanName) {
      setFeedback('Hub name is required.');
      return;
    }
    const urlError = isClientAllowedHubUrl(cleanUrl);
    if (urlError) {
      setFeedback(urlError);
      return;
    }
    setBusyId('__add__');
    setFeedback(null);
    try {
      const res = await bridge.hubUpsert({
        name: cleanName,
        url: cleanUrl,
        ...(tokenDraft.trim() ? { token: tokenDraft.trim() } : {}),
      });
      if (!res.ok) {
        setFeedback(res.error || 'Could not save remote hub.');
        return;
      }
      setNameDraft('');
      setUrlDraft('');
      setTokenDraft('');
      setShowAddForm(false);
      await refreshHubs();
    } catch {
      setFeedback('Could not save remote hub.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div ref={wrapRef} className={styles.hubSwitcherWrap}>
      <button
        type="button"
        className={styles.hubSwitcherTrigger}
        data-testid="hub-switcher-trigger"
        data-remote={isRemote ? 'true' : undefined}
        aria-expanded={open}
        aria-label={isRemote ? `Active hub: Remote ${effectiveHubName}` : 'Active hub: Local'}
        title={
          isRemote && activeHub?.url
            ? `Connected to remote hub ${effectiveHubName} (${activeHub.url})`
            : 'Switch between Local and saved Remote Hubs'
        }
        onClick={handleToggle}
      >
        <span className={styles.dot} data-tone={isRemote ? 'active' : 'idle'} aria-hidden="true" />
        <span className={styles.hubSwitcherLabel}>{displayLabel}</span>
      </button>

      {open ? (
        <div className={styles.hubPopover} role="region" aria-label="Hub switcher">
          <div className={styles.hubPopoverHeader}>
            <span>Veasel Hubs</span>
            <button type="button" className={styles.limitsCloseBtn} onClick={() => setOpen(false)}>
              Close
            </button>
          </div>

          <div className={styles.hubList}>
            {loading && hubs.length === 0 ? <p className={styles.limitsEmpty}>Loading hubs...</p> : null}
            {hubs.map((hub) => {
              const isActive = hub.id === activeHubId;
              return (
                <div key={hub.id} className={styles.hubRow} data-active={isActive || undefined}>
                  <button
                    type="button"
                    className={styles.hubSelectBtn}
                    disabled={busyId !== null}
                    onClick={() => void handleSelect(hub.id)}
                  >
                    <span className={styles.hubRowTop}>
                      <strong>{hub.name}</strong>
                      {isActive ? <span className={styles.hubActiveTag}>Active</span> : null}
                    </span>
                    <span className={styles.hubRowMeta}>
                      {hub.isRemote ? `${hub.url} · ${tokenSourceLabel(hub)}` : 'Local loopback backend'}
                    </span>
                  </button>
                  {hub.isRemote && !hub.id.startsWith('cli-') ? (
                    <button
                      type="button"
                      className={styles.hubRemoveBtn}
                      aria-label={`Remove ${hub.name}`}
                      title={`Remove ${hub.name}`}
                      disabled={busyId !== null}
                      onClick={() => void handleRemove(hub.id)}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>

          {showAddForm ? (
            <form className={styles.hubForm} onSubmit={(e) => void handleSaveNewHub(e)}>
              <label className={styles.hubField}>
                <span>Name</span>
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  placeholder="Colibri Hub"
                  required
                />
              </label>
              <label className={styles.hubField}>
                <span>HTTPS URL</span>
                <input
                  type="url"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  placeholder="https://colibri.tailnet.ts.net"
                  required
                />
              </label>
              <label className={styles.hubField}>
                <span>Bearer token (optional)</span>
                <input
                  type="password"
                  value={tokenDraft}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  placeholder="Leave blank to use saved veasel auth token"
                  autoComplete="off"
                />
              </label>
              <div className={styles.hubFormActions}>
                <button
                  type="button"
                  className={styles.hubSecondaryBtn}
                  onClick={() => {
                    setShowAddForm(false);
                    setFeedback(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className={styles.hubPrimaryBtn} disabled={busyId !== null}>
                  Save Hub
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              className={styles.hubAddToggle}
              onClick={() => {
                setShowAddForm(true);
                setFeedback(null);
              }}
            >
              + Add Remote Hub
            </button>
          )}

          {feedback ? (
            <p className={styles.authGateError} role="alert">
              {feedback}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
