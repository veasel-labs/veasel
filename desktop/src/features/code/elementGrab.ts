export interface ElementBoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface GrabbedElementSnapshot {
  readonly tagName: string;
  readonly id: string | null;
  readonly className: string;
  readonly cssSelector: string;
  readonly ariaRole: string | null;
  readonly accessibleName: string | null;
  readonly textSnippet: string;
  readonly outerHtmlSnippet: string;
  readonly boundingBox: ElementBoundingBox;
  readonly pageUrl: string | null;
}

export const TEXT_SNIPPET_MAX_LEN = 160;
export const OUTER_HTML_MAX_LEN = 400;
const MAX_SELECTOR_ANCESTORS = 4;
const NOISE_TAGS = new Set(['script', 'style', 'noscript', 'template']);

const IMPLICIT_ROLE_BY_TAG: Readonly<Record<string, string>> = {
  button: 'button',
  dialog: 'dialog',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  li: 'listitem',
  main: 'main',
  nav: 'navigation',
  ol: 'list',
  select: 'combobox',
  table: 'table',
  textarea: 'textbox',
  ul: 'list',
};

const NAME_FROM_CONTENT_TAGS = new Set(['a', 'button', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'option', 'summary']);

function escapeCssAttribute(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function escapeCssIdent(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/^([0-9])/, '\\3$1 ').replace(/([^a-zA-Z0-9_-])/g, '\\$1');
}

function truncateCleanly(value: string, maxLen: number): string {
  if (value.length <= maxLen) return value;
  if (maxLen <= 3) return value.slice(0, maxLen);
  return `${value.slice(0, maxLen - 3).trimEnd()}...`;
}

