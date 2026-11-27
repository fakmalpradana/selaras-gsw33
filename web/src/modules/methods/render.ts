import katex from 'katex';

export interface MethodsParam { symbol: string; desc: string; default: string; unit: string; source_ref: string }
export interface MethodsSection {
  id: string; title: string; latex: string[]; params: MethodsParam[];
  assumptions: string[]; limitations: string[]; refs: string[];
}
export interface MethodsRef { citation: string; url: string | null; doi: string | null }
export interface MethodsData { sections: MethodsSection[]; refs: Record<string, MethodsRef> }

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Minimal inline markdown: `code` and **bold**. Input is escaped first. */
export function inlineMd(s: string): string {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

export function renderLatex(tex: string): string {
  return katex.renderToString(tex, { displayMode: true, throwOnError: false });
}

function list(items: string[]): string {
  return `<ul>${items.map((i) => `<li>${inlineMd(i)}</li>`).join('')}</ul>`;
}

export function renderRef(key: string, refs: Record<string, MethodsRef>): string {
  const r = refs[key];
  if (!r) return `<li class="mt-ref"><code>${escapeHtml(key)}</code></li>`;
  const link = r.doi
    ? `<a href="https://doi.org/${encodeURI(r.doi)}" target="_blank" rel="noopener">https://doi.org/${escapeHtml(r.doi)}</a>`
    : `<span class="mt-nodoi">DOI: belum dicek</span>` +
      (r.url && /^https?:\/\//.test(r.url) ? ` · <a href="${escapeHtml(r.url)}" target="_blank" rel="noopener">${escapeHtml(r.url)}</a>` : '');
  return `<li class="mt-ref" data-ref="${escapeHtml(key)}">${inlineMd(r.citation)}<br>${link}</li>`;
}

export function renderParams(params: MethodsParam[]): string {
  if (!params.length) return '';
  const rows = params.map((p) =>
    `<tr><td><code>${escapeHtml(p.symbol)}</code></td><td>${inlineMd(p.desc)}</td>` +
    `<td>${inlineMd(p.default)}${p.source_ref ? `<div class="mt-src">Sumber: ${escapeHtml(p.source_ref)}</div>` : ''}</td>` +
    `<td>${escapeHtml(p.unit)}</td></tr>`).join('');
  return `<table class="mt-params"><thead><tr><th>Simbol</th><th>Deskripsi</th><th>Default / sumber</th><th>Satuan</th></tr></thead><tbody>${rows}</tbody></table>`;
}

export function renderSection(sec: MethodsSection, refs: Record<string, MethodsRef>, opts: { limitationsOnly?: boolean } = {}): string {
  const parts: string[] = [`<section class="mt-section" data-section="${escapeHtml(sec.id)}"><h2>${escapeHtml(sec.title)}</h2>`];
  if (!opts.limitationsOnly) {
    if (sec.latex.length) parts.push(`<div class="mt-eq">${sec.latex.map(renderLatex).join('')}</div>`);
    if (sec.params.length) parts.push(`<h3>Parameter</h3>${renderParams(sec.params)}`);
    if (sec.assumptions.length) parts.push(`<h3>Asumsi</h3>${list(sec.assumptions)}`);
  }
  if (sec.limitations.length) parts.push(`<h3>Keterbatasan</h3>${list(sec.limitations)}`);
  if (!opts.limitationsOnly && sec.refs.length) {
    parts.push(`<h3>Referensi</h3><ul class="mt-refs">${sec.refs.map((k) => renderRef(k, refs)).join('')}</ul>`);
  }
  parts.push('</section>');
  return parts.join('');
}

export function renderAll(data: MethodsData): string {
  return data.sections.map((s) => renderSection(s, data.refs)).join('');
}

export function renderLimitations(data: MethodsData): string {
  const secs = data.sections.filter((s) => s.limitations.length);
  return secs.map((s) => renderSection(s, data.refs, { limitationsOnly: true })).join('');
}
