import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import katex from 'katex';
import { renderSection, renderAll, renderLimitations, inlineMd, escapeHtml, type MethodsData } from './render';
import { ensureMethodsButton, initMethods } from './methods';

const data: MethodsData = JSON.parse(readFileSync(new URL('../../../public/data/methods.json', import.meta.url), 'utf8'));

describe('render', () => {
  it('has the 7 expected sections', () => {
    expect(data.sections.map((s) => s.id)).toEqual(['wl', 'zg', 'crest', 'flood', 'exposure', 'validation', 'limitations']);
  });
  it('every section renders all latex, params, assumptions, limitations, refs', () => {
    for (const s of data.sections) {
      const html = renderSection(s, data.refs);
      for (const l of s.latex) expect(html).toContain(katex.renderToString(l, { displayMode: true, throwOnError: false }));
      for (const p of s.params) {
        expect(html).toContain(escapeHtml(p.symbol));
        expect(html).toContain(inlineMd(p.desc));
        expect(html).toContain(inlineMd(p.default));
      }
      for (const a of s.assumptions) expect(html).toContain(inlineMd(a));
      for (const a of s.limitations) expect(html).toContain(inlineMd(a));
      for (const k of s.refs) {
        const r = data.refs[k];
        expect(html).toContain(`data-ref="${k}"`);
        if (r.doi) expect(html).toContain(`https://doi.org/${r.doi}`);
        else expect(html).toContain('DOI: belum dicek');
      }
    }
  });
  it('renderAll has every section; limitations route only limitations', () => {
    const all = renderAll(data);
    for (const s of data.sections) expect(all).toContain(`data-section="${s.id}"`);
    const lim = renderLimitations(data);
    expect(lim).toContain('data-section="limitations"');
    expect(lim).not.toContain('data-section="wl"');
    expect(lim).not.toContain('mt-params');
  });
  it('escapes html and renders minimal markdown', () => {
    expect(inlineMd('<b>`x`</b> **y**')).toBe('&lt;b&gt;<code>x</code>&lt;/b&gt; <strong>y</strong>');
  });
});

function fakeEl(id: string) {
  const children: any[] = [];
  return {
    children,
    getAttribute: (n: string) => (n === 'data-methods' ? id : null),
    querySelector: () => children.find((c) => c.className === 'mt-btn') ?? null,
    appendChild: (c: any) => children.push(c),
    ownerDocument: { createElement: () => ({ className: '', attrs: {} as Record<string, string>, setAttribute(n: string, v: string) { this.attrs[n] = v; }, addEventListener() {} }) },
  };
}

describe('buttons', () => {
  it('adds exactly one button, idempotent', () => {
    const el = fakeEl('wl');
    expect(ensureMethodsButton(el)).toBe(true);
    expect(ensureMethodsButton(el)).toBe(false);
    expect(el.children.length).toBe(1);
    expect(el.children[0].textContent).toBe('Metode');
    expect(el.children[0].attrs['aria-label']).toBe('Metode: wl'); // no methods loaded yet: falls back to the section id
  });
  it('accessible name carries the section title once methods are loaded', () => {
    initMethods(data);
    const el = fakeEl('crest');
    ensureMethodsButton(el);
    const title = data.sections.find((x) => x.id === 'crest')!.title;
    expect(el.children[0].attrs['aria-label']).toBe(`Metode: ${title}`);
  });
});
