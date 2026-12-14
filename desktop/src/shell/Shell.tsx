import { QueryClientContext } from '@tanstack/react-query';
import { Suspense, useContext, useEffect } from 'react';
import { HashRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { useFocusOperations, FocusProvider } from '../data/focus';
import { readLastFocusThreadId, saveLastFocusThreadId } from '../features/focus/attentionState';
import { useOptionalFleetAttention } from '../features/focus/useOptionalFleetAttention';
import { CommandPalette, openCommandPalette } from './CommandPalette';
import { useBackend, useHealth } from '../data/backend';
import { useVeaselFocusStore } from '../data/veasel-focus';
import { LiveProvider } from '../data/live';
import { TerminalProvider } from '../data/terminal';
import { DestinationBoundary, LoadingState, PixelIcon, ReceiptsProvider, type PixelIconName } from '../ui';
import { DESTINATIONS } from './destinations';
import { HOME_PATH } from './home';
import { useSessionContext } from './useSessionContext';
import styles from './shell.module.css';

function NavCount({ path }: { path: string }) {
  const { counts } = useOptionalFleetAttention();
  if ((path !== '/focus' && path !== '/mission-control') || counts.needs_you <= 0) return null;
  return (
    <span
      className={styles.navCount}
      title={`${counts.needs_you} session${counts.needs_you === 1 ? '' : 's'} need you`}
    >
      {counts.needs_you}
    </span>
  );
}

function destinationIcon(path: string): PixelIconName {
  if (path === '/code') return 'code';
  if (path === '/mission-control') return 'operations';
  if (path === '/world') return 'world';
  if (path === '/providers') return 'projects';
  if (path === '/library') return 'library';
  if (path === '/terminal') return 'terminal';
  return 'focus';
}

function Hud() {
  const location = useLocation();
  const { backend } = useBackend();
  const health = useHealth();
  const { href } = useSessionContext();
  const version = health.data?.version ?? backend?.version ?? null;
  return (
    <nav className={styles.hud} aria-label="Destinations">
      <div className={styles.brand}>
        <span className={styles.brandMark} aria-hidden="true">
          V
        </span>
        <span className={styles.brandName}>Veasel</span>
        <span className={styles.brandTagline}>workshop</span>
      </div>
      <ul className={styles.navList}>
        {DESTINATIONS.map((destination) => (
          <li key={destination.path}>
            <Link
              to={href(destination.path)}
              className={`${styles.navLink}${location.pathname === destination.path ? ' active' : ''}`}
              title={destination.question}
              aria-current={location.pathname === destination.path ? 'page' : undefined}
            >
              <span className={styles.navIcon} aria-hidden="true">
                <PixelIcon name={destinationIcon(destination.path)} size={12} />
              </span>
              <span>{destination.label}</span>
              <NavCount path={destination.path} />
            </Link>
          </li>
        ))}
      </ul>
      <div className={styles.hudStatus}>
        <button
          type="button"
          className={styles.hudCommand}
          onClick={openCommandPalette}
          aria-haspopup="dialog"
          title="Open commands & session breadcrumbs (Ctrl+K)"
        >
          <span>Commands</span>
          <kbd className={styles.hudKbd}>Ctrl+K</kbd>
        </button>
        <p className={styles.version}>{version ? `veasel ${version}` : 'Veasel'}</p>
      </div>
    </nav>
  );
}

function RedirectTo({ path }: { path: string }) {
  const { href } = useSessionContext();
  return <Navigate to={href(path)} replace />;
}

function FocusOperationsSync() {
  useFocusOperations();
  return null;
}

function ShellFrame() {
  const location = useLocation();
  const navigate = useNavigate();
  const { href } = useSessionContext();
  const fleet = useOptionalFleetAttention();
  const queryClient = useContext(QueryClientContext);

  useEffect(() => {
    if (location.pathname !== '/focus') return;
    const currentThread = new URLSearchParams(location.search).get('thread');
    if (currentThread) saveLastFocusThreadId(currentThread);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key.toLowerCase() !== 'w') return;
      const altToggle = event.altKey && !event.ctrlKey && !event.metaKey;
      const chordToggle = (event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey;
      if (!altToggle && !chordToggle) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(target.closest('.xterm')))
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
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
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fleet.items, fleet.nextUrgentThread, href, location.pathname, location.search, navigate]);

  return (
    <div className={styles.shell} data-destination={location.pathname}>
      <a className={styles.skipLink} href="#main">
        Skip to content
      </a>
      <Hud />
      <div className={styles.main}>
        <main id="main" className={styles.content} tabIndex={-1}>
          <Routes>
            <Route path="/" element={<RedirectTo path={HOME_PATH} />} />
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
      </div>
      <CommandPalette />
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
