import { useEffect, useState, type RefObject } from 'react';
import styles from './focus.module.css';

interface SelectionState {
  text: string;
  turnNumber: number;
  top: number;
  left: number;
}

export function AssistantSelectionToolbar({
  containerRef,
  onCite,
  onAskSideChat,
}: {
  containerRef: RefObject<HTMLElement | null>;
  onCite: (text: string, turnNumber: number) => void;
  onAskSideChat: (text: string, turnNumber: number) => void;
}) {
  const [selection, setSelection] = useState<SelectionState | null>(null);

  useEffect(() => {
    const syncSelection = () => {
      const container = containerRef.current;
      const sel = typeof window !== 'undefined' ? window.getSelection() : null;
      if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        setSelection(null);
        return;
      }
      const rawText = sel.toString().trim();
      if (rawText.length < 3) {
        setSelection(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const anchorEl =
        range.commonAncestorContainer instanceof Element
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement;
      const assistantEl = anchorEl?.closest?.('[data-assistant-turn]');
      if (!assistantEl || !container.contains(assistantEl)) {
        setSelection(null);
        return;
      }
      const turnAttr = assistantEl.getAttribute('data-assistant-turn');
      const turnNumber = turnAttr ? Number.parseInt(turnAttr, 10) || 1 : 1;
      const rect = range.getBoundingClientRect();
      const hostRect = container.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        setSelection(null);
        return;
      }
      setSelection({
        text: rawText.slice(0, 800),
        turnNumber,
        top: Math.max(8, rect.top - hostRect.top + container.scrollTop - 38),
        left: Math.max(12, Math.min(hostRect.width - 240, rect.left - hostRect.left)),
      });
    };

    document.addEventListener('selectionchange', syncSelection);
    return () => document.removeEventListener('selectionchange', syncSelection);
  }, [containerRef]);

  if (!selection) return null;

  return (
    <div
      className={styles.selectionToolbar}
      role="toolbar"
      aria-label="Assistant selection actions"
      style={{ top: `${selection.top}px`, left: `${selection.left}px` }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        type="button"
        className={styles.selectionToolbarBtn}
        onClick={() => {
          onCite(selection.text, selection.turnNumber);
          window.getSelection()?.removeAllRanges();
          setSelection(null);
        }}
      >
        Cite in composer
      </button>
      <button
        type="button"
        className={styles.selectionToolbarBtn}
        onClick={() => {
          onAskSideChat(selection.text, selection.turnNumber);
          window.getSelection()?.removeAllRanges();
          setSelection(null);
        }}
      >
        Ask in Side Chat
      </button>
    </div>
  );
}
