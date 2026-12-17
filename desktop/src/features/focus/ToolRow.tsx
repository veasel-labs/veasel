import { useState } from 'react';
import { PixelIcon } from '../../ui';
import { TOOL_ICON, TOOL_VERB, TOOL_VERB_ACTIVE } from './labels';
import { formatDuration, type ToolItem, type ToolState } from './timeline';
import styles from './focus.module.css';

const STATE_NOTE: Record<ToolState, string> = {
  running: 'running',
  'awaiting-approval': 'waiting for you',
  ok: 'ok',
  failed: 'failed',
  denied: 'denied',
  cancelled: 'stopped',
};

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function field(input: unknown, key: string): unknown {
  return typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[key] : undefined;
}

function targetPath(input: unknown): { label: string; value: string } | null {
  for (const [key, label] of [
    ['file_path', 'File'],
    ['notebook_path', 'Notebook'],
    ['path', 'Path'],
  ] as const) {
    const value = text(field(input, key));
    if (value) return { label, value };
  }
  return null;
}

/** A before/after pair from an edit call, as removed and added lines. */
function EditPreview({ before, after }: { before: string; after: string }) {
  return (
    <pre className={styles.diffPreview} aria-label="Change preview">
      {before.split('\n').map((line, index) => (
        <span key={`r${index}`} data-change="removed">
          {`- ${line}\n`}
        </span>
      ))}
      {after.split('\n').map((line, index) => (
        <span key={`a${index}`} data-change="added">
          {`+ ${line}\n`}
        </span>
      ))}
    </pre>
  );
}

/** A unified diff as the provider produced it, coloured by line. */
function DiffText({ path, diff }: { path: string; diff: string }) {
  return (
    <figure className={styles.diffFile}>
      <figcaption>{path}</figcaption>
      {diff ? (
        <pre className={styles.diffPreview} aria-label={`Changes to ${path}`}>
          {diff.split('\n').map((line, index) => (
            <span
              key={index}
              data-change={
                line.startsWith('+') && !line.startsWith('+++')
                  ? 'added'
                  : line.startsWith('-') && !line.startsWith('---')
                    ? 'removed'
                    : undefined
              }
            >
              {`${line}\n`}
            </span>
          ))}
        </pre>
      ) : null}
    </figure>
  );
}

function changeList(input: unknown): Array<{ path: string; diff: string }> {
  const changes = field(input, 'changes');
  if (!Array.isArray(changes)) return [];
  return changes.flatMap((entry) => {
    const path = text(field(entry, 'path'));
    return path ? [{ path, diff: text(field(entry, 'diff')) ?? '' }] : [];
  });
}

export function ToolDetail({ item }: { item: ToolItem }) {
  const command = text(field(item.input, 'command'));
  const reason = text(field(item.input, 'reason'));
  const target = targetPath(item.input);
  const before = text(field(item.input, 'old_string'));
  const after = text(field(item.input, 'new_string'));
  const content = text(field(item.input, 'content'));
  const changes = changeList(item.input);
  const known = command !== null || (before !== null && after !== null) || content !== null || changes.length > 0;
  return (
    <div className={styles.toolDetail}>
      {reason ? <p className={styles.toolReason}>{reason}</p> : null}
      {target ? (
        <p className={styles.toolPath} aria-label={`${target.label} path`}>
          <span>{target.label}</span>
          <code>{target.value}</code>
        </p>
      ) : null}
      {command ? <pre className={styles.toolCode}>{command}</pre> : null}
      {changes.map((change) => (
        <DiffText key={change.path} path={change.path} diff={change.diff} />
      ))}
      {before !== null && after !== null ? <EditPreview before={before} after={after} /> : null}
      {content ? <EditPreview before="" after={content} /> : null}
      {!known && item.input !== undefined && item.input !== null ? (
        <pre className={styles.toolCode}>{JSON.stringify(item.input, null, 2)}</pre>
      ) : null}
      {item.output ? (
        <pre className={styles.toolOutput} data-state={item.state}>
          {item.output}
        </pre>
      ) : null}
      {item.truncated ? <p className={styles.toolNote}>Output shortened. The middle was left out.</p> : null}
      {item.children.length > 0 ? (
        <ul className={styles.toolChildren}>
          {item.children.map((child) => (
            <li key={child.key}>
              <ToolRow item={child} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ToolRow({ item }: { item: ToolItem }) {
  const [open, setOpen] = useState(false);
  const active = item.state === 'running' || item.state === 'awaiting-approval';
  const verb = active ? TOOL_VERB_ACTIVE[item.toolKind] : TOOL_VERB[item.toolKind];
  const note = STATE_NOTE[item.state];
  const steps = item.children.length;
  const durationLabel =
    item.durationMs !== undefined && item.durationMs !== null ? formatDuration(item.durationMs) : '';
  const commandSnippet = text(field(item.input, 'command'));
  const target = targetPath(item.input);
  const inlinePreview =
    commandSnippet && commandSnippet !== item.title
      ? commandSnippet
      : target && target.value !== item.title
        ? target.value
        : null;

  return (
    <div className={styles.tool} data-state={item.state}>
      <button type="button" className={styles.toolHead} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className={styles.toolIcon}>
          <PixelIcon name={TOOL_ICON[item.toolKind]} size={12} />
        </span>
        <span className={styles.toolVerb}>{verb}</span>
        <span className={styles.toolTitle}>{item.title}</span>
        {inlinePreview ? <span className={styles.toolMonoPreview}>{inlinePreview}</span> : null}
        {steps > 0 ? <span className={styles.toolChildBadge}>{steps === 1 ? '1 step' : `${steps} steps`}</span> : null}
        {durationLabel ? <span className={styles.toolDurationBadge}>{durationLabel}</span> : null}
        {note ? (
          <span className={styles.toolStatusPill} data-state={item.state}>
            {note}
          </span>
        ) : null}
        {item.state === 'running' ? <span className={styles.spinner} aria-label="In progress" /> : null}
      </button>
      {open ? <ToolDetail item={item} /> : null}
    </div>
  );
}
