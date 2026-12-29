// Grid & Capacity page: the summer chart, the calculator, the demand response toggle and the folds.
// The page is complete without this file; tables and starting values are in the HTML.
const $ = (s) => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const el = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };
const n0 = (v) => Math.round(v).toLocaleString('en-US');
const MON = { '06': 'Jun', '07': 'Jul', '08': 'Aug', '09': 'Sep' };
const md = (s) => `${MON[s.slice(0, 2)]} ${+s.slice(3)}`;
const css = (v) => getComputedStyle($('.mk')).getPropertyValue(v).trim();

const data = await (await fetch('../data/market.json' + new URL(import.meta.url).search)).json();
const press = (sel, on) => document.querySelectorAll(sel).forEach((b) => { const x = b === on; b.classList.toggle('on', x); b.setAttribute('aria-pressed', x); });

// ---- summer chart
let summer = String(data.peak.tests.at(-1).summer);
const box = $('#peak-chart');
const tip = document.createElement('div'); tip.className = 'mk-tip'; tip.hidden = true;
function drawPeaks() {
  const rows = data.peak.series[summer], W = Math.max(300, box.clientWidth), H = W < 560 ? 320 : 380;
  const L = 34, R = 10, T = 26, B = 26, lo = 80, hi = 170;
  const day = (s) => (Date.UTC(+summer, +s.slice(0, 2) - 1, +s.slice(3)) - Date.UTC(+summer, 5, 1)) / 864e5;
  const x = (s) => L + 6 + (day(s) / 121) * (W - L - R - 12), y = (mw) => T + (1 - (mw / 1000 - lo) / (hi - lo)) * (H - T - B);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
  for (let g = lo; g <= hi; g += 10) if (g % 20 === 0) {
    svg.append(el('line', { x1: L, x2: W - R, y1: y(g * 1000), y2: y(g * 1000), stroke: 'rgba(255,255,255,.09)' }), el('text', { x: L - 6, y: y(g * 1000) + 4, 'text-anchor': 'end' }, g));
  }
  svg.append(el('text', { x: 0, y: 11 }, 'GW'));
  for (const m of ['06-01', '07-01', '08-01', '09-01']) svg.append(el('text', { x: x(m), y: H - 6 }, MON[m.slice(0, 2)]));
  let d = '';
  rows.forEach((r, i) => { const px = x(r[0]), py = y(Math.max(r[3], lo * 1000)); d += i ? `H${px.toFixed(1)}V${py.toFixed(1)}` : `M${px.toFixed(1)} ${py.toFixed(1)}`; });
  svg.append(el('path', { d: d + `H${W - R}`, fill: 'none', stroke: css('--ink-soft'), 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }));
  const cp = css('--cp'), al = css('--alert');
  for (const r of rows) {
    const cx = x(r[0]), cy = y(Math.max(r[1], lo * 1000));
    // filled = a peak day the rule caught; hollow amber = false alarm; hollow teal = a peak day it missed
    if (r[4] && r[5]) svg.append(el('circle', { cx, cy, r: 6.5, fill: cp }));
    else if (r[4] || r[5]) svg.append(el('circle', { cx, cy, r: 5, fill: css('--bg') || '#0D1219', stroke: r[4] ? al : cp, 'stroke-width': 2.5 }));
    else svg.append(el('circle', { cx, cy, r: 2.5, fill: '#6E8296' }));
  }
  // date labels on the five peaks; neighboring days share one
  const groups = [];
  rows.filter((r) => r[5]).forEach((r) => { const g = groups.at(-1); if (g && x(r[0]) - x(g.at(-1)[0]) < 20) g.push(r); else groups.push([r]); });
  let edge = -99;
  groups.forEach((g) => {
    const a = g[0][0], b = g.at(-1)[0], mid = (x(a) + x(b)) / 2, top = Math.min(...g.map((r) => y(r[1])));
    const gap = g.length < day(b) - day(a) + 1;
    const label = a === b ? md(a) : gap ? `${md(a)}, ${a.slice(0, 2) === b.slice(0, 2) ? +b.slice(3) : md(b)}` : a.slice(0, 2) === b.slice(0, 2) ? `${md(a)}–${+b.slice(3)}` : `${md(a)}–${md(b)}`;
    const at = Math.min(Math.max(mid, L + 30), W - 34), half = label.length * 3.4;
    if (at - half < edge) return;                     // no room: the ring, the tooltip and the table still carry it
    edge = at + half + 6;
    svg.append(el('text', { x: at, y: top - 15, 'text-anchor': 'middle', class: 'cp' }, label));
  });
  const mark = el('line', { y1: T, y2: H - B, stroke: 'rgba(255,255,255,.35)', visibility: 'hidden' }); svg.append(mark);
  const hit = el('rect', { x: L, y: 0, width: W - L, height: H, fill: 'transparent' }); svg.append(hit);
  const show = (e) => {
    const b = svg.getBoundingClientRect(), px = (e.clientX - b.left) * (W / b.width);
    const r = rows.reduce((p, q) => (Math.abs(x(q[0]) - px) < Math.abs(x(p[0]) - px) ? q : p));
    mark.setAttribute('x1', x(r[0])); mark.setAttribute('x2', x(r[0])); mark.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${md(r[0])}, ${summer}</b>Forecast ${n0(r[1])} MW<br>Actual ${n0(r[2])} MW<br>Alert line ${n0(r[3])} MW<br>${r[4] ? (r[5] ? 'Peak day, caught' : 'False alarm') : r[5] ? 'Peak day, missed' : 'No alert'}`;
    tip.hidden = false;
    const left = (x(r[0]) / W) * b.width; tip.style.transform = `translate(${left > b.width / 2 ? left - tip.offsetWidth - 14 : left + 14}px, ${b.height - tip.offsetHeight - 40}px)`;
  };
  hit.addEventListener('pointermove', show); hit.addEventListener('pointerdown', show);
  hit.addEventListener('pointerleave', () => { tip.hidden = true; mark.setAttribute('visibility', 'hidden'); });
  tip.hidden = true;
  box.replaceChildren(svg, tip);
}
function setSummer(s) {
  summer = s;
  const t = data.peak.tests.find((q) => String(q.summer) === s), below = data.peak.series[s].filter((r) => r[1] < 80000 || r[3] < 80000).length;
  press('[data-summer]', document.querySelector(`[data-summer="${s}"]`));
  $('#ch-title').textContent = `Summer ${s}: ${t.hits} of 5 peak days caught, ${t.alerts - t.hits} false alarms`;
  $('#alert-title').textContent = `Alert days, summer ${s}`;
  $('#peak-note').textContent = `Each dot is a weekday's forecast peak. The axis starts at 80 GW (80,000 MW), not zero.${below ? ` ${below} days below it are drawn at the edge.` : ''}`;
  $('#peak-rows').innerHTML = data.peak.series[s].filter((r) => r[4]).map((r) => `<tr><td>${md(r[0])}</td><td>${n0(r[1])} MW</td><td>${n0(r[2])} MW</td><td>${n0(r[3])} MW</td><td>${r[5] ? 'Yes' : 'No'}</td></tr>`).join('');
  drawPeaks();
}
document.querySelectorAll('[data-summer]').forEach((b) => b.addEventListener('click', () => {
  setSummer(b.dataset.summer);
  const plot = $('.mk-plot');               // on a phone the list sits below the chart: bring the chart back into view
  if (plot.getBoundingClientRect().top < 0) plot.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
}));
setSummer(summer);
let w0 = box.clientWidth;
new ResizeObserver(() => { if (box.clientWidth !== w0) { w0 = box.clientWidth; drawPeaks(); } }).observe(box);

// ---- demand response bars
document.querySelectorAll('[data-measure]').forEach((b) => b.addEventListener('click', () => {
  press('[data-measure]', b);
  const key = b.dataset.measure;
  ['DEOK', 'DAY', 'AEP', 'ATSI', 'PJM'].forEach((z, i) => {
    const rows = data.dr[z], top = Math.max(...rows.map((r) => r[key]));
    [...$('#dr-bars').children[i].querySelectorAll('.br')].forEach((row, j) => { row.querySelector('u').style.width = `${(100 * rows[j][key]) / top}%`; row.querySelector('b').textContent = n0(rows[j][key]); });
  });
}));

// ---- what the cut is worth
const V = (id, lo, hi) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo; };
const usd = (v) => (v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : `$${n0(v)}`);
function calc() {
  const a = data.auctions.find((q) => q.dy === $('#c-dy').value), mw = V('#c-mw', 1, 2000), hit = V('#c-hit', 0, 5), share = V('#c-share', 0, 100) / 100;
  // accredited MW a supplier must buy for each MW of tag
  const need = a.zf[$('#c-zone').value] * a.fpr;
  const per = a.price * 365, cut = mw * (hit / 5) * need * per, all = mw * a.rating * per, pct = Math.round(share * 100);
  const best = mw * Math.max(need, a.rating) * per;
  const set = (k, name, v) => { const w = $(`[data-w="${k}"]`); w.querySelector('span').textContent = name; w.querySelector('u').style.width = `${(100 * v) / best}%`; w.querySelector('b').textContent = usd(v); };
  set('cut', hit === 5 ? 'Cut at all five peaks' : `Cut at ${hit} of 5 peaks`, cut);
  set('all', 'Sell it, keep all the revenue', all);
  set('part', `Sell it, keep ${pct}%`, all * share);
  $('#c-share-out').textContent = `${pct}%`;
  const even = cut / all;                    // the share of revenue at which selling and cutting pay the same
  $('#calc-say').textContent = hit === 0 ? 'With no peak hours caught, the bill does not change. Any revenue from selling is better.'
    : even >= 1 ? `With ${hit === 5 ? 'all five' : `${hit} of 5`} hours caught, cutting at the peaks pays more, whatever share of the revenue the customer keeps.`
    : `With ${hit === 5 ? 'all five' : `${hit} of 5`} hours caught, selling pays more once the customer keeps over ${Math.round(even * 100)}% of the revenue.`;
}
document.querySelectorAll('#calc input, #calc select').forEach((i) => i.addEventListener('input', calc));
calc();

// ---- folds: a link to something inside one opens it, and printing opens them all
const openTo = () => { const t = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1))); const d = t && t.closest('details'); if (d && !d.open) { d.open = true; t.scrollIntoView(); } };
addEventListener('hashchange', openTo); openTo();
let shut = [];
addEventListener('beforeprint', () => { shut = [...document.querySelectorAll('.mk details:not([open])')]; shut.forEach((d) => { d.open = true; }); });
addEventListener('afterprint', () => { shut.forEach((d) => { d.open = false; }); shut = []; });
document.documentElement.dataset.ready = '1';
