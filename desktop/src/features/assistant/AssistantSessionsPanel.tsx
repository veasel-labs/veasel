import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { AssistantSessionSummary } from '../../lib/api';
import { formatWhen } from '../../lib/format';
import { Button, ConfirmAction, Pagination, TextInput, usePagination } from '../../ui';
import styles from './assistant.module.css';

export interface AssistantSessionsPanelProps {
  sessions: readonly AssistantSessionSummary[];
  activeSessionId: string | undefined;
  onSelectSession: (id: string) => void;
  onNewChat: () => void | Promise<void>;
  onRenameSession?: (id: string, title: string) => void | Promise<void>;
  onDeleteSession?: (id: string) => void | Promise<void>;
  creating?: boolean;
  renaming?: boolean;
  deleting?: boolean;
  canRename?: boolean;
  canDelete?: boolean;
  compact?: boolean;
}

export function AssistantSessionsPanel({
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onRenameSession,
  onDeleteSession,
  creating = false,
  renaming = false,
  deleting = false,
  canRename = true,
  canDelete = true,
  compact = false,
}: AssistantSessionsPanelProps) {
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingId) {
      renameInputRef.current?.focus();
    }
  }, [editingId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [...sessions];
    return sessions.filter((item) => item.title.toLowerCase().includes(q) || item.id.toLowerCase().includes(q));
  }, [search, sessions]);

  const pagination = usePagination(filtered, compact ? 5 : 6, `assistant-chats:${search}:${sessions.length}`);

  const beginRename = (item: AssistantSessionSummary) => {
    setEditingId(item.id);
    setEditTitle(item.title || 'Untitled Chat');
  };

  const commitRename = async (event: FormEvent, id: string) => {
    event.preventDefault();
    const trimmed = editTitle.trim();
    if (!trimmed || !onRenameSession) {
      setEditingId(null);
      return;
    }
    await onRenameSession(id, trimmed);
    setEditingId(null);
  };

  return (
    <section
      className={compact ? `${styles.sessionsPanel} ${styles.sessionsPanelCompact}` : styles.sessionsPanel}
      aria-label="Assistant chats"
    >
      <div className={styles.sessionsHeader}>
        <span className={styles.sessionsTitle}>Chats ({sessions.length})</span>
        <Button size="sm" variant="secondary" busy={creating} busyLabel="Creating" onClick={() => void onNewChat()}>
          + New Chat
        </Button>
      </div>

      {sessions.length > 5 ? (
        <TextInput
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search chats..."
          aria-label="Search assistant chats"
        />
      ) : null}

      {filtered.length === 0 ? (
        <p className={styles.emptyHint}>No assistant chats match your search.</p>
      ) : (
        <>
          <ul className={styles.sessionsList}>
            {pagination.pageItems.map((item) => {
              const isActive = item.id === activeSessionId;
              const isEditing = editingId === item.id;
              return (
                <li key={item.id} className={styles.sessionRow} data-active={isActive ? 'true' : undefined}>
                  {isEditing ? (
                    <form className={styles.sessionRenameForm} onSubmit={(event) => void commitRename(event, item.id)}>
                      <input
                        ref={renameInputRef}
                        type="text"
                        className={styles.sessionRenameInput}
                        value={editTitle}
                        aria-label="Chat title"
                        onChange={(event) => setEditTitle(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.stopPropagation();
                            setEditingId(null);
                          }
                        }}
                      />
                      <Button type="submit" size="sm" variant="primary" busy={renaming}>
                        Save
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                        Cancel
                      </Button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={styles.sessionSelectBtn}
                        aria-current={isActive ? 'true' : undefined}
                        onClick={() => onSelectSession(item.id)}
                      >
                        <span className={styles.sessionSelectTitle}>{item.title || 'Untitled Chat'}</span>
                        <span className={styles.sessionSelectMeta}>
                          {item.message_count} msg{item.message_count === 1 ? '' : 's'}
                          {item.updated_at ? ` · ${formatWhen(item.updated_at)}` : ''}
                        </span>
                      </button>

                      <div className={styles.sessionRowActions}>
                        {canRename && onRenameSession ? (
                          <button
                            type="button"
                            className={styles.sessionActionBtn}
                            aria-label={`Rename ${item.title || item.id}`}
                            onClick={() => beginRename(item)}
                          >
                            Rename
                          </button>
                        ) : null}
                        {canDelete && onDeleteSession && sessions.length > 1 ? (
                          <ConfirmAction
                            size="sm"
                            label="Delete"
                            title={`Delete "${item.title || 'this chat'}"?`}
                            description="This permanently removes this assistant chat thread and its messages."
                            confirmLabel="Delete chat"
                            triggerVariant="ghost"
                            busy={deleting}
                            onConfirm={() => void onDeleteSession(item.id)}
                          />
                        ) : null}
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <Pagination pagination={pagination} label="Assistant chats" itemName="chat" itemNamePlural="chats" compact />
        </>
      )}
    </section>
  );
}
