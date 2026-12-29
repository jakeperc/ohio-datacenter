// Analyst evidence library: behaviour for the long-form sections ported from v6
// (layer tabs + bar charts, MW-vs-acres chart, scenario model, ledger, watchlist,
// bill calculator, decision-calendar links). Data comes from content.json.
import { STATUS_LABEL } from './stage/towers.js';
import { BASIS_LABEL, esc } from './world.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const NS = 'http://www.w3.org/2000/svg';
const E = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };

export function initEvidence(content, { onScenario, onSelectProject, reduced } = {}) {
  if (!$('#evidence')) return {};

  // ---------------- bar charts (content/charts.yaml)
  for (const [id, ch] of Object.entries(content.charts || {})) {
    const box = document.getElementById(id); if (!box) continue;
    box.innerHTML = ch.rows.map((r) => `
      <div class="r"><div class="lb">${esc(r.l)}</div>
      <div class="track"><div class="fill" data-w="${((r.v / ch.max) * 100).toFixed(1)}" style="background:var(--${r.c})"></div></div>
      <div class="vl">${r.d !== undefined ? esc(r.d) : r.v + esc(ch.unit || '')}</div></div>`).join('');
    const note = box.parentElement?.querySelector('.chartnote');
    if (note && ch.src && !note.dataset.src) { note.dataset.src = '1'; note.insertAdjacentHTML('beforeend', `<br><span class="csrc">Data: ${esc(ch.src)}</span>`); }
  }
  const io = new IntersectionObserver((es) => es.forEach((en) => {
    if (!en.isIntersecting) return;
    en.target.querySelectorAll('.fill').forEach((f) => { f.style.width = f.dataset.w + '%'; });
    io.unobserve(en.target);
  }), { threshold: 0.2 });
  $$('#evidence .chartbox').forEach((c) => io.observe(c));

  // ---------------- layer tabs (tablist)
  const tl = $('#evidence #tabs');
  const tabs = tl ? [...tl.querySelectorAll('.tab[data-pane]')] : [];
  function showTab(t, focus) {
    tabs.forEach((x) => {
      const on = x === t;
      x.classList.toggle('on', on); x.setAttribute('aria-selected', on); x.tabIndex = on ? 0 : -1;
      const pane = document.getElementById(x.dataset.pane); if (pane) pane.classList.toggle('on', on);
    });
    t.classList.add('visited'); if (focus) t.focus();
    const pane = document.getElementById(t.dataset.pane);
    pane?.querySelectorAll('.chartbox').forEach((c) => io.observe(c));
  }
  if (tl) {
    tl.setAttribute('role', 'tablist'); tl.setAttribute('aria-label', 'Assessment layers');
    tabs.forEach((t, i) => {
      t.setAttribute('role', 'tab'); t.setAttribute('aria-controls', t.dataset.pane);
      document.getElementById(t.dataset.pane)?.setAttribute('role', 'tabpanel');
      t.addEventListener('click', () => showTab(t));
      t.addEventListener('keydown', (e) => {
        const j = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
        if (j != null) { e.preventDefault(); showTab(tabs[j], true); }
      });
    });
    showTab(tabs.find((t) => t.classList.contains('on')) || tabs[0]);
  }
  const showLayerTab = (id) => { const t = tabs.find((x) => x.dataset.pane === id); if (t) showTab(t); };

  // per-layer "last verified" stamps
  Object.entries(content.meta?.pane_verified || {}).forEach(([id, d]) => {
    const pane = document.getElementById(id); if (!pane || pane.querySelector('.pane-stamp')) return;
    pane.insertAdjacentHTML('afterbegin', `<div class="pane-stamp"><span class="vstamp">Layer last verified ${esc(d)}</span></div>`);
  });

  // ---------------- MW-vs-acres chart (driven by the project registry)
  const svgA = $('#asym-svg');
  const wideBox = svgA?.getAttribute('viewBox');
  function drawAsym(slim) {
    svgA.replaceChildren();
    const P = content.projects;
    const defs = E('defs');
    const pat = E('pattern', { id: 'hatch2', width: 6, height: 6, patternUnits: 'userSpaceOnUse' });
    pat.appendChild(E('rect', { width: 6, height: 6, fill: '#141B26' })); pat.appendChild(E('circle', { cx: 3, cy: 3, r: 1, fill: '#5C7086', opacity: 0.6 }));
    defs.appendChild(pat); svgA.appendChild(defs);
    const central = P.filter((p) => p.region === 'central' && p.kind === 'data_center' && p.mw.value != null).sort((a, b) => b.mw.value - a.mw.value).slice(0, 5);
    const sw = P.filter((p) => (p.region === 'sw') && (p.acres || p.mw.value != null) && ['data_center', 'site'].includes(p.kind) && p.mw.value !== 3.8 && p.mw.value !== 4.8)
      .sort((a, b) => (b.acres?.value || 0) - (a.acres?.value || 0)).slice(0, 6);
    const maxAc = Math.max(...sw.map((p) => p.acres?.value || 0), 1);
    const swFill = (p) => (p.mw.basis === 'disclosed' ? '#1FBFAE' : p.mw.basis === 'requested' ? '#FF6E5E' : null);
    const swLabel = (p) => [p.acres?.value ? p.acres.value.toLocaleString('en-US') + ' ac' : null, p.mw.value != null ? `${p.mw.value} MW ${BASIS_LABEL[p.mw.basis].split(' ')[0]}` : 'MW n.d.', p.plain?.flag === 'Dropped' ? 'dropped' : null].filter(Boolean).join(' · ');
    const L = 40, W = 330, top = 64, bh = 26, gap = 12, maxMW = Math.max(...central.map((p) => p.mw.value));
    const tot = central.reduce((a, p) => a + p.mw.value, 0);
    if (slim) {
      // a phone: the two halves one above the other, each bar under its name and figure, all at reading size
      const w = Math.max(280, svgA.clientWidth); let y = 18;
      const head = (a, b, col) => { svgA.appendChild(E('text', { x: 0, y, style: 'font-family:Barlow Condensed;font-weight:700;font-size:18px;fill:#fff' }, a)); b.forEach((l) => { y += 16; svgA.appendChild(E('text', { x: 0, y, style: `font-family:IBM Plex Mono;font-size:10.5px;fill:${col}` }, l)); }); y += 10; };
      const bar = (name, fig, col, share, fill) => {
        svgA.appendChild(E('text', { x: 0, y: y + 14, style: 'font-family:Barlow;font-size:13.5px;fill:#fff' }, name));
        svgA.appendChild(E('text', { x: 0, y: y + 30, style: `font-family:IBM Plex Mono;font-weight:600;font-size:11.5px;fill:${col}` }, fig));
        svgA.appendChild(E('rect', { x: 0.5, y: y + 37, width: w - 1, height: 12, fill: '#0F1826', stroke: '#26364A' }));
        if (share) svgA.appendChild(E('rect', { x: 0.5, y: y + 37, width: Math.max(share * (w - 1), 4), height: 12, fill })); y += 60;      // no acreage known: an empty track, not a small bar
      };
      head('CENTRAL OHIO', ['Disclosed in megawatts'], '#93A8BC');
      central.forEach((p, i) => bar(p.name.replace(/\s*\(.*?\)/g, ''), p.mw.value.toLocaleString('en-US') + (p.mw.basis === 'floor' ? '+' : '') + ' MW', '#E7EDF3', p.mw.value / maxMW, i === 0 ? '#FF9B1E' : '#1FBFAE'));
      svgA.appendChild(E('text', { x: 0, y: y + 8, style: 'font-family:IBM Plex Mono;font-size:10.5px;fill:#93A8BC' }, `≥ ${tot.toLocaleString('en-US')} MW across ${central.length} projects`));
      y += 48;
      head('SOUTHWEST OHIO', ['Mostly disclosed in acres.', 'No MW estimated for the rest (n.d.)'], '#FF6E5E');
      sw.forEach((p) => bar((p.plain?.name || p.name).replace(/\s*\(.*?\)/g, ''), swLabel(p), swFill(p) || '#93A8BC', p.acres?.value ? p.acres.value / maxAc : 0, swFill(p) || 'url(#hatch2)'));
      ['Most of the region’s pipeline is still', 'measured in acres, not megawatts — the', 'information gap IS the finding.'].forEach((l) => { y += 18; svgA.appendChild(E('text', { x: 0, y, style: 'font-family:Barlow Condensed;font-weight:700;font-size:16px;fill:#FFB640' }, l)); });
      svgA.setAttribute('viewBox', `0 0 ${w} ${y + 8}`);
      return;
    }
    svgA.setAttribute('viewBox', wideBox);
    svgA.appendChild(E('text', { x: L, y: 26, style: 'font-family:Barlow Condensed;font-weight:700;font-size:19px;fill:#fff' }, 'CENTRAL OHIO — DISCLOSED IN MEGAWATTS'));
    svgA.appendChild(E('text', { x: L, y: 44, style: 'font-family:IBM Plex Mono;font-size:9.5px;fill:#93A8BC;letter-spacing:.06em' }, 'SOURCED FIGURES ONLY · MW'));
    central.forEach((p, i) => {
      const y = top + i * (bh + gap), w = (p.mw.value / maxMW) * W;
      svgA.appendChild(E('rect', { x: L, y, width: W, height: bh, fill: '#0F1826', stroke: '#26364A' }));
      svgA.appendChild(E('rect', { x: L, y, width: w, height: bh, fill: i === 0 ? '#FF9B1E' : '#1FBFAE' }));
      svgA.appendChild(E('text', { x: L + 6, y: y + 17, style: 'font-family:Barlow;font-size:11.5px;fill:#fff' }, p.name.replace(/\s*\(.*?\)/g, '')));
      svgA.appendChild(E('text', { x: L + W + 8, y: y + 17, style: 'font-family:Barlow Condensed;font-weight:700;font-size:15px;fill:#fff' }, p.mw.value + (p.mw.basis === 'floor' ? '+' : '') + ' MW'));
    });
    svgA.appendChild(E('text', { x: L, y: top + 5 * (bh + gap) + 26, style: 'font-family:IBM Plex Mono;font-size:10px;fill:#93A8BC' }, `≥ ${tot.toLocaleString('en-US')} MW across ${central.length} central Ohio projects`));
    svgA.appendChild(E('line', { x1: 460, y1: 20, x2: 460, y2: 315, stroke: '#26364A', 'stroke-dasharray': '4 4' }));
    const R = 490, RW = 215;
    svgA.appendChild(E('text', { x: R, y: 26, style: 'font-family:Barlow Condensed;font-weight:700;font-size:19px;fill:#fff' }, 'SOUTHWEST OHIO — MOSTLY DISCLOSED IN ACRES'));
    svgA.appendChild(E('text', { x: R, y: 44, style: 'font-family:IBM Plex Mono;font-size:9.5px;fill:#FF6E5E;letter-spacing:.06em' }, 'FEW DISCLOSED LOADS — NO MW ESTIMATED FOR THE REST'));
    sw.forEach((p, i) => {
      const y = top + i * (bh + gap), ac = p.acres?.value || 0, solid = swFill(p);
      const w = Math.max((ac / maxAc) * RW, 18);
      svgA.appendChild(E('rect', { x: R, y, width: RW, height: bh, fill: '#0F1826', stroke: '#26364A' }));
      if (ac) svgA.appendChild(E('rect', { x: R, y, width: w, height: bh, fill: solid || 'url(#hatch2)', stroke: '#8AA6D6', 'stroke-width': 0.6 }));      // no acreage known: an empty track
      svgA.appendChild(E('text', { x: R + 6, y: y + 17, style: 'font-family:Barlow;font-size:11.5px;fill:#fff' }, (p.plain?.name || p.name).replace(/\s*\(.*?\)/g, '')));
      svgA.appendChild(E('text', { x: R + RW + 8, y: y + 17, style: 'font-family:IBM Plex Mono;font-weight:600;font-size:9.5px;fill:' + (solid || '#93A8BC') }, swLabel(p)));
    });
    const ann = E('text', { x: 40, y: 326, style: 'font-family:Barlow Condensed;font-weight:700;font-size:16px;fill:#FFB640' });
    ann.textContent = 'Most of the region’s pipeline is still measured in acres, not megawatts — the information gap IS the finding.';
    svgA.appendChild(ann);
  }
  if (svgA) {
    const isSlim = () => svgA.clientWidth > 0 && svgA.clientWidth < 560;
    let w0 = svgA.clientWidth, was = isSlim();
    drawAsym(was);
    new ResizeObserver(() => {
      const w = svgA.clientWidth; if (!w || w === w0) return;
      w0 = w; if (was || isSlim()) { was = isSlim(); drawAsym(was); }
    }).observe(svgA.parentElement);
  }

  // ---------------- scenario model (analyst section) — synced with the map's zone shading
  const SC = content.scenarios.scenarios, CHIP = content.scenarios.chip_labels;
  function applyScenario(k, fromMap) {
    const sc = SC[k]; if (!sc) return;
    const band = $('#scen-band'); if (band) band.childNodes[0].nodeValue = sc.band;
    const sub = $('#scen-band-sub'); if (sub) sub.textContent = sc.sub;
    const bel = $('#scen-believe'); if (bel) bel.textContent = sc.believe;
    const as = $('#scen-assume'); if (as) as.innerHTML = sc.assume.map((a) => `<li>${esc(a)}</li>`).join('');
    Object.entries(sc.zone).forEach(([z, [cls, txt]]) => { const el = document.getElementById('zc-' + z); if (el) { el.className = 'chip ' + cls; el.textContent = txt; } });
    $$('#scen-seg button').forEach((b) => { const on = b.dataset.scen === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    if (!fromMap && onScenario) onScenario(k);
  }
  $('#scen-seg')?.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) applyScenario(b.dataset.scen); });
  applyScenario('base', true);

  // ---------------- ledger (from the project registry) with two-way map linking
  const tb = $('#tbody');
  let fRegion = 'all', fStatus = 'all';
  const rows = content.projects.filter((p) => p.ledger);
  function renderTable() {
    if (!tb) return;
    const list = rows.filter((p) => (fRegion === 'all' || p.region === fRegion) && (fStatus === 'all' || p.status === fStatus));
    tb.innerHTML = list.map((p) => `<tr data-pid="${p.id}" tabindex="0" title="${p.x != null ? 'Show on the map' : ''}">
      <td><div class="proj">${esc(p.name)}</div>${p.ledger.sub ? `<div class="sub">${esc(p.ledger.sub)}</div>` : ''}</td>
      <td>${esc(p.ledger.loc)}</td><td><span class="st ${p.status}">${esc(p.ledger.status_label || STATUS_LABEL[p.status])}</span></td>
      <td class="load">${esc(p.ledger.load_label)}<div class="sub">${esc(BASIS_LABEL[p.mw.basis])}</div></td><td>${esc(p.ledger.notes)}</td></tr>`).join('');
    const c = $('#tblcount'); if (c) c.textContent = `${list.length} of ${rows.length} entries`;
  }
  $('#tfilters')?.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.f) { fRegion = b.dataset.f; $$('#tfilters [data-f]').forEach((x) => x.classList.toggle('on', x === b)); }
    if (b.dataset.s) { fStatus = { all: 'all', Proposed: 'pr', Paused: 'pa' }[b.dataset.s] || b.dataset.s; $$('#tfilters [data-s]').forEach((x) => x.classList.toggle('on', x === b)); }
    renderTable();
  });
  const pickRow = (tr) => { const p = content.projects.find((x) => x.id === tr.dataset.pid); if (p && p.x != null && onSelectProject) onSelectProject(p); };
  tb?.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-pid]'); if (tr) pickRow(tr); });
  tb?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const tr = e.target.closest('tr[data-pid]'); if (tr) pickRow(tr); } });
  renderTable();
  function highlightRow(id) { $$('#tbody tr').forEach((tr) => tr.classList.toggle('hl', tr.dataset.pid === id)); }

  // ---------------- watchlist + key judgment
  const TR = content.triggers?.triggers || { up: [], dn: [] }, SEED = content.triggers?.seed_notes || {}, J = content.judgment || {};
  const all = () => [...TR.up, ...TR.dn];
  const wl = {};
  const def = (id) => ({ status: 'pending', date: SEED[id]?.date || '2026-07-05', note: SEED[id]?.note || '' });
  all().forEach((t) => { wl[t.id] = def(t.id); });
  let jkey = 'base';
  const log = [];
  const upC = () => TR.up.filter((t) => wl[t.id].status === 'confirmed').length, dnC = () => TR.dn.filter((t) => wl[t.id].status === 'confirmed').length;
  const itemHTML = (t) => { const s = wl[t.id]; return `<div class="wl-item" data-id="${t.id}"><div class="trig">${t.t}</div><div class="wl-ctrl"><div class="tri" role="group" aria-label="Trigger status">${['pending', 'confirmed', 'refuted'].map((v) => `<button type="button" data-v="${v}" class="${s.status === v ? 'on' : ''}" aria-pressed="${s.status === v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div><input type="date" class="wl-date" value="${s.date}" aria-label="Verification date"></div><textarea class="wl-note" aria-label="Note" placeholder="Note (optional) — source, docket #, link…">${esc(s.note)}</textarea></div>`; };
  function renderWatch() {
    const g = $('#watchgrid'); if (!g) return;
    g.innerHTML = `<div class="wl-col up"><h4>▲ Toward a stronger SW Ohio share</h4>${TR.up.map(itemHTML).join('')}</div><div class="wl-col dn"><h4>▼ Toward the bypass scenario</h4>${TR.dn.map(itemHTML).join('')}</div>`;
  }
  function pushLog(msg) {
    log.unshift({ ts: new Date().toISOString().slice(0, 19).replace('T', ' '), msg });
    const box = $('#changelog'); if (!box) return;
    box.classList.add('show');
    box.innerHTML = '<div style="color:var(--ink-faint);margin-bottom:4px">TRIGGER LOG (this session)</div>' + log.slice(0, 8).map((c) => `<div class="cl-row"><b>${c.ts}</b> · ${esc(c.msg)}</div>`).join('');
  }
  function refreshJudgment() {
    const u = upC(), d = dnC();
    let key = 'base'; if (u >= 2 && u > d) key = 'up'; else if (d >= 2 && d >= u) key = 'dn';
    const tu = $('#tally-up'), td = $('#tally-dn'); if (tu) tu.textContent = u; if (td) td.textContent = d;
    const JJ = J[key]; if (JJ) { const b = $('#judg-body'); if (b) b.innerHTML = JJ.body; const c = $('#judg-shift'); if (c) { c.className = 'judg-shift ' + JJ.cls; c.textContent = JJ.label; } }
    return key;
  }
  renderWatch();
  $('#watchgrid')?.addEventListener('click', (e) => {
    const b = e.target.closest('.tri button'); if (!b) return;
    const it = b.closest('.wl-item'), id = it.dataset.id, v = b.dataset.v;
    if (wl[id].status === v) return;
    wl[id].status = v;
    it.querySelectorAll('.tri button').forEach((x) => { const on = x.dataset.v === v; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
    const lbl = all().find((t) => t.id === id).t.replace(/<[^>]+>/g, '');
    pushLog(`${TR.up.some((t) => t.id === id) ? 'BULL' : 'BEAR'} · ${v.toUpperCase()} · ${lbl.slice(0, 58)}${lbl.length > 58 ? '…' : ''}`);
    const nk = refreshJudgment();
    if (nk !== jkey) { pushLog(`⇒ KEY JUDGMENT ${nk === 'up' ? 'UPGRADED' : nk === 'dn' ? 'DOWNGRADED' : 'RESET TO BASE'}`); jkey = nk; }
  });
  $('#watchgrid')?.addEventListener('change', (e) => { const it = e.target.closest('.wl-item'); if (it && e.target.classList.contains('wl-date')) wl[it.dataset.id].date = e.target.value; });
  $('#watchgrid')?.addEventListener('input', (e) => { const it = e.target.closest('.wl-item'); if (it && e.target.classList.contains('wl-note')) wl[it.dataset.id].note = e.target.value; });
  $('#wl-reset')?.addEventListener('click', () => { all().forEach((t) => { wl[t.id] = def(t.id); }); renderWatch(); jkey = refreshJudgment(); pushLog('ALL TRIGGERS RESET'); });
  $('#wl-export')?.addEventListener('click', async () => {
    const line = (id) => { const s = wl[id], t = all().find((x) => x.id === id).t.replace(/<[^>]+>/g, ''); return `  [${s.status.toUpperCase().padEnd(9)}] (${s.date}) ${t}${s.note ? '\n      note: ' + s.note : ''}`; };
    const txt = `SW OHIO DATA-CENTER WATCHLIST — STATE EXPORT\nGenerated ${new Date().toISOString().slice(0, 19).replace('T', ' ')}\nStance: ${J[jkey]?.label}\nBull confirmed: ${upC()}/${TR.up.length} · Bear confirmed: ${dnC()}/${TR.dn.length}\n\nBULL TRIGGERS:\n${TR.up.map((t) => line(t.id)).join('\n')}\n\nBEAR TRIGGERS:\n${TR.dn.map((t) => line(t.id)).join('\n')}\n`;
    const b = $('#wl-export');
    try { await navigator.clipboard.writeText(txt); b.textContent = 'Copied to clipboard'; } catch (e) { prompt('Copy the watchlist state:', txt); }
    setTimeout(() => { b.textContent = 'Export watchlist state'; }, 1800);
  });
  refreshJudgment();

  // ---------------- bill calculator (analyst copy; ids prefixed ev-)
  const RATES = content.rates || {};
  const n = $('#ev-kwh'), r = $('#ev-kwh-range');
  if (n && r) {
    const money = (v) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const out = (k) => { ['std', 'avg', 'low'].forEach((x) => { const el = document.getElementById('ev-cv-' + x); if (el) el.textContent = money((k * RATES[x]) / 100); }); };
    const sync = (v) => { v = Math.max(200, Math.min(3000, +v || 1000)); n.value = v; r.value = v; out(v); };
    n.addEventListener('input', () => sync(n.value)); r.addEventListener('input', () => sync(r.value)); sync(1000);
  }

  // ---------------- decision-calendar links
  $$('#evidence .cal-feed').forEach((b) => {
    b.setAttribute('role', 'button'); b.setAttribute('tabindex', '0');
    const go = () => {
      const t = b.dataset.goto;
      if (t && t.startsWith('p-')) { showLayerTab(t); document.getElementById('layers')?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' }); }
      else if (t === 'map-sec') scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
      else document.getElementById(t)?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
    };
    b.addEventListener('click', go);
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  });

  return { applyScenario: (k) => applyScenario(k, true), highlightRow, showLayerTab };
}
