// Analyst explorer: layer panel, inspector, legend, lineup, project list, picking.
// Also provides pick handling for the Plain "explore the map yourself" mode (plain inspector card).
import * as THREE from '../vendor/site3d.min.js';
import { STATUS_COLOR, STATUS_LABEL, FUEL_COLOR, KM_PER_MW, CAP_MW, heightKm } from './stage/towers.js';
import { BASIS_LABEL, fmt, esc, short, phoneMQ, sideMQ } from './world.js';

const KIND_LABEL = { data_center: 'Data center', onsite_power: 'On-site power plant (for data centers)', site: 'Former power-plant site', node: 'Gas infrastructure', zone: 'Assessment zone' };
const $ = (s) => document.querySelector(s);

export function initExplorer(world, { reduced }) {
  const { stage, layers, demand, supply, ruler, labels, manifest, projects } = world;
  const S = { selected: null, back: null, on: {}, region: 'all', basis: new Set(['solid', 'striped', 'outline', 'floor', 'none']), zones: false, scen: 'base' };
  const BASIS_GROUP = { disclosed: 'solid', filing: 'solid', reported: 'striped', planned: 'striped', requested: 'outline', floor: 'floor', none: 'none' };
  for (const id of Object.keys(layers)) S.on[id] = !!layers[id].on;      // what the map opens with, whatever the story shows right now
  const insp = $('#inspector');
  const HINT = insp.innerHTML;                       // what the inspector says when nothing is open
  const closeBtn = $('#insp-close');
  const bodyIs = (c) => document.body.classList.contains(c);

  // ---------------- labels for the explore map
  const cityDefs = world.L.places.features.filter((f) => f.state === '39' || f.state === '21').map((f) => ({
    id: 'city:' + f.geoid, pos: new THREE.Vector3(f.label[0], 0.5, -f.label[1]), text: f.name, cls: 'city',
    pri: ['Cincinnati', 'Columbus', 'Dayton', 'Cleveland', 'Toledo'].includes(f.name) ? 30 : 6,
  }));
  function mapLabelDefs() {
    const defs = [];
    for (const t of demand.tall) {
      if (t.stacked && t.base > 0) continue;
      const isSel = S.selected && (S.selected === t.p.id || (t.stacked && demand.tall.some((u) => u.p.cluster === t.p.cluster && u.p.id === S.selected)));
      const sub = t.stacked ? `${demand.tall.filter((u) => u.p.cluster === t.p.cluster).length} projects stacked` : `${fmt(t.p.mw.value)}${t.p.mw.basis === 'floor' ? '+' : ''}`;
      defs.push({ id: t.p.id, pos: world.towerTop(t), text: t.stacked ? 'New Albany cluster' : short(t.p), sub, cls: isSel ? 'sel' : '', force: !!isSel,
        pri: (isSel ? 500 : 0) + 50 + Math.min(40, t.p.mw.value / 50) + (t.p.region === 'sw' ? 20 : 0) });
    }
    for (const it of demand.ringItems) {
      const isSel = S.selected === it.p.id;
      defs.push({ id: it.p.id, pos: it.cur, text: short(it.p), sub: 'MW not disclosed', cls: isSel ? 'sel' : 'q', force: isSel, pri: (isSel ? 500 : 0) + (it.p.region === 'sw' ? 55 : 25) });
    }
    return defs.concat(cityDefs, world.rulerDefs());
  }

  // ---------------- lineup
  const lineupOrder = demand.tall.slice().sort((a, b) => b.p.mw.value - a.p.mw.value);
  const spacing = 16;
  const x0 = -((lineupOrder.length + demand.ringItems.length) * spacing) / 2;
  lineupOrder.forEach((t, i) => { t.line = new THREE.Vector3(x0 + i * spacing, 0, 360); });
  demand.ringItems.forEach((it, i) => { it.line = new THREE.Vector3(x0 + (lineupOrder.length + i) * spacing, 0.25, 360); });
  const SURE = { disclosed: 'disclosed', filing: 'filed', reported: 'reported', planned: 'announced', requested: 'requested', floor: 'at least' };
  const lineupLabels = () => {
    // Small screens: one line per bar, steeper the closer the bars stand; if even that is too tight, every other name.
    const n = lineupOrder.length + demand.ringItems.length, free = Math.max(stage.width - (stage.safe ? stage.safe.l + stage.safe.r : 0), 200);
    const gap = (free * spacing) / ((n * spacing + 40) * 1.08), LINE = 17.5, line = phoneMQ.matches;
    const rot = line ? Math.round(Math.min(65, Math.max(38, (Math.asin(Math.min(LINE / gap, 1)) * 180) / Math.PI))) : 38, thin = line && gap < LINE / Math.sin((65 * Math.PI) / 180);
    const say = (b) => (thin ? SURE[b] : BASIS_LABEL[b]);
    const defs = lineupOrder.map((t) => ({ id: t.p.id, pos: () => new THREE.Vector3(t.cur.x, t.h + 1.5, t.cur.z), text: short(t.p), sub: `${fmt(t.p.mw.value)}${t.p.mw.basis === 'floor' ? '+' : ''} · ${say(t.p.mw.basis)}`, pri: 60, rot, line, thin }));
    demand.ringItems.forEach((it) => defs.push({ id: it.p.id, pos: () => it.cur.clone().add(new THREE.Vector3(0, 1.5, 0)), text: short(it.p), sub: thin ? '' : 'MW not disclosed', cls: 'q', pri: 40, rot, line, thin }));
    return defs.concat(world.rulerDefs());
  };
  function placeRuler() {
    if (world.arrangement === 'lineup') { ruler.userData.anchor = null; ruler.position.set(x0 - 16, 0, 360); ruler.visible = true; return; }
    world.placeRulerAt(S.selected ? world.byId[S.selected] : world.byId.mila);
  }
  function arrange(mode) {
    if (mode === world.arrangement) return;
    world.arrangement = mode;
    document.querySelectorAll('[data-arr]').forEach((b) => { const on = b.dataset.arr === mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    const from = demand.tall.map((t) => t.cur.clone()), fromR = demand.ringItems.map((it) => it.cur.clone());
    const to = demand.tall.map((t) => (mode === 'lineup' ? t.line : t.map)), toR = demand.ringItems.map((it) => (mode === 'lineup' ? it.line : it.map));
    stage.tween(1400, (e) => {
      demand.tall.forEach((t, i) => t.cur.lerpVectors(from[i], to[i], e));
      demand.ringItems.forEach((it, i) => it.cur.lerpVectors(fromR[i], toR[i], e));
      demand.update(); placeRuler();
    }, () => { labels.set(mode === 'lineup' ? lineupLabels() : mapLabelDefs()); stage.invalidate(); });
    if (mode === 'lineup') {
      Object.entries(layers).forEach(([id, l]) => { if (id !== 'demand') l.obj.visible = false; });
      const w = (lineupOrder.length + demand.ringItems.length) * spacing + 40;
      const safe = stage.safe ? stage.safe.l + stage.safe.r : 0;
      const aspect = Math.max(stage.width - safe, 200) / stage.height, vf = (22 * Math.PI) / 180;
      const hf = 2 * Math.atan(Math.tan(vf / 2) * aspect);
      stage.fly({ target: [-10, 360, 26], dist: (w / 2) / Math.tan(hf / 2) * 1.08, az: 0, pol: 1.4, fov: 22 });
      labels.set([]);
    } else {
      Object.entries(layers).forEach(([id, l]) => { l.obj.visible = !!S.on[id]; });
      stage.fly({ fov: 38, ...world.VIEWS.state() });
    }
  }

  // ---------------- inspector content (analyst + plain variants)
  const srcLine = (lid) => {
    const m = manifest.layers[lid]; if (!m) return '';
    const s = m.sources[0];
    return `<div class="src"><b>Source:</b> ${esc(s.publisher)} — ${esc(s.title)} (${esc(s.data_period || '')}; retrieved ${esc(s.retrieved || '')}). ${esc(s.license)}.${m.caveats.length ? '<br><b>Caveats:</b> ' + m.caveats.map(esc).join(' ') : ''}</div>`;
  };
  function projectHTML(p, plain) {
    const mw = p.mw.value != null ? `${fmt(p.mw.value)}${p.mw.basis === 'floor' ? '+' : ''} <span class="muted">(${BASIS_LABEL[p.mw.basis]})</span>` : '<span class="muted">not disclosed</span>';
    if (plain) {
      const pl = p.plain || {};
      return `<div class="kind">${esc(KIND_LABEL[p.kind] || '')}</div><h3>${esc(pl.name || short(p))}</h3><span class="st ${p.status}">${esc(STATUS_LABEL[p.status])}</span>
        <p><b>Power:</b> ${mw}</p>${pl.plain ? `<p>${esc(pl.plain)}</p>` : ''}${pl.contested ? `<p class="flagp"><b>${esc(pl.flag || 'Note')}:</b> ${esc(pl.contested)}</p>` : ''}`;
    }
    const rows = (p.map?.rows || []).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
    return `<div class="kind">${esc(KIND_LABEL[p.kind] || p.kind)}</div><h3>${esc(p.name)}</h3>
      <span class="st ${p.status}">${esc(STATUS_LABEL[p.status])}</span>
      <dl><dt>Power</dt><dd>${mw}</dd>${p.acres ? `<dt>Land</dt><dd>${p.acres.value.toLocaleString('en-US')} acres</dd>` : ''}
      ${p.ledger ? `<dt>Where</dt><dd>${esc(p.ledger.loc)}</dd>` : ''}${rows}</dl>
      ${p.ledger?.notes ? `<p>${esc(p.ledger.notes)}</p>` : ''}
      ${p.location.precision !== 'exact' ? `<span class="flag">Location: ${esc(p.location.precision)}${p.location.note ? ' — ' + esc(p.location.note) : ''}</span>` : ''}
      <div class="src">${p.sources?.length ? '<b>Sources:</b> ' + p.sources.map(esc).join(' · ') : '<b>Source:</b> carried over from the v6 research base (see the Analyst evidence); primary links to be attached on re-verification.'}</div>`;
  }
  function plantHTML(p) {
    const st = { op: 'Operating', retired: `Retired${p.retired_year ? ' (' + p.retired_year + ')' : ''}`, planned: `Planned${p.planned_year ? ' (' + p.planned_year + ')' : ''}` }[p.status];
    return `<div class="kind">Power plant · ${esc(p.fuel)}</div><h3>${esc(p.name)}</h3>
      <dl><dt>Status</dt><dd>${esc(st)}</dd><dt>Capacity</dt><dd>${fmt(p.mw)} nameplate</dd><dt>Owner</dt><dd>${esc(p.owner)}</dd><dt>County</dt><dd>${esc(p.county)}, ${esc(p.state)}</dd>${typeof p.id === 'number' ? `<dt>EIA plant</dt><dd>${p.id}</dd>` : ''}</dl>
      <p>Plants feed the whole regional grid, not the building next to them.</p>${srcLine('plants')}`;
  }
  const lineHTML = (kind, f) => (kind === 'tx'
    ? `<div class="kind">Transmission line</div><h3>${esc(f.kv)} kV line</h3><dl><dt>Owner</dt><dd>${esc(f.owner)}</dd>${f.from ? `<dt>From</dt><dd>${esc(f.from)}</dd>` : ''}${f.to ? `<dt>To</dt><dd>${esc(f.to)}</dd>` : ''}</dl><p>Shows where the wires are, not how much power flows.</p>${srcLine('transmission')}`
    : `<div class="kind">Gas pipeline</div><h3>${esc(f.operator)}</h3><dl><dt>Type</dt><dd>${esc(f.type)}</dd><dt>Status</dt><dd>${esc(f.status)}</dd></dl>${srcLine('gas')}`);
  const areaHTML = (kind, f) => (kind === 'territory'
    ? `<div class="kind">Utility territory</div><h3>${esc(f.name)}</h3><dl><dt>Grid zone</dt><dd>${esc(f.pjm_zone)} (derived)</dd></dl>${srcLine('territories')}`
    : `<div class="kind">County</div><h3>${esc(f.name)}</h3><dl><dt>Region</dt><dd>${f.region === 'sw' ? 'Southwest Ohio (assessment region)' : f.region === 'nky' ? 'Northern Kentucky' : '—'}</dd></dl>${srcLine('counties')}`);

  // on a phone the card is a sheet over the map: keep the target in the visible part
  function syncBottom() {
    requestAnimationFrame(() => {
      const card = bodyIs('free') ? ($('#free-card').classList.contains('on') ? $('#free-card') : null) : (bodyIs('has-card') ? $('.inspector') : null);
      stage.setSafeBottom(phoneMQ.matches && card && !sideMQ.matches ? card.offsetHeight + 14 : 0);
      if (sideMQ.matches) stage.setSafeArea(card ? card.offsetWidth + 14 : 0, 68); else if (phoneMQ.matches) world.updateSafe?.();
    });
  }
  phoneMQ.addEventListener?.('change', syncBottom);
  sideMQ.addEventListener?.('change', syncBottom);
  function show(html) {
    document.body.classList.add('has-card');
    if (bodyIs('free')) { const c = $('#free-card'); c.innerHTML = html + '<button type="button" class="xclose" aria-label="Close details and go back" title="Close ( Esc )">×</button>'; c.classList.add('on'); }
    else { insp.innerHTML = html; if (closeBtn) closeBtn.hidden = false; }
    syncBottom();
  }
  function resetCard() {
    document.body.classList.remove('has-card');
    insp.innerHTML = HINT; if (closeBtn) closeBtn.hidden = true;
    $('#free-card')?.classList.remove('on');
    syncBottom();
  }
  const pose = () => { const c = stage.controls, t = c.getTarget(new THREE.Vector3(), true); return { target: [t.x, t.z, t.y], dist: c.distance, az: c.azimuthAngle, pol: c.polarAngle }; };
  /** Close the card and highlight, and glide back to where the camera was before we zoomed in. */
  function clearSelection() {
    const back = S.back; S.back = null;
    select(null);
    resetCard();
    if (back && world.arrangement === 'map') stage.fly(back);
  }
  function select(p, fly = true) {
    S.selected = p ? p.id : null;
    demand.setHighlight(S.selected ? [S.selected] : []);
    if (p) {
      show(projectHTML(p, document.body.classList.contains('plain')));
      if (fly && world.arrangement === 'map' && p.x != null) {
        if (!S.back) S.back = pose();
        stage.fly({ target: [p.x + (portrait() ? 0 : 20), -p.y], dist: 170, az: stage.controls.azimuthAngle, pol: 0.95 });
      }
    }
    placeRuler();
    if (world.arrangement === 'map') labels.set(mapLabelDefs());
    stage.invalidate();
    saveURL();
    api.onSelect?.(S.selected);
  }

  // ---------------- pointer: hover tooltip + click-to-inspect (only when interactive)
  const tip = $('#tooltip');
  const interactive = () => document.body.classList.contains('analyst') || document.body.classList.contains('free');
  const portrait = () => stage.width < stage.height * 0.9;
  const pickables = () => [demand.mesh, demand.ringMesh, ...supply.meshes].filter((m) => m.visible && m.parent.visible && m.parent.parent?.visible !== false);
  let down = null;
  stage.canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
  stage.canvas.addEventListener('pointerup', (e) => {
    if (!interactive() || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return; }
    down = null;
    const touch = e.pointerType === 'touch';
    let hit = stage.pick(e.clientX, e.clientY, pickables());
    // a fingertip is wider than a tower: if nothing is under the exact point, look in a ring around it
    for (const r of touch && !hit ? [12, 24] : []) for (let k = 0; k < 8 && !hit; k++) {
      const a = (k * Math.PI) / 4;
      hit = stage.pick(e.clientX + r * Math.cos(a), e.clientY + r * Math.sin(a), pickables());
    }
    if (hit) {
      const it = hit.item;
      if (hit.object.userData.kind === 'plant') it.project ? select(world.byId[it.project], false) : show(plantHTML(it));
      else select(it.p, false);
      stage.invalidate(); return;
    }
    const g = stage.groundPoint(e.clientX, e.clientY); if (!g) return;
    const x = g.x, y = -g.z, tol = stage.kmPerPixel() * (touch ? 18 : 8);
    if (layers.transmission.obj.visible) { const n = world.txIndex?.nearest(x, y, tol); if (n) return show(lineHTML('tx', n.feature)); }
    if (layers.gas.obj.visible) { const n = world.gasIndex?.nearest(x, y, tol); if (n) return show(lineHTML('gas', n.feature)); }
    if (layers.territories.obj.visible) { const f = world.polyPick(world.L.territories, x, y); if (f) return show(areaHTML('territory', f)); }
    const c = world.polyPick(world.L.counties, x, y); if (c) show(areaHTML('county', c));
  });
  let hoverQ = null;
  stage.canvas.addEventListener('pointermove', (e) => {
    if (!interactive() || e.buttons || e.pointerType === 'touch') { tip.classList.remove('on'); return; }
    hoverQ = e;
    requestAnimationFrame(() => {
      if (!hoverQ) return; const ev = hoverQ; hoverQ = null;
      const hit = stage.pick(ev.clientX, ev.clientY, pickables());
      const r = stage.host.getBoundingClientRect();
      if (hit) {
        const it = hit.item, name = it.p ? short(it.p) : it.name;
        const v = it.p ? (it.p.mw.value != null ? fmt(it.p.mw.value) : 'MW not disclosed') : fmt(it.mw);
        tip.textContent = `${name} · ${v}`;
        tip.style.transform = `translate(${ev.clientX - r.left + 14}px, ${ev.clientY - r.top + 12}px)`;
        tip.classList.add('on'); stage.canvas.style.cursor = 'pointer';
      } else { tip.classList.remove('on'); stage.canvas.style.cursor = ''; }
    });
  });
  document.addEventListener('click', (e) => { if (e.target.closest('#free-card .xclose')) clearSelection(); });
  closeBtn?.addEventListener('click', clearSelection);

  // ---------------- layer panel
  const groups = {};
  Object.values(layers).forEach((l) => { (groups[l.group] ||= []).push(l); });
  $('#layer-list').innerHTML = Object.entries(groups).map(([g, ls]) => `<div class="lgroup"><div class="gh">${esc(g)}</div>${ls.map((l) => `
    <div class="lrow"><input type="checkbox" id="ly-${l.id}" data-layer="${l.id}">
    <span class="sw" style="background:${l.swatch || '#7690AA'}"></span><label for="ly-${l.id}">${esc(l.label)}</label>
    ${l.src ? `<button type="button" class="info" data-src="${l.src}" aria-label="About the ${esc(l.label)} data">i</button>` : ''}</div>`).join('')}</div>`).join('');
  const syncBoxes = () => Object.keys(layers).forEach((id) => { const cb = document.getElementById('ly-' + id); if (cb) cb.checked = !!S.on[id]; });
  $('#layer-list').addEventListener('change', (e) => {
    const id = e.target.dataset.layer; if (!id) return;
    S.on[id] = e.target.checked;
    if (world.arrangement === 'map') world.setLayer(id, e.target.checked);
    renderLegend(); stage.invalidate(); saveURL();
  });
  let wanted = null;                // an (i) tapped before the source notes are in is answered when they are
  const about = (id) => {
    const m = manifest.layers[id]; wanted = m ? null : id; if (!m) return;
    show(`<div class="kind">Map data</div><h3>${esc(m.sources[0].title)}</h3><dl>${m.sources.map((s) => `<dt>Publisher</dt><dd>${esc(s.publisher)}</dd><dt>Period</dt><dd>${esc(s.data_period || '')}</dd><dt>Retrieved</dt><dd>${esc(s.retrieved || '')}</dd><dt>License</dt><dd>${esc(s.license)}</dd>`).join('')}<dt>Processing</dt><dd>${esc(m.processing)}</dd></dl>${m.caveats.map((c) => `<p>${esc(c)}</p>`).join('')}<div class="src"><b>Query:</b> <span style="word-break:break-all">${esc(m.sources[0].endpoint)}</span></div>`);
  };
  $('#layer-list').addEventListener('click', (e) => { const b = e.target.closest('.info'); if (b) about(b.dataset.src); });
  world.joined.add((id) => { if (id === 'manifest' && wanted) about(wanted); });

  // ---------------- legend
  function renderLegend() {
    const st = Object.entries(STATUS_LABEL).map(([k, v]) => `<div class="li"><span class="glyph" style="background:#${STATUS_COLOR[k].toString(16).padStart(6, '0')}"></span>${esc(v)}</div>`).join('');
    const basis = `
      <div class="li"><span class="glyph" style="background:#6FE08A"></span>Solid: MW disclosed or filed</div>
      <div class="li"><span class="glyph" style="background:repeating-linear-gradient(135deg,#6FE08A 0 3px,#2d5a38 3px 6px)"></span>Striped: press-reported / announced</div>
      <div class="li"><span class="glyph" style="border:2px solid #6FE08A"></span>Outline: requested (“up to”)</div>
      <div class="li"><span class="glyph" style="background:linear-gradient(#2d5a38,#6FE08A);border-top:2px dashed #04070C"></span>Open top: “at least” value</div>
      <div class="li"><span class="glyph" style="border:3px solid #8AA6D6;border-radius:50%"></span>Ring: MW not disclosed</div>`;
    const fuels = S.on.supply ? `<div class="lh">Power plants (cylinders)</div>${[['gas', 'Gas'], ['coal', 'Coal'], ['nuclear', 'Nuclear'], ['solar', 'Solar / wind'], ['hydro', 'Hydro']].map(([k, v]) => `<div class="li"><span class="glyph" style="background:#${FUEL_COLOR[k].toString(16).padStart(6, '0')};border-radius:50%"></span>${v}</div>`).join('')}<div class="li"><span class="glyph" style="background:rgba(200,200,200,.25);border-radius:50%"></span>Retired (ghost)</div>` : '';
    const html = `<div class="lh">Data-center status</div>${st}<div class="lh">How sure is the MW figure?</div>${basis}${fuels}
      <div class="note">Height is to scale: 1 GW = ${1000 * KM_PER_MW} km tall. Anything over ${CAP_MW / 1000} GW is cut with a break mark and labeled.</div>`;
    document.querySelectorAll('#legend, #legend-sheet').forEach((el) => { el.innerHTML = html; });
  }

  // ---------------- project list
  const listed = projects.filter((p) => ['data_center', 'onsite_power', 'site'].includes(p.kind));
  if ($('#proj-list')) $('#proj-list').innerHTML = listed.map((p) => `<button type="button" data-pid="${p.id}"><span class="pn">${esc(p.name)}</span>
    <span class="pm"><span class="st ${p.status}">${esc(STATUS_LABEL[p.status])}</span> · ${p.mw.value != null ? fmt(p.mw.value) + (p.mw.basis === 'floor' ? '+' : '') + ' (' + BASIS_LABEL[p.mw.basis] + ')' : 'MW not disclosed'} · ${esc(p.ledger?.loc || '')}</span></button>`).join('');
  $('#proj-list')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pid]'); if (!b) return;
    if (world.arrangement !== 'map') arrange('map');
    select(world.byId[b.dataset.pid], true);
    $('#stage').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
  });

  // ---------------- controls
  document.querySelectorAll('[data-arr]').forEach((b) => b.addEventListener('click', () => arrange(b.dataset.arr)));
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { if (world.arrangement !== 'map') arrange('map'); stage.fly({ fov: 38, ...world.VIEWS[b.dataset.view]() }); }));
  window.addEventListener('keydown', (e) => {
    if (e.target.closest('input,textarea')) return;
    if (e.key === 'Escape' && (bodyIs('analyst') || bodyIs('free')) && (S.selected || bodyIs('has-card'))) {
      clearSelection();
      e.stopImmediatePropagation();          // in Plain's explore mode the first Esc only closes the card; the next one leaves
    } else if (bodyIs('analyst') && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'l' || e.key === 'L')) arrange(world.arrangement === 'map' ? 'lineup' : 'map');
  });

  // ---------------- filters (region + MW basis) — collapse filtered towers/rings
  function applyFilters() {
    const f = (p) => (S.region === 'all' || p.region === S.region) && S.basis.has(BASIS_GROUP[p.mw.basis] || 'none');
    demand.filter = (S.region === 'all' && S.basis.size === 5) ? null : f;
    demand.update(); stage.invalidate();
    if (world.arrangement === 'map') labels.set(mapLabelDefs().filter((d) => { const p = world.byId[d.id]; return !p || f(p); }));
    saveURL();
  }
  document.querySelectorAll('[data-region]').forEach((b) => b.addEventListener('click', () => {
    S.region = b.dataset.region;
    document.querySelectorAll('[data-region]').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
    applyFilters();
  }));
  document.querySelectorAll('[data-basis]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.basis;
    if (S.basis.has(k) && S.basis.size > 1) S.basis.delete(k); else S.basis.add(k);
    b.classList.toggle('on', S.basis.has(k)); b.setAttribute('aria-pressed', S.basis.has(k));
    applyFilters();
  }));

  // ---------------- scenario odds on the map
  const zonesCb = $('#zones-on');
  function setZones(on) { S.zones = on; if (zonesCb) zonesCb.checked = on; world.showZones(on); saveURL(); }
  function setScen(sc) {
    S.scen = sc; world.setScenario(sc);
    document.querySelectorAll('[data-scen-a]').forEach((x) => { const on = x.dataset.scenA === sc; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
    if (!S.zones) setZones(true); else saveURL();
    api.onScen?.(sc);
  }
  zonesCb?.addEventListener('change', () => setZones(zonesCb.checked));
  document.querySelectorAll('[data-scen-a]').forEach((b) => b.addEventListener('click', () => setScen(b.dataset.scenA)));

  // ---------------- search (projects, plants, counties, cities)
  let idx = null;                 // made at the first search, and again if more places have come in since
  const buildIndex = () => {
    idx = [];
    projects.filter((p) => p.x != null || p.kind === 'site').forEach((p) => idx.push({ t: 'project', id: p.id, name: p.name, alt: (p.plain?.name || '').toLowerCase(), sub: `${KIND_LABEL[p.kind] || ''} · ${p.ledger?.loc || ''}`, keys: [p.name, p.plain?.name, p.ledger?.loc, p.ledger?.sub].filter(Boolean).join(' ').toLowerCase() }));
    world.plants.forEach((p) => { if (!p.project) idx.push({ t: 'plant', ref: p, name: p.name, sub: `Power plant · ${p.fuel} · ${fmt(p.mw)} · ${p.county || ''}, ${p.state}`, keys: `${p.name} ${p.county} ${p.owner}`.toLowerCase() }); });
    world.L.counties?.features.forEach((f) => { if (f.state === '39' || f.state === '21') idx.push({ t: 'county', ref: f, name: f.name + (f.state === '21' ? ', KY' : ''), sub: 'County', keys: `${f.name} county`.toLowerCase() }); });
    world.L.places.features.forEach((f) => idx.push({ t: 'city', ref: f, name: f.name, sub: 'City', keys: f.name.toLowerCase() }));
  };
  let allIn = false;
  world.complete.then(() => { allIn = true; });
  world.joined.add((id) => {
    if (id !== 'plants' && id !== 'counties') return;
    idx = null;
    if (!sRes.hidden) runSearch(true);       // a list that is open now has more to show
  });
  const sBox = $('#search'), sRes = $('#search-results');
  let hits = [], active = -1;
  function runSearch(keep) {
    const was = keep === true && active >= 0 ? hits[active]?.name : null;
    const q = sBox.value.trim().toLowerCase();
    if (q.length < 2) { sRes.hidden = true; sBox.setAttribute('aria-expanded', 'false'); return; }
    if (!idx) buildIndex();
    hits = idx.map((e) => ({ e, sc: e.name.toLowerCase().replace(/^"/, '').startsWith(q) || (e.alt || '').startsWith(q) ? 3 : e.keys.split(/\s+/).some((w) => w.startsWith(q)) ? 2 : e.keys.includes(q) ? 1 : 0 }))
      .filter((h) => h.sc).sort((a, b) => b.sc - a.sc || (a.e.t === 'project' ? 0 : 1) - (b.e.t === 'project' ? 0 : 1)).slice(0, 8).map((h) => h.e);
    active = hits.length ? Math.max(0, was ? hits.findIndex((h) => h.name === was) : 0) : -1;
    sRes.innerHTML = hits.length ? hits.map((h, i) => `<li role="option" id="sr-${i}" aria-selected="${i === active}" data-i="${i}">${esc(h.name)}<small>${esc(h.sub)}</small></li>`).join('') : `<li aria-disabled="true">${allIn ? 'No matches' : 'No matches yet. The map is still loading.'}</li>`;
    sRes.hidden = false; sBox.setAttribute('aria-expanded', 'true');
    sBox.setAttribute('aria-activedescendant', active >= 0 ? 'sr-' + active : '');
  }
  function closeSheet() {
    document.body.classList.remove('sheet-open');
    if (sheetBtn) { sheetBtn.setAttribute('aria-expanded', 'false'); sheetBtn.textContent = 'Search & layers'; }
  }
  function go(h) {
    if (!h) return;
    sRes.hidden = true; sBox.setAttribute('aria-expanded', 'false');
    closeSheet();
    if (world.arrangement !== 'map') arrange('map');
    if (h.t === 'project') { select(world.byId[h.id], true); return; }
    if (h.t === 'plant') {
      const p = h.ref; if (!S.on.supply) { S.on.supply = true; world.setLayer('supply', true); syncBoxes(); renderLegend(); }
      show(plantHTML(p)); if (!S.back) S.back = pose(); stage.fly({ target: [p.x, -p.y], dist: 160, az: stage.controls.azimuthAngle, pol: 0.95 }); return;
    }
    const f = h.ref;
    if (h.t === 'county') { show(areaHTML('county', f)); if (!S.back) S.back = pose(); }
    stage.fly({ target: [f.label[0], -f.label[1]], dist: h.t === 'city' ? 90 : 150, az: stage.controls.azimuthAngle, pol: 0.95 });
  }
  sBox?.addEventListener('input', () => runSearch());
  sBox?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); if (!hits.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length;
      sRes.querySelectorAll('li').forEach((li, i) => li.setAttribute('aria-selected', i === active));
      sBox.setAttribute('aria-activedescendant', 'sr-' + active);
    } else if (e.key === 'Enter') { e.preventDefault(); go(hits[active]); }
    else if (e.key === 'Escape') { sRes.hidden = true; sBox.setAttribute('aria-expanded', 'false'); }
  });
  sRes?.addEventListener('click', (e) => { const li = e.target.closest('[data-i]'); if (li) go(hits[+li.dataset.i]); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search') && sRes) sRes.hidden = true; });

  // '/' jumps to the search box (the camera keys are in nav.js)
  window.addEventListener('keydown', (e) => {
    if (bodyIs('analyst') && e.key === '/' && !e.target.closest('input,textarea,select')) { e.preventDefault(); sBox?.focus(); }
  });

  // ---------------- phone: layers/search sheet
  const sheetBtn = $('#sheet-btn');
  sheetBtn?.addEventListener('click', () => {
    const open = !document.body.classList.contains('sheet-open');
    document.body.classList.toggle('sheet-open', open); sheetBtn.setAttribute('aria-expanded', open);
    sheetBtn.textContent = open ? 'Close' : 'Search & layers';
  });

  // ---------------- URL state (analyst): #sel=..&l=..&z=1&sc=..&arr=..&f=..&b=..&cam=x,z,dist,az,pol[,lens]
  // lens: only when it is not the normal one (a tall, narrow phone sees all of Ohio through a wider lens)
  let urlT = 0;
  function saveURL() {
    if (!document.body.classList.contains('analyst')) return;
    clearTimeout(urlT);
    urlT = setTimeout(() => {
      const c = stage.controls, t = c.getTarget(new THREE.Vector3());
      const h = new URLSearchParams();
      if (S.selected) h.set('sel', S.selected);
      h.set('l', Object.keys(S.on).filter((k) => S.on[k]).join(','));
      if (S.zones) { h.set('z', '1'); h.set('sc', S.scen); }
      if (world.arrangement === 'lineup') h.set('arr', 'lineup');
      if (S.region !== 'all') h.set('f', S.region);
      if (S.basis.size < 5) h.set('b', [...S.basis].join(','));
      const lens = Math.round(stage.camera.fov);
      h.set('cam', [t.x, t.z, c.distance, c.azimuthAngle, c.polarAngle, ...(lens !== 38 ? [lens] : [])].map((v) => +v.toFixed(2)).join(','));
      try { history.replaceState(null, '', '#' + h.toString()); } catch (e) { /* ignore */ }
    }, 350);
  }
  stage.controls.addEventListener('rest', saveURL);
  function restoreURL() {
    const h = new URLSearchParams(location.hash.slice(1));
    if (!h.has('l') && !h.has('sel') && !h.has('cam')) return false;
    if (h.has('l')) { const want = new Set(h.get('l').split(',')); Object.keys(layers).forEach((id) => { S.on[id] = want.has(id); world.setLayer(id, S.on[id], false); }); syncBoxes(); renderLegend(); }
    if (h.get('f')) { S.region = h.get('f'); document.querySelectorAll('[data-region]').forEach((x) => { const on = x.dataset.region === S.region; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); }); }
    if (h.get('b')) { S.basis = new Set(h.get('b').split(',')); document.querySelectorAll('[data-basis]').forEach((x) => { const on = S.basis.has(x.dataset.basis); x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); }); }
    if (h.get('z') === '1') setScen(h.get('sc') || 'base');
    if (h.get('sel') && world.byId[h.get('sel')]) select(world.byId[h.get('sel')], false);
    if (h.get('arr') === 'lineup') arrange('lineup');
    else if (h.get('cam')) {
      const [x, z, d, az, pol, lens] = h.get('cam').split(',').map(Number);
      const fov = lens > 38 && lens <= 60 && stage.width < stage.height * 0.6 ? lens : 38;      // a wide lens is for tall screens only
      if ([x, z, d, az, pol].every(Number.isFinite)) stage.fly({ target: [x, z], dist: d, az, pol, fov }, false);
    }
    return true;
  }
  $('#copy-link')?.addEventListener('click', async () => {
    saveURL(); await new Promise((r) => setTimeout(r, 450));
    const url = location.href;
    try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch (e) { prompt('Copy this link:', url); }
  });
  function toast(t, ms = 1800) { const el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), ms); }

  /** Enter analyst explore: restore the explorer's own layer choices and labels. */
  function enter({ instant = false } = {}) {
    for (const id of Object.keys(layers)) world.setLayer(id, !!S.on[id], !instant);
    world.applyExtrasOff();
    world.setScenario(S.scen); world.showZones(S.zones);
    syncBoxes(); renderLegend();
    labels.set(mapLabelDefs());
    placeRuler();
    const restored = restoreURL();
    applyFilters();
    if (!restored) stage.fly({ fov: 38, ...world.VIEWS.state() }, !instant);
  }
  /** Plain free-explore: story layers stay, labels become the explorer's. */
  function enterFree() { labels.set(mapLabelDefs()); placeRuler(); }
  const api = { toast, enter, enterFree, select, clearSelection, arrange, mapLabelDefs, S, renderLegend, setScen, onSelect: null, onScen: null };
  return api;
}