function normalizeWhitespace(value: string | null | undefined): string {
  if (!value) return '';
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Builds a deterministic, readable CSS selector for a DOM element.
 * Prefers `#id`, `[data-testid=...]`, and `[aria-label=...]`, falling back to
 * a concise `tag.class:nth-of-type(n)` path across at most 4 ancestors.
 */
export function buildCssSelector(element: Element): string {
  const segments: string[] = [];
  let current: Element | null = element;

  for (let depth = 0; current && depth <= MAX_SELECTOR_ANCESTORS; depth += 1) {
    const tag = current.tagName.toLowerCase();
    if (depth > 0 && (tag === 'html' || tag === 'body')) {
      break;
    }

    const id = current.id?.trim();
    if (id) {
      segments.unshift(`${tag}#${escapeCssIdent(id)}`);
      break;
    }

    const testId = current.getAttribute('data-testid')?.trim();
    if (testId) {
      segments.unshift(`${tag}[data-testid="${escapeCssAttribute(testId)}"]`);
      break;
    }

    if (depth === 0) {
      const ariaLabel = current.getAttribute('aria-label')?.trim();
      if (ariaLabel) {
        segments.unshift(`${tag}[aria-label="${escapeCssAttribute(ariaLabel)}"]`);
        break;
      }
    }

    const classes = Array.from(current.classList ?? [])
      .map((cls) => cls.trim())
      .filter(Boolean)
      .slice(0, 3)
      .map(escapeCssIdent);

    let segment = classes.length > 0 ? `${tag}.${classes.join('.')}` : tag;

    const parent: HTMLElement | null = current.parentElement;
    if (parent) {
      let sameTagCount = 0;
      let index = 0;
      const children = parent.children;
      for (let i = 0; i < children.length; i += 1) {
        const sibling = children[i];
        if (sibling && sibling.tagName === current.tagName) {
          sameTagCount += 1;
          if (sibling === current) {
            index = sameTagCount;
          }
        }
      }
      if (sameTagCount > 1 && index > 0) {
        segment += `:nth-of-type(${index})`;
      }
    }

    segments.unshift(segment);
    current = parent;
  }

  return segments.join(' > ');
}

function resolveAriaRole(element: Element): string | null {
  const explicitRole = element.getAttribute('role')?.trim().split(/\s+/)[0];
  if (explicitRole) {
    return explicitRole;
  }

  const tag = element.tagName.toLowerCase();
  if (tag === 'a') {
    return element.hasAttribute('href') ? 'link' : null;
  }
  if (tag === 'img') {
    const alt = element.getAttribute('alt');
    return alt !== null && alt !== '' ? 'img' : null;
  }
  if (tag === 'input') {
    const type = (element.getAttribute('type') ?? 'text').trim().toLowerCase();
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
    if (type === 'search') return 'searchbox';
    if (type === 'hidden') return null;
    return 'textbox';
  }
  return IMPLICIT_ROLE_BY_TAG[tag] ?? null;
}

function resolveAccessibleName(element: Element, cleanText: string): string | null {
  const ariaLabel = normalizeWhitespace(element.getAttribute('aria-label'));
  if (ariaLabel) {
    return truncateCleanly(ariaLabel, TEXT_SNIPPET_MAX_LEN);
  }

  const labelledBy = normalizeWhitespace(element.getAttribute('aria-labelledby'));
  if (labelledBy && element.ownerDocument) {
    const parts: string[] = [];
    for (const refId of labelledBy.split(' ')) {
      if (!refId) continue;
      const refEl = element.ownerDocument.getElementById(refId);
      const refText = normalizeWhitespace(refEl?.textContent);
      if (refText) parts.push(refText);
    }
    if (parts.length > 0) {
      return truncateCleanly(parts.join(' '), TEXT_SNIPPET_MAX_LEN);
    }
  }

  const tag = element.tagName.toLowerCase();
  if (tag === 'img' || tag === 'area' || tag === 'input') {
    const alt = normalizeWhitespace(element.getAttribute('alt'));
    if (alt) {
      return truncateCleanly(alt, TEXT_SNIPPET_MAX_LEN);
    }
  }

  if (tag === 'input' || tag === 'select' || tag === 'textarea') {
    const id = element.id?.trim();
    if (id && element.ownerDocument) {
      const labels = element.ownerDocument.querySelectorAll('label[for]');
      for (let i = 0; i < labels.length; i += 1) {
        const label = labels[i];
        if (label?.getAttribute('for') === id) {
          const labelText = normalizeWhitespace(label.textContent);
          if (labelText) {
            return truncateCleanly(labelText, TEXT_SNIPPET_MAX_LEN);
          }
        }
      }
    }
    const wrappingLabel = element.closest('label');
    if (wrappingLabel) {
      const clone = wrappingLabel.cloneNode(true) as Element;
      clone.querySelectorAll('input, select, textarea, script, style').forEach((node) => node.remove());
      const labelText = normalizeWhitespace(clone.textContent);
      if (labelText) {
        return truncateCleanly(labelText, TEXT_SNIPPET_MAX_LEN);
      }
    }
  }

  const title = normalizeWhitespace(element.getAttribute('title'));
  if (title) {
    return truncateCleanly(title, TEXT_SNIPPET_MAX_LEN);
  }

  const placeholder = normalizeWhitespace(element.getAttribute('placeholder'));
  if (placeholder) {
    return truncateCleanly(placeholder, TEXT_SNIPPET_MAX_LEN);
  }

  if (cleanText && (NAME_FROM_CONTENT_TAGS.has(tag) || element.hasAttribute('role'))) {
    return truncateCleanly(cleanText, TEXT_SNIPPET_MAX_LEN);
  }

  return null;
}

function extractCleanContent(element: Element): { textSnippet: string; outerHtmlSnippet: string } {
  const tag = element.tagName.toLowerCase();
  if (NOISE_TAGS.has(tag)) {
    return {
      textSnippet: '',
      outerHtmlSnippet: `<${tag}></${tag}>`,
    };
  }

  const clone = element.cloneNode(true) as Element;
  clone.querySelectorAll('script, style, noscript, template').forEach((node) => node.remove());

  const cleanText = normalizeWhitespace(clone.textContent);
  const cleanHtml = normalizeWhitespace(clone.outerHTML);

  return {
    textSnippet: truncateCleanly(cleanText, TEXT_SNIPPET_MAX_LEN),
    outerHtmlSnippet: truncateCleanly(cleanHtml, OUTER_HTML_MAX_LEN),
  };
}

function readBoundingBox(element: Element): ElementBoundingBox {
  const rect = element.getBoundingClientRect();
  const rawX = Number.isFinite(rect.x) ? rect.x : rect.left;
  const rawY = Number.isFinite(rect.y) ? rect.y : rect.top;
  return {
    x: Number.isFinite(rawX) ? Math.round(rawX) : 0,
    y: Number.isFinite(rawY) ? Math.round(rawY) : 0,
    width: Number.isFinite(rect.width) ? Math.round(rect.width) : 0,
    height: Number.isFinite(rect.height) ? Math.round(rect.height) : 0,
  };
}

/**
 * Captures a sanitized, compact snapshot of a DOM element for agent prompts.
 * Strips `<script>`, `<style>`, `<noscript>`, and `<template>` noise and
 * truncates text to 160 chars and outerHTML to 400 chars.
 */
export function captureElementSnapshot(element: Element, pageUrl?: string): GrabbedElementSnapshot {
  const tagName = element.tagName.toLowerCase();
  const id = element.id?.trim() || null;
  const className = Array.from(element.classList ?? [])
    .map((cls) => cls.trim())
    .filter(Boolean)
    .join(' ');
  const cssSelector = buildCssSelector(element);
  const { textSnippet, outerHtmlSnippet } = extractCleanContent(element);
  const ariaRole = resolveAriaRole(element);
  const accessibleName = resolveAccessibleName(element, textSnippet);
  const boundingBox = readBoundingBox(element);

  const docUrl = element.ownerDocument?.location?.href;
  const resolvedPageUrl = pageUrl?.trim() || (docUrl && docUrl !== 'about:blank' ? docUrl.trim() : null);

  return {
    tagName,
    id,
    className,
    cssSelector,
    ariaRole,
    accessibleName,
    textSnippet,
    outerHtmlSnippet,
    boundingBox,
    pageUrl: resolvedPageUrl,
  };
}

/**
 * Formats a captured element snapshot and optional user instruction into
 * a structured prompt suitable for the Focus composer.
 */
export function formatGrabbedElementPrompt(snapshot: GrabbedElementSnapshot, userNote?: string): string {
  const selector = snapshot.cssSelector.trim() || snapshot.tagName.toLowerCase();
  const lines: string[] = [`[Preview Element: \`${selector}\`]`];

  if (snapshot.pageUrl) {
    lines.push(`URL: ${snapshot.pageUrl}`);
  }

  lines.push(`Tag: <${snapshot.tagName.toLowerCase()}>`);

  if (snapshot.ariaRole || snapshot.accessibleName) {
    const ariaParts: string[] = [];
    if (snapshot.ariaRole) ariaParts.push(`role=${snapshot.ariaRole}`);
    if (snapshot.accessibleName) ariaParts.push(`name="${snapshot.accessibleName}"`);
    lines.push(`ARIA: ${ariaParts.join(', ')}`);
  }

  const { x, y, width, height } = snapshot.boundingBox;
  lines.push(`Bounds: ${Math.round(width)}×${Math.round(height)} @ (${Math.round(x)}, ${Math.round(y)})`);

  if (snapshot.textSnippet) {
    lines.push(`Text: "${snapshot.textSnippet}"`);
  }

  if (snapshot.outerHtmlSnippet) {
    lines.push('HTML:');
    lines.push('```html');
    lines.push(snapshot.outerHtmlSnippet);
    lines.push('```');
  }

  const cleanNote = userNote?.trim();
  if (cleanNote) {
    lines.push(`Instruction: ${cleanNote}`);
  }

  return lines.join('\n');
}
