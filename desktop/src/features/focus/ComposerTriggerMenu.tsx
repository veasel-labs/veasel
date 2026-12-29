import { useEffect, useRef } from 'react';
import type { ComposerSuggestionItem, ComposerTriggerKind } from './composerMentions';
import styles from './focus.module.css';

const CATEGORY_LABEL: Record<ComposerSuggestionItem['category'], string> = {
  file: 'File',
  project: 'Project',
  agent: 'Agent',
  thread: 'Session',
  command: 'Command',
  skill: 'Skill',
};

const TRIGGER_TITLE: Record<ComposerTriggerKind, string> = {
  '@': 'Reference file, project, agent, or session',
  '/': 'Slash commands',
  $: 'Installed skills',
};

export function ComposerTriggerMenu({
  open,
  trigger,
  query,
  items,
  totalCount,
  activeIndex,
  onHover,
  onSelect,
}: {
  open: boolean;
  trigger: ComposerTriggerKind | null;
  query: string;
  items: readonly ComposerSuggestionItem[];
  totalCount?: number;
  activeIndex: number;
  onHover: (index: number) => void;
  onSelect: (item: ComposerSuggestionItem) => void;
}) {
  const activeRef = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const node = activeRef.current;
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, open]);

  if (!open || !trigger) return null;

  return (
    <div className={styles.triggerMenu} role="region" aria-label={TRIGGER_TITLE[trigger]}>
      <div className={styles.triggerMenuHeader}>
        <span>
          {TRIGGER_TITLE[trigger]}
          {typeof totalCount === 'number' && totalCount > items.length
            ? ` (Showing ${items.length} of ${totalCount})`
            : items.length > 0
              ? ` (${items.length})`
              : ''}
        </span>
        <span className={styles.triggerMenuHint}>
          {query ? `${trigger}${query}` : '↑↓ select · Enter/Tab insert · Esc dismiss'}
        </span>
      </div>
      {items.length === 0 ? (
        <p className={styles.triggerMenuEmpty}>No matching items for {`${trigger}${query}`}</p>
      ) : (
        <ul className={styles.triggerMenuList} role="listbox" aria-label="Composer suggestions">
          {items.map((item, index) => {
            const selected = index === activeIndex;
            return (
              <li
                key={item.id}
                ref={selected ? activeRef : undefined}
                role="option"
                aria-selected={selected}
                className={styles.triggerMenuItem}
                data-selected={selected || undefined}
                onMouseEnter={() => onHover(index)}
                onMouseDown={(event) => {
                  // Keep focus inside #focus-composer when clicking an option.
                  event.preventDefault();
                  onSelect(item);
                }}
              >
                <span className={styles.triggerMenuBadge} data-category={item.category}>
                  {CATEGORY_LABEL[item.category]}
                </span>
                <span className={styles.triggerMenuLabel}>{item.label}</span>
                {item.detail ? <span className={styles.triggerMenuDetail}>{item.detail}</span> : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
