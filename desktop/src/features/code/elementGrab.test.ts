import { describe, expect, it, vi } from 'vitest';
import {
  buildCssSelector,
  captureElementSnapshot,
  formatGrabbedElementPrompt,
  OUTER_HTML_MAX_LEN,
  TEXT_SNIPPET_MAX_LEN,
} from './elementGrab';

describe('buildCssSelector', () => {
  it('prefers #id, then [data-testid], then [aria-label] with escaping', () => {
    const doc = document.implementation.createHTMLDocument('Selectors');

    const withId = doc.createElement('button');
    withId.id = 'checkout-submit';
    withId.setAttribute('data-testid', 'pay-now');
    withId.setAttribute('aria-label', 'Pay now');
    withId.className = 'btn primary';
    expect(buildCssSelector(withId)).toBe('button#checkout-submit');

    const withTestId = doc.createElement('button');
    withTestId.setAttribute('data-testid', 'save-"draft"');
    withTestId.setAttribute('aria-label', 'Save');
    withTestId.className = 'btn';
    expect(buildCssSelector(withTestId)).toBe('button[data-testid="save-\\"draft\\""]');

    const withAriaLabel = doc.createElement('button');
    withAriaLabel.setAttribute('aria-label', 'Save \\"Draft\\"');
    expect(buildCssSelector(withAriaLabel)).toBe('button[aria-label="Save \\\\\\"Draft\\\\\\""]');
  });

  it('builds a concise tag.class:nth-of-type(n) path across at most 4 ancestors and anchors on #id', () => {
    const doc = document.implementation.createHTMLDocument('Path');
    doc.body.innerHTML = `
      <main id="app">
        <section class="card summary">
          <ul class="items">
            <li class="row">First</li>
            <li class="row active">Second</li>
          </ul>
        </section>
      </main>
    `;
    const target = doc.querySelector('li.active')!;
    expect(buildCssSelector(target)).toBe('main#app > section.card.summary > ul.items > li.row.active:nth-of-type(2)');
    expect(doc.querySelector(buildCssSelector(target))).toBe(target);
  });

  it('caps ancestor traversal at 4 ancestors when no #id or [data-testid] anchor exists', () => {
    const doc = document.implementation.createHTMLDocument('Deep');
    let parent: Element = doc.body;
    for (let i = 1; i <= 7; i += 1) {
      const div = doc.createElement('div');
      div.className = `level-${i}`;
      parent.appendChild(div);
      parent = div;
    }
    const leaf = doc.createElement('span');
    leaf.className = 'badge';
    parent.appendChild(leaf);

    const selector = buildCssSelector(leaf);
    const parts = selector.split(' > ');
    // Target + up to 4 ancestors = 5 segments max.
    expect(parts).toHaveLength(5);
    expect(parts).toEqual(['div.level-4', 'div.level-5', 'div.level-6', 'div.level-7', 'span.badge']);
  });
});

