// Page-level helpers that work with or without the 3D stage:
// glossary pop-overs + search, bill calculator, printable one-page summary.
import { esc } from './world.js';

const $ = (s) => document.querySelector(s);

export function initTerms(terms) {
  const pop = $('#term-pop');
  let open = null, pinned = false;
  function show(btn, pin) {
    const T = terms[btn.dataset.term]; if (!T) return;
    if (open && open !== btn) open.setAttribute('aria-expanded', 'false');
    open = btn; pinned = !!pin; btn.setAttribute('aria-expanded', 'true');
    pop.innerHTML = `<span class="tt">${esc(T.t)}</span>${esc(T.d)}${T.w ? `<span class="why">${esc(T.w)}</span>` : ''}`;
    pop.hidden = false;
    const r = btn.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    let left = r.left + scrollX; left = Math.max(12 + scrollX, Math.min(left, scrollX + document.documentElement.clientWidth - pw - 12));
    let top = r.bottom + scrollY + 6;
    if (r.bottom + ph + 10 > innerHeight) top = r.top + scrollY - ph - 6;
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }
  function hide() { if (open) open.setAttribute('aria-expanded', 'false'); open = null; pinned = false; pop.hidden = true; }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.term');
    if (b) { e.preventDefault(); if (open === b && pinned) hide(); else show(b, true); return; }
    if (!e.target.closest('#term-pop')) hide();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { const b = open; hide(); b.focus(); } });
  document.addEventListener('focusin', (e) => { const b = e.target.closest?.('.term'); if (b) show(b, false); });
  document.addEventListener('focusout', (e) => { if (e.target.closest?.('.term') && !pinned) hide(); });
  if (matchMedia('(hover:hover)').matches) {
    document.addEventListener('mouseover', (e) => { const b = e.target.closest?.('.term'); if (b && !pinned) show(b, false); });
    document.addEventListener('mouseout', (e) => { const b = e.target.closest?.('.term'); if (b && !pinned && !e.relatedTarget?.closest?.('#term-pop')) hide(); });
  }
  addEventListener('resize', hide);
  addEventListener('scroll', () => { if (!pinned) hide(); }, { passive: true });
  // glossary search
  const g = $('#glossary .gsearch');
  g?.addEventListener('input', () => {
    const q = g.value.trim().toLowerCase();
    document.querySelectorAll('#glossary .gl-item').forEach((it) => { it.style.display = !q || it.textContent.toLowerCase().includes(q) ? '' : 'none'; });
  });
}

export function initBill(rates) {
  const n = $('#kwh'), r = $('#kwh-range'); if (!n || !r || !rates) return;
  const cents = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const out = (kwh) => document.querySelectorAll('[data-rate]').forEach((b) => { b.textContent = '$' + cents.format((kwh * rates[b.dataset.rate]) / 100); });
  const sync = (v) => { v = Math.max(200, Math.min(3000, +v || 1000)); n.value = v; r.value = v; out(v); };
  n.addEventListener('input', () => sync(n.value));
  r.addEventListener('input', () => sync(r.value));
  sync(1000);
}

export function initHandout(content) {
  const h = $('#handout'); if (!h) return;
  const TR = /\[\[([a-z0-9_]+)(?:\|([^\]]+))?\]\]/g;
  const strip = (s) => String(s || '').replace(TR, (m, k, sh) => sh || content.terms[k]?.s || content.terms[k]?.t || k).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const ch = Object.fromEntries((content.story?.chapters || []).map((c) => [c.id, c]));
  const sw = content.projects.filter((p) => p.plain?.plain && (p.region === 'sw') && ['data_center'].includes(p.kind));
  const today = new Date().toISOString().slice(0, 10);
  const url = location.href.split(/[?#]/)[0];
  h.innerHTML = `<h1>Data centers in southwest Ohio: the plain version</h1>
    <div class="meta">Jake Percy · data as of ${esc(content.meta?.data_as_of)} · full version: ${esc(url)}</div>
    <h2>The short version</h2><p>${esc(strip(ch.opening?.caption))}</p><p>${esc(strip(ch.ceiling?.caption))}</p>
    <h2>What's planned or being built near Cincinnati–Dayton</h2>
    <table><tbody>${sw.map((p) => `<tr><td><b>${esc(p.plain.name || p.name)}</b></td><td>${esc(strip(p.plain.plain))}${p.plain.contested ? ' <b>' + esc(p.plain.flag || 'Note') + ':</b> ' + esc(strip(p.plain.contested)) : ''}</td></tr>`).join('')}</tbody></table>
    <h2>Coming up</h2><table><tbody>${content.dates.filter((d) => d.d >= today).map((d) => `<tr><td><b>${esc(d.show)}</b></td><td>${esc(strip(d.what))}</td></tr>`).join('')}</tbody></table>
    <h2>How much could land here?</h2><p>${esc(strip(ch.cases?.caption))}</p>
    <h2>Words to know</h2><div class="cols2">${['pjm', 'capacity', 'puco', 'duke', 'mw', 'interconnection', 'onsite', 'exemption', 'abatement', 'hb176', 'referendum', 'moratorium'].filter((k) => content.terms[k]).map((k) => `<div><b>${esc(content.terms[k].t)}:</b> ${esc(content.terms[k].d)}</div>`).join('')}</div>
    <div class="foot">${esc(content.plain_legacy?.follow?.neutral || '')} Our share estimates are analytic judgments, not official forecasts.</div>`;
  document.addEventListener('click', (e) => { if (e.target.closest('[data-print]')) print(); });
}
