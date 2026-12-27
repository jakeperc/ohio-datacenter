// Grid & Capacity page: the summer chart, the demand response toggle and the customer calculator.
// The page is complete without this file; tables and starting values are in the HTML.
const $ = (s) => document.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const el = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };
const n0 = (v) => Math.round(v).toLocaleString('en-US');
const MON = { '06': 'Jun', '07': 'Jul', '08': 'Aug', '09': 'Sep' };
const md = (s) => `${MON[s.slice(0, 2)]} ${+s.slice(3)}`;
const css = (v) => getComputedStyle($('.mk')).getPropertyValue(v).trim();

const data = await (await fetch('../data/market.json')).json();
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
    svg.append(el('circle', { cx, cy, r: r[4] ? 5 : 2.5, fill: r[4] ? al : '#6E8296' }));
    if (r[5]) svg.append(el('circle', { cx, cy, r: 9, fill: 'none', stroke: cp, 'stroke-width': 2.5 }));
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
    tip.innerHTML = `<b>${md(r[0])}, ${summer}</b>Forecast ${n0(r[1])} MW<br>Actual ${n0(r[2])} MW<br>Alert line ${n0(r[3])} MW<br>${r[4] ? 'Alert sent' : 'No alert'}${r[5] ? ', one of the five peaks' : ''}`;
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
  $('#ch-title').textContent = `Summer ${s}: ${t.alerts} alerts, ${t.hits} of 5 peaks caught`;
  $('#peak-note').textContent = `The vertical axis starts at 80 GW, not zero.${below ? ` ${below} days below it are drawn at the edge.` : ''} Non-holiday weekdays, June to September. Settings: ${Math.round(t.factor * 100)}% and ${Math.round(t.floor * 100)}%.`;
  $('#peak-rows').innerHTML = data.peak.series[s].filter((r) => r[4]).map((r) => `<tr><td>${md(r[0])}</td><td>${n0(r[1])} MW</td><td>${n0(r[2])} MW</td><td>${n0(r[3])} MW</td><td>${r[5] ? 'Yes' : 'No'}</td></tr>`).join('');
  drawPeaks();
}
document.querySelectorAll('[data-summer]').forEach((b) => b.addEventListener('click', () => setSummer(b.dataset.summer)));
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

// ---- customer calculator
const V = (id, lo, hi) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo; };
const usd = (v) => { const a = Math.abs(v), s = v < -0.5 ? '−' : ''; return a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}M` : `${s}$${n0(a)}`; };
const mw = (v) => `${+v.toFixed(1)} MW`.replace('-', '−');
function calc() {
  const a = data.auctions.find((q) => q.dy === $('#c-dy').value), plc = V('#c-plc', 1, 2000), fsl = V('#c-fsl', 0, 2000), cut = Math.min(plc, V('#c-shave', 0, 2000)), share = V('#c-share', 0, 100) / 100;
  const per = a.price * 365, side = (tag) => { const sell = Math.max(0, tag - fsl), charge = tag * a.fpr * per, rev = sell * a.rating * per * share; return { tag, sell, charge, rev, net: charge - rev }; };
  const p = side(plc), q = side(plc - cut);
  const row = (name, k, f, cls = '') => `<tr${cls}><td>${name}</td><td>${f(p[k])}</td><td>${f(q[k])}</td><td>${f(q[k] - p[k])}</td></tr>`;
  $('#calc-out').innerHTML = row('Tag', 'tag', mw) + row('MW it can sell', 'sell', mw) + row('Capacity charge', 'charge', usd) + row('Demand response revenue', 'rev', usd) + row('Net cost', 'net', usd, ' class="tot"');
  const gain = p.net - q.net, saved = p.charge - q.charge;
  $('#calc-say').textContent = !cut ? 'Enter a cut at the peaks to compare.'
    : fsl >= plc ? 'This site has nothing to sell: the level it can drop to is at or above its tag.'
    : Math.abs(gain) < 0.1 * saved ? `At these settings the two almost cancel: cutting at the peaks saves ${usd(saved)} on the charge and gives up ${usd(p.rev - q.rev)} of revenue.`
    : gain > 0 ? `Cutting at the peaks leaves the customer ${usd(gain)} a year better off, because it keeps all of the saving but only ${Math.round(share * 100)}% of the revenue it gives up.`
    : `Cutting at the peaks leaves the customer ${usd(-gain)} a year worse off.`;
  if (cut && fsl < plc && plc - cut < fsl) $('#calc-say').textContent += ' The new tag is below the level it can drop to, so it would have nothing left to sell.';
}
document.querySelectorAll('#calc input, #calc select').forEach((i) => i.addEventListener('input', calc));
calc();
document.documentElement.dataset.ready = '1';
