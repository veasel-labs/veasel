import { useEffect, useRef, type KeyboardEvent } from 'react';
import { Button, PixelIcon } from '../../ui';
import { formatThreadFindCount } from './threadFind';
import styles from './focus.module.css';

export interface ThreadFindBarProps {
  readonly open: boolean;
  readonly query: string;
  readonly matchCount: number;
  readonly activeIndex: number;
  readonly focusRequestId: number;
  readonly filterOnly: boolean;
  readonly onQueryChange: (query: string) => void;
  readonly onToggleFilter: () => void;
  readonly onNext: () => void;
  readonly onPrevious: () => void;
  readonly onClose: () => void;
}

export function ThreadFindBar({
  open,
  query,
  matchCount,
  activeIndex,
  focusRequestId,
  filterOnly,
  onQueryChange,
  onToggleFilter,
  onNext,
  onPrevious,
  onClose,
}: ThreadFindBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusRequestId, open]);

  useEffect(() => {
    if (!open) return;
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing || event.key !== 'Escape') return;
      if (wrapRef.current && document.activeElement && wrapRef.current.contains(document.activeElement)) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onWindowKeyDown, true);
    return () => window.removeEventListener('keydown', onWindowKeyDown, true);
  }, [onClose, open]);

  if (!open) return null;

  const hasQuery = query.trim().length > 0;
  const noResults = hasQuery && matchCount === 0;
  const label = hasQuery ? formatThreadFindCount(activeIndex, matchCount) : '';
  const navigationDisabled = matchCount === 0;

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) onPrevious();
      else onNext();
    }
  };

  return (
    <div ref={wrapRef} className={styles.findBarWrap} data-thread-find-bar>
      <div className={styles.findBar} role="search" aria-label="Find in conversation">
        <span className={styles.findIcon} aria-hidden="true">
          <PixelIcon name="search" size={12} />
        </span>
        <input
          ref={inputRef}
          type="search"
          className={styles.findInput}
          value={query}
          aria-label="Find in conversation"
          placeholder="Find in conversation…"
          maxLength={200}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={onInputKeyDown}
        />
        <span className={styles.findCount} data-empty={noResults || undefined} aria-live="polite">
          {label}
        </span>
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={filterOnly}
          disabled={!hasQuery}
          onClick={onToggleFilter}
          title="Filter timeline to matching turns"
        >
          Filter
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Previous match"
          disabled={navigationDisabled}
          onClick={onPrevious}
          title="Previous match (Shift+Enter)"
        >
          <span aria-hidden="true">↑</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Next match"
          disabled={navigationDisabled}
          onClick={onNext}
          title="Next match (Enter)"
        >
          <span aria-hidden="true">↓</span>
        </Button>
        <Button variant="ghost" size="sm" aria-label="Close find" onClick={onClose} title="Close (Esc)">
          <PixelIcon name="cross" size={12} />
        </Button>
      </div>
    </div>
  );
}
