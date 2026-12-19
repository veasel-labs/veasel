import { useMemo, useRef } from 'react';
import { Markdown } from './Markdown';
import styles from './focus.module.css';

interface HeadingItem {
  id: string;
  level: number;
  text: string;
}

export interface MarkdownMetrics {
  headings: HeadingItem[];
  readingMinutes: number;
  checklistTotal: number;
  checklistDone: number;
}

export function analyzeMarkdownDocument(source: string): MarkdownMetrics {
  const lines = source.split('\n');
  const headings: HeadingItem[] = [];
  let inFence = false;
  let checklistTotal = 0;
  let checklistDone = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const hMatch = /^(#{1,3})\s+(.+?)\s*#*$/.exec(line);
    if (hMatch) {
      const level = hMatch[1]?.length ?? 1;
      const text = (hMatch[2] ?? '').trim();
      const slug = text
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-');
      headings.push({ id: `${slug || 'heading'}-${i}`, level, text });
    }
    const taskMatch = /^\s*[-*+]\s+\[([ xX])\]\s+/.exec(line);
    if (taskMatch) {
      checklistTotal += 1;
      if (taskMatch[1]?.toLowerCase() === 'x') checklistDone += 1;
    }
  }

  const words = source.trim() ? source.trim().split(/\s+/).length : 0;
  const readingMinutes = Math.max(1, Math.ceil(words / 220));
  return { headings, readingMinutes, checklistTotal, checklistDone };
}

export function MarkdownPreviewCard({ path, source }: { path: string; source: string }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const metrics = useMemo(() => analyzeMarkdownDocument(source), [source]);

  const jumpToHeading = (headingText: string) => {
    const root = bodyRef.current;
    if (!root) return;
    const els = Array.from(root.querySelectorAll('h1, h2, h3'));
    const target = els.find((el) => el.textContent?.trim() === headingText);
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className={styles.mdPreviewCard} role="region" aria-label={`Markdown preview for ${path}`}>
      <div className={styles.mdPreviewHeader}>
        <span className={styles.mdPreviewPath}>{path}</span>
        <div className={styles.mdPreviewMeta}>
          <span className={styles.mdMetaPill}>{metrics.readingMinutes} min read</span>
          {metrics.checklistTotal > 0 ? (
            <span className={styles.mdMetaPill}>
              {metrics.checklistDone}/{metrics.checklistTotal} tasks
            </span>
          ) : null}
        </div>
      </div>
      <div className={styles.mdPreviewLayout}>
        {metrics.headings.length > 0 ? (
          <aside className={styles.mdOutline} aria-label="Document outline">
            <span className={styles.mdOutlineTitle}>Outline</span>
            <ul className={styles.mdOutlineList}>
              {metrics.headings.map((h) => (
                <li key={h.id} data-level={h.level}>
                  <button type="button" className={styles.mdOutlineLink} onClick={() => jumpToHeading(h.text)}>
                    {h.text}
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        ) : null}
        <div ref={bodyRef} className={styles.mdPreviewBody}>
          <Markdown source={source} />
        </div>
      </div>
    </div>
  );
}
