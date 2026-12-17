import { useEffect } from 'react';
import { Link } from 'react-router';
import { DIORAMA_SCENES, type DioramaSceneId } from './dioramaConfig';
import styles from './worldDiorama.module.css';

export interface DioramaHotbarProps {
  scene: DioramaSceneId;
  tableViewOpen: boolean;
  suspended?: boolean;
  focusHref: string;
  codeHref: string;
  missionHref: string;
  newSessionHref: string;
  onSelectScene: (scene: DioramaSceneId) => void;
  onToggleTableView: () => void;
  onNavigate: (to: string) => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function DioramaHotbar({
  scene,
  tableViewOpen,
  suspended = false,
  focusHref,
  codeHref,
  missionHref,
  newSessionHref,
  onSelectScene,
  onToggleTableView,
  onNavigate,
}: DioramaHotbarProps) {
  useEffect(() => {
    if (suspended) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      const key = event.key.toLowerCase();
      if (key === '0') {
        event.preventDefault();
        onSelectScene('open-world');
      } else if (key === '1') {
        event.preventDefault();
        onSelectScene('village');
      } else if (key === '2') {
        event.preventDefault();
        onSelectScene('studio');
      } else if (key === '3') {
        event.preventDefault();
        onSelectScene('forge');
      } else if (key === '4') {
        event.preventDefault();
        onSelectScene('creative-studio');
      } else if (key === 'f') {
        event.preventDefault();
        onNavigate(focusHref);
      } else if (key === 'c') {
        event.preventDefault();
        onNavigate(codeHref);
      } else if (key === 'm') {
        event.preventDefault();
        onNavigate(missionHref);
      } else if (key === 'n') {
        event.preventDefault();
        onNavigate(newSessionHref);
      } else if (key === 't') {
        event.preventDefault();
        onToggleTableView();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [suspended, onSelectScene, onNavigate, onToggleTableView, focusHref, codeHref, missionHref, newSessionHref]);

  return (
    <nav className={styles.hotbar} aria-label="World quick-action hotbar">
      <div className={styles.hotbarGroup} role="group" aria-label="Scene shortcuts">
        {DIORAMA_SCENES.map((item) => {
          const active = scene === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={styles.hotbarSlot}
              data-active={active || undefined}
              aria-pressed={active}
              onClick={() => onSelectScene(item.id)}
              title={`${item.label} (${item.shortcut})`}
            >
              <kbd className={styles.hotbarKey}>{item.shortcut}</kbd>
              <span className={styles.hotbarLabel}>{item.shortLabel}</span>
            </button>
          );
        })}
      </div>

      <span className={styles.hotbarDivider} aria-hidden="true" />

      <div className={styles.hotbarGroup} role="group" aria-label="Workspace actions">
        <Link className={styles.hotbarSlot} to={focusHref} title="Open Focus (F)">
          <kbd className={styles.hotbarKey}>F</kbd>
          <span className={styles.hotbarLabel}>Focus</span>
        </Link>
        <Link className={styles.hotbarSlot} to={codeHref} title="Open Code (C)">
          <kbd className={styles.hotbarKey}>C</kbd>
          <span className={styles.hotbarLabel}>Code</span>
        </Link>
        <Link className={styles.hotbarSlot} to={missionHref} title="Open Mission Control (M)">
          <kbd className={styles.hotbarKey}>M</kbd>
          <span className={styles.hotbarLabel}>Mission</span>
        </Link>
        <Link
          className={`${styles.hotbarSlot} ${styles.hotbarSlotAccent}`}
          to={newSessionHref}
          title="Start New Agent Session (N)"
        >
          <kbd className={styles.hotbarKey}>N</kbd>
          <span className={styles.hotbarLabel}>New Agent</span>
        </Link>
      </div>

      <span className={styles.hotbarDivider} aria-hidden="true" />

      <button
        type="button"
        className={styles.hotbarSlot}
        data-active={tableViewOpen || undefined}
        aria-pressed={tableViewOpen}
        onClick={onToggleTableView}
        title="Toggle accessible table view (T)"
      >
        <kbd className={styles.hotbarKey}>T</kbd>
        <span className={styles.hotbarLabel}>{tableViewOpen ? 'Diorama' : 'Table'}</span>
      </button>
    </nav>
  );
}
