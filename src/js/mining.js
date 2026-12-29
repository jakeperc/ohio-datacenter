// Bitcoin mining page: hashprice to breakeven power price, and the breakeven chart.
const NS = 'http://www.w3.org/2000/svg';
const E = (t, a, txt) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };

function initMining(RATES) {
  const g = (id) => document.getElementById(id);
  const hpI = g('hp'), hpR = g('hp-range'), effI = g('eff'), effR = g('eff-range'), pwrI = g('pwr'), pwrR = g('pwr-range'), halv = g('halving'), svg = g('hp-svg');
  if (!hpI || !svg) return;
  const clamp = (v, lo, hi, d) => { v = +v; if (!isFinite(v)) v = d; return Math.max(lo, Math.min(hi, v)); };
  const money = (n, d = 0) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const state = () => ({ hp: clamp(hpI.value, 10, 150, 40), eff: clamp(effI.value, 8, 40, 18), pwr: clamp(pwrI.value, 1, 15, 4.5), h: halv.checked });
  const revPerMWh = (hp, eff) => hp / ((eff * 24) / 1000);
  const bePerKWh = (hp, eff) => (hp / (24 * eff)) * 100;
  // On a phone it is drawn for the width it has, so the words stay readable; wider, it is one drawing that scales.
  let W = 640, H = 380, L = 52, T = 22, slim = false;
  const R = 16, B = 44, X0 = 10, X1 = 150, Y0 = 0, Y1 = 22;
  const sx = (v) => L + ((v - X0) / (X1 - X0)) * (W - L - R), sy = (v) => T + (1 - (v - Y0) / (Y1 - Y0)) * (H - T - B);
  const FLEETS = [{ eff: 30, lbl: 'S19-class · 30 J/TH', col: '#8AA6D6' }, { eff: 18, lbl: 'S21-class · 18 J/TH', col: '#3CE8D0' }, { eff: 13, lbl: 'S21 XP / hydro · 13 J/TH', col: '#FFB640' }];
  function draw(s) {
    const cw = svg.clientWidth || 640;
    slim = cw < 480; W = slim ? Math.max(280, cw) : 640; H = slim ? 400 : 380; L = slim ? 34 : 52; T = slim ? 66 : 22;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const fs = slim ? 10.5 : 9, mono = `font-family:IBM Plex Mono;font-size:${slim ? 10.5 : 9.5}px;fill:#93A8BC`, disp = 'font-family:Barlow Condensed;font-weight:700;';
    for (let y = 0; y <= Y1; y += 2) { svg.appendChild(E('line', { x1: L, y1: sy(y), x2: W - R, y2: sy(y), stroke: '#1B2634' })); svg.appendChild(E('text', { x: L - 6, y: sy(y) + 3.5, style: mono, 'text-anchor': 'end' }, y + '¢')); }
    for (let x = 20; x <= X1; x += 20) { svg.appendChild(E('line', { x1: sx(x), y1: T, x2: sx(x), y2: H - B, stroke: '#1B2634' })); svg.appendChild(E('text', { x: sx(x), y: H - B + 14, style: mono, 'text-anchor': 'middle' }, '$' + x)); }
    svg.appendChild(E('text', { x: (L + W - R) / 2, y: H - 8, style: mono + ';letter-spacing:.08em', 'text-anchor': 'middle' }, 'HASHPRICE · $/PH/DAY' + (s.h ? (slim ? ' (SHIFTED FOR 2028)' : '  (PRE-HALVING AXIS — CURVES SHIFTED FOR 2028)') : '')));
    svg.appendChild(E('text', { x: 12, y: 14, style: mono + (slim ? '' : ';letter-spacing:.08em') }, 'BREAKEVEN POWER PRICE · ¢/kWh (POWER ONLY)'));
    svg.appendChild(E('rect', { x: L, y: sy(5), width: W - L - R, height: sy(3.5) - sy(5), fill: 'rgba(111,224,138,.10)' }));
    svg.appendChild(E('text', { x: W - R - 4, y: sy(5) - 3, style: `font-family:IBM Plex Mono;font-size:${fs}px;fill:#6FE08A`, 'text-anchor': 'end' }, slim ? 'MINER ALL-IN ~3.5–5¢ (UNVERIFIED)' : 'PUBLIC-MINER ALL-IN BAND ~3.5–5¢ (UNVERIFIED)'));
    [[RATES.std, '#FF6E5E', `DUKE HOUSEHOLD DEFAULT ${RATES.std}¢`, -3], [RATES.low, '#FFB640', `CHEAPEST HOUSEHOLD OFFER ${RATES.low}¢`, slim ? 12 : -3]].forEach(([v, c, l, dy]) => {      // slim: one above its line and one below, so the breakeven label fits between
      svg.appendChild(E('line', { x1: L, y1: sy(v), x2: W - R, y2: sy(v), stroke: c, 'stroke-width': 1.2, 'stroke-dasharray': '5 4', opacity: 0.9 }));
      svg.appendChild(E('text', { x: W - R - 4, y: sy(v) + dy, 'text-anchor': 'end', style: `font-family:IBM Plex Mono;font-size:${fs}px;fill:` + c }, l));
    });
    const f = s.h ? 0.5 : 1;
    const path = (eff) => { let d = ''; for (let x = X0; x <= X1; x += 2) { const y = Math.min(Y1, bePerKWh(x * f, eff)); d += (d ? 'L' : 'M') + sx(x).toFixed(1) + ' ' + sy(y).toFixed(1) + ' '; } return d; };
    FLEETS.forEach((fl) => svg.appendChild(E('path', { d: path(fl.eff), fill: 'none', stroke: fl.col, 'stroke-width': fl.eff === s.eff ? 3 : 2, opacity: fl.eff === s.eff ? 1 : 0.85 })));
    if (!FLEETS.some((fl) => fl.eff === s.eff)) svg.appendChild(E('path', { d: path(s.eff), fill: 'none', stroke: '#fff', 'stroke-width': 2, 'stroke-dasharray': '2 3' }));
    const be = Math.min(Y1, bePerKWh(s.hp * f, s.eff));
    svg.appendChild(E('line', { x1: sx(s.hp), y1: T, x2: sx(s.hp), y2: H - B, stroke: '#fff', 'stroke-dasharray': '3 3', opacity: 0.5 }));
    svg.appendChild(E('circle', { cx: sx(s.hp), cy: sy(be), r: 5.5, fill: '#fff', stroke: '#04070C', 'stroke-width': 2 }));
    svg.appendChild(E('circle', { cx: sx(s.hp), cy: sy(Math.min(Y1, s.pwr)), r: 4, fill: s.pwr < be ? '#6FE08A' : '#FF6E5E', stroke: '#04070C', 'stroke-width': 1.5 }));
    const lx = sx(s.hp) + (s.hp > 110 ? -8 : 8), anch = s.hp > 110 ? 'end' : 'start';
    svg.appendChild(E('text', { x: lx + (s.hp > 110 ? -4 : 4), y: sy(be) + 5, style: disp + 'font-size:13px;fill:#fff' + (slim ? ';paint-order:stroke;stroke:#0A0F17;stroke-width:4px' : ''), 'text-anchor': anch }, `BREAKEVEN ${be.toFixed(1)}¢ @ ${s.eff} J/TH`));
    svg.appendChild(E('text', { x: lx, y: sy(Math.min(Y1, s.pwr)) + 13, style: `font-family:IBM Plex Mono;font-size:${fs}px;fill:` + (s.pwr < be ? '#6FE08A' : '#FF6E5E'), 'text-anchor': anch }, `YOUR POWER ${s.pwr.toFixed(1)}¢ · ${s.pwr < be ? (slim ? 'VIABLE' : 'BELOW CURVE — VIABLE') : slim ? 'NOT VIABLE' : 'ABOVE CURVE — NOT VIABLE'}`));
    let lgx = L + 6, lgy = T + 10;
    if (slim) FLEETS.forEach((fl, i) => {      // the key sits above the plot, one line each
      const y = 27 + i * 14; svg.appendChild(E('line', { x1: 12, y1: y - 4, x2: 30, y2: y - 4, stroke: fl.col, 'stroke-width': 2.5 })); svg.appendChild(E('text', { x: 36, y, style: `font-family:IBM Plex Mono;font-size:${fs}px;fill:#E7EDF3` }, fl.lbl));
    }); else FLEETS.forEach((fl) => { svg.appendChild(E('line', { x1: lgx, y1: lgy, x2: lgx + 18, y2: lgy, stroke: fl.col, 'stroke-width': 2.5 })); svg.appendChild(E('text', { x: lgx + 22, y: lgy + 3.5, style: 'font-family:IBM Plex Mono;font-size:9px;fill:#E7EDF3' }, fl.lbl)); lgx += 150; });
  }
  function calc() {
    const s = state(), hp = s.h ? s.hp / 2 : s.hp;
    const rev = revPerMWh(hp, s.eff), pc = s.pwr * 10, m = rev - pc, be = bePerKWh(hp, s.eff);
    g('mv-rev').textContent = money(rev) + '/MWh';
    g('mv-pwr').textContent = money(pc) + '/MWh';
    g('mv-margin').innerHTML = (m < 0 ? '−' : '') + money(Math.abs(m)) + '/MWh<small>' + (rev > 0 ? Math.round((m / rev) * 100) : 0) + '%</small>';
    const row = g('mv-margin-row'); row.classList.toggle('lo', m > 0); row.classList.toggle('hi', m <= 0); row.classList.toggle('mid', false);
    g('mv-be').textContent = be.toFixed(2) + ' ¢/kWh';
    const gap = (d, ok, bad) => (Math.abs(d) < 0.05 ? '<b style="color:var(--amber)">at breakeven</b> — power alone eats the entire hashprice.' : d > 0 ? `<b style="color:var(--green)">${d.toFixed(1)} ¢ of headroom</b> — ${ok}` : `<b style="color:var(--red)">${Math.abs(d).toFixed(1)} ¢ under water</b> — ${bad}`);
    let v = '<span class="k">Read against Duke Energy Ohio household rates, for scale' + (s.h ? ' · 2028 HALVING APPLIED' : '') + '</span>';
    v += `Standard offer <b>${RATES.std} ¢</b>: ` + gap(be - RATES.std, 'power alone would clear at this rate.', 'power alone would lose money at this rate.');
    v += `<br>Cheapest household offer <b>${RATES.low} ¢</b>: ` + gap(be - RATES.low, 'power alone would clear at this rate.', 'power alone would lose money at this rate.');
    v += `<br>Your all-in cost <b>${s.pwr.toFixed(1)} ¢</b>: ` + (m > 0 ? `viable with <b>${money(m)}/MWh</b> of power-only margin — the BTM / stranded-interconnection lane.` : '<b style="color:var(--red)">not viable</b> at this hashprice and efficiency.');
    g('mv-verdict').innerHTML = v;
    draw(s);
  }
  const bind = (num, rng, lo, hi, d) => { const sync = (v) => { v = clamp(v, lo, hi, d); num.value = v; rng.value = v; calc(); }; num.addEventListener('input', () => sync(num.value)); rng.addEventListener('input', () => sync(rng.value)); };
  bind(hpI, hpR, 10, 150, 40); bind(effI, effR, 8, 40, 18); bind(pwrI, pwrR, 1, 15, 4.5);
  halv.addEventListener('change', calc);
  calc();
  let w0 = svg.clientWidth;
  new ResizeObserver(() => { if (svg.clientWidth && svg.clientWidth !== w0) { w0 = svg.clientWidth; draw(state()); } }).observe(svg.parentElement);
}

const content = await (await fetch('../data/content.json' + new URL(import.meta.url).search)).json();
initMining(content.rates);
document.documentElement.dataset.ready = '1';