describe('captureElementSnapshot', () => {
  it('captures ARIA metadata, bounding box, pageUrl, and strips script/style noise', () => {
    const doc = document.implementation.createHTMLDocument('Snapshot');
    doc.body.innerHTML = `
      <div id="checkout-card" class="panel primary" role="region" aria-labelledby="card-heading">
        <h2 id="card-heading">Order Summary</h2>
        <style>.panel { color: red; }</style>
        <script>window.__evil = true;</script>
        <noscript>Enable JS</noscript>
        <p>Total due: $49.00</p>
      </div>
    `;
    const card = doc.getElementById('checkout-card')!;
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
      x: 120.4,
      y: 84.6,
      width: 320.2,
      height: 180.8,
      top: 84.6,
      left: 120.4,
      right: 440.6,
      bottom: 265.4,
      toJSON: () => ({}),
    });

    const snapshot = captureElementSnapshot(card, 'http://127.0.0.1:5173/checkout');
    expect(snapshot).toMatchObject({
      tagName: 'div',
      id: 'checkout-card',
      className: 'panel primary',
      cssSelector: 'div#checkout-card',
      ariaRole: 'region',
      accessibleName: 'Order Summary',
      boundingBox: { x: 120, y: 85, width: 320, height: 181 },
      pageUrl: 'http://127.0.0.1:5173/checkout',
    });
    expect(snapshot.textSnippet).toBe('Order Summary Total due: $49.00');
    expect(snapshot.textSnippet).not.toContain('window.__evil');
    expect(snapshot.textSnippet).not.toContain('color: red');
    expect(snapshot.outerHtmlSnippet).not.toContain('<script');
    expect(snapshot.outerHtmlSnippet).not.toContain('<style');
    expect(snapshot.outerHtmlSnippet).not.toContain('<noscript');
  });

  it('resolves implicit ARIA role and associated label for form controls', () => {
    const doc = document.implementation.createHTMLDocument('Form');
    doc.body.innerHTML = `
      <label for="email-input">Work Email</label>
      <input id="email-input" type="email" placeholder="you@company.com" />
    `;
    const input = doc.getElementById('email-input')!;
    const snapshot = captureElementSnapshot(input);
    expect(snapshot.ariaRole).toBe('textbox');
    expect(snapshot.accessibleName).toBe('Work Email');
    expect(snapshot.pageUrl).toBe(doc.location?.href ?? null);
  });

  it('truncates textSnippet to 160 chars and outerHtmlSnippet to 400 chars cleanly', () => {
    const doc = document.implementation.createHTMLDocument('Long');
    const longParagraph = 'word '.repeat(80).trim();
    const el = doc.createElement('section');
    el.setAttribute('data-long', 'x'.repeat(250));
    el.textContent = longParagraph;

    const snapshot = captureElementSnapshot(el);
    expect(snapshot.textSnippet.length).toBeLessThanOrEqual(TEXT_SNIPPET_MAX_LEN);
    expect(snapshot.textSnippet.endsWith('...')).toBe(true);
    expect(snapshot.outerHtmlSnippet.length).toBeLessThanOrEqual(OUTER_HTML_MAX_LEN);
    expect(snapshot.outerHtmlSnippet.endsWith('...')).toBe(true);
  });
});

describe('formatGrabbedElementPrompt', () => {
  it('formats structured prompt with URL, selector, ARIA, bounds, outerHTML, and user note without em/en-dashes', () => {
    const prompt = formatGrabbedElementPrompt(
      {
        tagName: 'button',
        id: 'submit-btn',
        className: 'btn primary',
        cssSelector: 'button#submit-btn',
        ariaRole: 'button',
        accessibleName: 'Complete Purchase',
        textSnippet: 'Complete Purchase',
        outerHtmlSnippet: '<button id="submit-btn" class="btn primary">Complete Purchase</button>',
        boundingBox: { x: 420, y: 610, width: 180, height: 44 },
        pageUrl: 'http://localhost:5173/checkout',
      },
      'Make this button high-contrast and add a loading spinner',
    );

    expect(prompt).toContain('[Preview Element: `button#submit-btn`]');
    expect(prompt).toContain('URL: http://localhost:5173/checkout');
    expect(prompt).toContain('Tag: <button>');
    expect(prompt).toContain('ARIA: role=button, name="Complete Purchase"');
    expect(prompt).toContain('Bounds: 180×44 @ (420, 610)');
    expect(prompt).toContain('Text: "Complete Purchase"');
    expect(prompt).toContain('```html\n<button id="submit-btn" class="btn primary">Complete Purchase</button>\n```');
    expect(prompt).toContain('Instruction: Make this button high-contrast and add a loading spinner');
    expect(prompt).not.toMatch(/[\u2013\u2014]/);
  });

  it('omits optional fields cleanly when absent', () => {
    const prompt = formatGrabbedElementPrompt({
      tagName: 'div',
      id: null,
      className: '',
      cssSelector: 'div.spacer',
      ariaRole: null,
      accessibleName: null,
      textSnippet: '',
      outerHtmlSnippet: '<div class="spacer"></div>',
      boundingBox: { x: 0, y: 0, width: 320, height: 16 },
      pageUrl: null,
    });

    expect(prompt).not.toContain('URL:');
    expect(prompt).not.toContain('ARIA:');
    expect(prompt).not.toContain('Text:');
    expect(prompt).not.toContain('Instruction:');
    expect(prompt).toContain('Bounds: 320×16 @ (0, 0)');
  });
});
