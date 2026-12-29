// The shared 3D world: data loading, layers, towers, labels, camera presets and a
// declarative scene-state applier used by both the story (Plain) and the explorer (Analyst).
import * as THREE from '../vendor/site3d.min.js';
import { Stage, LineIndex } from './stage/stage.js';
import { loadLyr, get, twice, V } from './stage/lyr.js';
import { buildLines, buildPolys, buildHatch, buildGround, lineMaterial, PAL } from './stage/layers.js';
import { buildDemand, buildSupply, buildRuler, heightKm } from './stage/towers.js';
import { buildCeiling, ceilingLabels, KM_PER_GW, VIEW_AZ } from './stage/ceiling.js';
import { Labels } from './stage/labels.js';

export const BASIS_LABEL = { disclosed: 'disclosed', filing: 'in a regulatory filing', reported: 'press-reported', planned: 'announced / at completion', requested: 'requested (“up to”)', floor: 'at least (floor value)', none: 'not disclosed' };
// one formatter per number of decimals: making a new one for every number is slow on a phone
const digits = [0, 1, 2].map((d) => new Intl.NumberFormat('en-US', { maximumFractionDigits: d }));
export const fmt = (n) => (n >= 1000 ? digits[2].format(n / 1000) + ' GW' : (n < 10 ? digits[1].format(n) : digits[0].format(Math.round(n))) + ' MW');
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const short = (p) => (p.plain?.name || p.name).replace(/\s*\(.*?\)\s*/g, ' ').replace(/^"|"$/g, '').trim();
export const json = async (u) => (await get(u)).json();
const ODDS_COLOR = { verylikely: [0x6fe08a, 0.5], likely: [0x6fe08a, 0.3], even: [0xffb640, 0.32], unlikely: [0xff6e5e, 0.28], lowconf: [0x8aa6d6, 0.25] };

const lyr = (n) => loadLyr(`data/geo/${n}.lyr`);
// The two screen shapes css/app.css also tells apart: a phone (or a narrow window), and a phone on its side. The largest phones are
// just under 1000 px wide on their side; a wider touch screen that is short is a tablet with its keyboard up, and one under 560 px
// is an upright phone with its keyboard up. Both stay as they are.
export const phoneMQ = matchMedia('(max-width: 899px), (max-width: 1000px) and (max-height: 500px) and (pointer: coarse)');
export const sideMQ = matchMedia('(min-width: 560px) and (max-width: 899px) and (max-height: 500px), (min-width: 560px) and (max-width: 1000px) and (max-height: 500px) and (pointer: coarse)');
/** The map sits above the text (a phone held upright), not beside it. */
export const stacked = () => phoneMQ.matches && !sideMQ.matches;
/** Hand the page back for a moment, so a tap or scroll is answered between pieces of start-up work. */
export const pause = () => new Promise((r) => setTimeout(r));

/**
 * The map downloads, in two waves. `first` is what every opening view shows. `rest` is asked for the moment the first
 * wave is in, so it never slows it down; each part then joins the map as it lands. `content`: the promise app.js made.
 */
export function loadMapData(content) {
  const first = Promise.all([content, lyr('ground'), lyr('states'), lyr('rivers'), lyr('places'), json('data/geo/points.json'),
    twice(() => new THREE.TextureLoader().loadAsync('data/geo/relief.webp' + V))]);
  const rest = {};
  const after = (id, load) => { rest[id] = first.then(load); rest[id].catch(() => {}); };      // reported in buildWorld
  const file = (id) => json(`data/geo/${id}.json`);
  after('manifest', () => file('manifest'));      // the source notes: small, and every card quotes them
  for (const id of ['counties', 'transmission']) after(id, () => lyr(id));
  after('plants', () => file('plants'));
  for (const id of ['territories', 'roads', 'gas', 'aquifer']) after(id, () => lyr(id));
  return { first, rest };
}

export async function buildWorld(host, { reduced, mobile, data }) {
  const [content, ground, statesL, rivers, places, points, relief] = await data.first;
  const L = { ground, states: statesL, rivers, places };      // the second wave is added as it lands
  await pause();
  // extent of the map in km (x east, z = -north): panning stays inside it
  const bounds = (() => {
    const gp = L.ground.arrays.g_pos, q = L.ground.q; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < gp.length; i += 2) { const x = gp[i] * q, y = gp[i + 1] * q; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return { x0: x0 - 10, x1: x1 + 10, z0: -y1 - 10, z1: -y0 + 10 };
  })();
  const stage = new Stage(host, { reducedMotion: reduced, mobile });
  const W = stage.world;
  const projects = content.projects;
  const byId = Object.fromEntries(projects.map((p) => [p.id, p]));

  // ---------------- layers registry
  const zoneColor = { aep_ohio: PAL.teal, duke: PAL.amber, aes_ohio: PAL.slate, firstenergy: 0xb48cff };
  const layers = {};
  const add = (id, obj, opts) => { W.add(obj); layers[id] = { id, obj, ...opts }; obj.visible = !!opts.on; };
  add('ground', buildGround(L.ground, relief), { label: 'Terrain (shaded relief)', group: 'Base', on: true, src: 'relief' });
  const states = new THREE.Group();
  states.add(buildPolys(L.states, { y: 0.03, opacity: 0.55, color: (f) => (f.state === '39' ? 0x122235 : 0x04070c) }));
  states.add(buildLines(L.states, { y: 0.35, width: 1.5, under: true, color: () => 0x7690aa }));
  add('states', states, { label: 'State lines', group: 'Base', on: true, src: 'states', swatch: '#7690AA' });
  // Layers of the second wave start as empty groups. Their line materials are made here, in drawing order (see lineMaterial).
  const mats = { counties: lineMaterial({ width: 0.8, opacity: 0.55 }) };
  add('counties', new THREE.Group(), { label: 'Counties (SW Ohio tinted)', group: 'Base', on: true, src: 'counties', swatch: '#FFB640' });
  add('rivers', buildLines(L.rivers, { y: 0.25, width: 2, under: true, color: (f) => (f.name === 'Ohio River' ? 0x3ba4d8 : 0x2c7fb0) }), { label: 'Rivers', group: 'Base', on: true, src: 'rivers', swatch: '#3BA4D8' });
  mats.roads = lineMaterial({ width: 1, opacity: 0.8 });
  add('roads', new THREE.Group(), { label: 'Interstates', group: 'Base', on: false, src: 'roads', swatch: '#4A5B6E' });
  // territories: one mesh per utility so scenes can show a subset
  const terr = new THREE.Group();
  mats.territories = Object.keys(zoneColor).map(() => lineMaterial({ width: 1.4 }));      // one each: it settles which border is on top where two meet
  add('territories', terr, { label: 'Utility territories', group: 'Who delivers power', on: false, src: 'territories', swatch: '#3CE8D0' });
  mats.tx = [lineMaterial({ width: 1.0, opacity: 0.8 }), lineMaterial({ width: 1.7 }), lineMaterial({ width: 2.8 })];      // the biggest on top
  add('transmission', new THREE.Group(), { label: 'High-voltage lines', group: 'Grid', on: true, src: 'transmission', swatch: '#7FE8DA' });
  mats.gas = lineMaterial({ width: 1.6 });
  add('gas', new THREE.Group(), { label: 'Gas pipelines', group: 'Grid', on: false, src: 'gas', swatch: '#FFB640' });
  mats.aquifer = lineMaterial({ width: 1.2 });
  add('aquifer', new THREE.Group(), { label: 'Great Miami aquifer (outline)', group: 'Water', on: false, src: 'aquifer', swatch: '#3BA4D8' });
  add('places', buildLines(L.places, { y: 0.34, width: 1.2, opacity: 0.8, color: () => 0xe7edf3 }), { label: 'City limits', group: 'Base', on: false, src: 'places', swatch: '#E7EDF3' });

  // ---------------- demand + supply
  const demand = buildDemand(projects);
  add('demand', demand.group, { label: 'Data centers (height = MW)', group: 'Demand', on: true, swatch: '#6FE08A' });
  let plants = [];
  const supply = buildSupply(plants);      // filled when the plant list is in
  add('supply', supply.group, { label: 'Power plants (height = MW)', group: 'Supply', on: false, swatch: '#C9A46A', src: 'plants' });
  const ruler = buildRuler();
  W.add(ruler);

  // ---------------- story-only pieces: votes, freeze, zones, ceiling, Lebanon marker
  const regions = content.regions;
  const placeIdx = (geoid) => L.places.features.findIndex((f) => f.geoid === geoid);
  const VOTE = ['3977322', '3962848', '3985792', '3979072'];      // Trenton, Piqua, Wilmington, Urbana
  const votes = new THREE.Group();
  votes.add(buildPolys(L.places, { y: 0.14, opacity: 0.35, color: (f) => (VOTE.includes(f.geoid) ? 0xe7edf3 : null) }));
  votes.add(buildLines(L.places, { y: 0.4, width: 2.4, under: true, color: (f) => (VOTE.includes(f.geoid) ? 0xffffff : null) }));
  votes.visible = false; W.add(votes);
  const freeze = new THREE.Group();
  freeze.add(buildHatch(L.places, { y: 0.15, opacity: 0.8, spacing: 1.2, color: (f) => (f.geoid === '3915000' ? PAL.red : null) }));
  freeze.add(buildLines(L.places, { y: 0.41, width: 2, under: true, color: (f) => (f.geoid === '3915000' ? PAL.red : null) }));
  freeze.visible = false; W.add(freeze);
  const zoneOf = {};
  for (const [z, def] of Object.entries(regions.zones || {})) for (const c of def.counties || []) zoneOf[c] = z;
  let scenario = 'base';
  const zoneOdds = (z) => content.scenarios.scenarios[scenario]?.zone?.[z]?.[0];
  let zonesCounties = null;
  const zonesHam = buildPolys(L.places, { y: 0.16, opacity: 1, color: (f) => (f.geoid === regions.zones?.Z2?.place ? 0xffffff : null) });
  const zones = new THREE.Group(); zones.add(zonesHam); zones.visible = false; W.add(zones);
  const recolor = (mesh, Lr, fn) => {
    const vf = Lr.arrays.p_vfeat, col = mesh.geometry.getAttribute('color'), c = new THREE.Color();
    for (let i = 0; i < vf.length; i++) {
      const r = fn(Lr.features[vf[i]]);
      if (!r) { col.array[4 * i + 3] = 0; continue; }
      c.set(r[0]); col.array[4 * i] = c.r; col.array[4 * i + 1] = c.g; col.array[4 * i + 2] = c.b; col.array[4 * i + 3] = r[1];
    }
    col.needsUpdate = true;
  };
  const setScenario = (s) => {
    scenario = s;
    if (zonesCounties) recolor(zonesCounties, L.counties, (f) => { const z = zoneOf[f.geoid]; return z ? ODDS_COLOR[zoneOdds(z)] : null; });
    recolor(zonesHam, L.places, (f) => (f.geoid === regions.zones?.Z2?.place ? ODDS_COLOR[zoneOdds('Z2')] : null));
    stage.invalidate();
  };
  setScenario('base');
  const na = byId.meta_prometheus;
  const cfig = (content.story?.chapters || []).find((c) => c.id === 'ceiling')?.scene?.figures
    || { requests: 30, afterTariff: 13, pending: 5.6, peakLo: 8, peakHi: 10.5 };
  const ceiling = new THREE.Group(); ceiling.visible = false; W.add(ceiling);      // filled with the territories, whose shape it uses
  mats.ceiling = lineMaterial({ width: 1.6, under: true });
  const leb = points.lebanon_interconnect;
  const lebMark = new THREE.Mesh(new THREE.RingGeometry(3, 4.2, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: PAL.amber, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide }));
  lebMark.position.set(leb.x, 0.6, -leb.y); lebMark.visible = false; lebMark.renderOrder = 9; W.add(lebMark);

  // ---------------- the second wave: each part joins the map when its file is in
  const manifest = { layers: {} };
  const joined = new Set();             // told each time a part has joined: (id) => void
  const join = (id, ...objs) => layers[id].obj.add(...objs);
  const parts = {
    counties(d) {
      L.counties = d;
      join('counties', buildPolys(d, { y: 0.06, opacity: 0.1, color: (f) => (f.region === 'sw' ? PAL.amber : f.region === 'nky' ? PAL.slate : null) }),
        buildLines(d, { y: 0.2, mat: mats.counties, color: () => 0x2a3b4e }));
      zonesCounties = buildPolys(d, { y: 0.08, opacity: 1, color: () => 0xffffff });
      zones.add(zonesCounties);
      setScenario(scenario);
    },
    transmission(d) {
      L.transmission = d;
      join('transmission', buildLines(d, { y: 0.4, mat: mats.tx[0], color: (f) => (f.kv < 300 ? 0x3f9c91 : null) }),
        buildLines(d, { y: 0.45, mat: mats.tx[1], color: (f) => (f.kv >= 300 && f.kv < 480 ? 0x7fe8da : null) }),
        buildLines(d, { y: 0.5, mat: mats.tx[2], color: (f) => (f.kv >= 480 ? 0xe6fffb : null) }));
    },
    territories(d) {
      L.territories = d;
      d.features.forEach((f, i) => {
        const sub = new THREE.Group(), own = (g, j) => (j === i ? zoneColor[f.id] ?? null : null);
        sub.add(buildPolys(d, { y: 0.1, opacity: 0.16, color: own }), buildLines(d, { y: 0.3, width: 1.4, mat: mats.territories[i], color: own }));
        sub.userData.zone = f.id;
        join('territories', sub);
      });
      const c = buildCeiling(d, { x: na.x, y: na.y }, cfig, mats.ceiling);
      Object.assign(ceiling.userData, c.userData);
      ceiling.add(...c.children);
    },
    roads(d) { join('roads', buildLines(d, { y: 0.22, mat: mats.roads, color: () => 0x4a5b6e })); },
    gas(d) { L.gas = d; join('gas', buildLines(d, { y: 0.55, mat: mats.gas, color: (f) => (/inter/i.test(f.type || '') ? PAL.amber : 0xa77a33) })); },
    aquifer(d) {
      join('aquifer', buildHatch(d, { y: 0.12, color: () => 0x3ba4d8, opacity: 0.55 }), buildLines(d, { y: 0.32, mat: mats.aquifer, color: () => 0x3ba4d8 }));
    },
    plants(d) {
      plants = d.plants;
      for (const p of projects.filter((q) => q.kind === 'onsite_power' && q.x != null && q.mw.value != null)) {
        plants.push({ id: p.id, project: p.id, name: p.name, owner: p.ledger?.sub || '', state: 'OH', county: p.ledger?.loc || '',
          x: p.x, y: p.y, status: 'planned', mw: p.mw.value, fuel: 'gas', planned_year: null });
      }
      buildSupply(plants, supply);
    },
    manifest(d) { Object.assign(manifest, d); },
  };
  let go;
  const firstPicture = new Promise((r) => { go = r; });      // parts wait for it, so building them never holds it up
  /** Resolves when every part is in, with the names of any that could not be loaded. The map works without them. */
  const complete = Promise.all(Object.entries(parts).map(([id, build]) => {
    const add = async () => {
      const d = await data.rest[id];
      await firstPicture;
      await pause();
      build(d);
      stage.invalidate();
      joined.forEach((f) => f(id));
    };
    const name = { plants: 'Power plants', manifest: 'Source notes' }[id] || layers[id].label;
    // a download that stalls is reported after a minute; if it still arrives, it joins the map all the same
    const stalled = data.first.then(() => new Promise((r) => setTimeout(r, 60000, name)));
    return Promise.race([add().then(() => null, (e) => { console.error(e); return name; }), stalled]);
  })).then((r) => r.filter(Boolean));

  // ---------------- picking indexes (made on the first tap that needs them)
  let txIndex = null, gasIndex = null;
  const polyPick = (Lr, x, y, only) => {
    if (!Lr) return null;
    const pos = Lr.arrays.p_pos, idx = Lr.arrays.p_idx, vf = Lr.arrays.p_vfeat, q = Lr.q;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      if (only && !only(Lr.features[vf[a]])) continue;
      const ax = pos[2 * a] * q, ay = pos[2 * a + 1] * q, bx = pos[2 * b] * q, by = pos[2 * b + 1] * q, cx = pos[2 * c] * q, cy = pos[2 * c + 1] * q;
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (!d) continue;
      const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
      if (l1 >= 0 && l2 >= 0 && l1 + l2 <= 1) return Lr.features[vf[a]];
    }
    return null;
  };

  // ---------------- labels
  const labels = new Labels(host);
  labels.onChange = () => { stage._camDirty = true; stage.invalidate(); };
  const city = (name) => L.places.features.find((f) => f.name === name);
  const clusterHeight = (c) => demand.tall.filter((u) => u.p.cluster === c).reduce((a, u) => a + u.h, 0);
  const towerTop = (t) => () => new THREE.Vector3(t.cur.x, t.cur.y + (t.stacked ? clusterHeight(t.p.cluster) - t.base : t.h) + 1, t.cur.z);
  const plantByName = (re) => [...supply.ghost, ...supply.live].find((p) => re.test(p.name));
  function labelFor(spec, opts = {}) {
    if (spec.startsWith('city:')) {
      const f = city(spec.slice(5)); if (!f) return null;
      return { id: spec, pos: new THREE.Vector3(f.label[0], 0.5, -f.label[1]), text: f.name, cls: 'city', pri: opts.pri ?? 20, force: opts.force };
    }
    if (spec.startsWith('plant:')) {
      const p = plantByName(new RegExp(spec.slice(6), 'i')); if (!p) return null;
      return { id: spec, pos: () => new THREE.Vector3(p.cur.x, p.h + 1, p.cur.z), text: p.name, sub: `${p.status === 'retired' ? 'retired ' + (p.retired_year || '') + ' · ' : ''}${fmt(p.mw)}`, pri: 80, force: true };
    }
    if (spec === 'node:lebanon') return { id: spec, pos: new THREE.Vector3(leb.x, 1, -leb.y), text: 'Lebanon interconnect area', sub: 'seven interstate pipelines meet', pri: 80, force: true, cls: 'sel' };
    const t = demand.tall.find((u) => u.p.id === spec);
    if (t) {
      const stackedHead = t.stacked;
      return { id: spec, pos: towerTop(t), text: stackedHead ? 'New Albany cluster' : short(t.p),
        sub: stackedHead ? `${demand.tall.filter((u) => u.p.cluster === t.p.cluster).length} stacked + rings` : `${fmt(t.p.mw.value)}${t.p.mw.basis === 'floor' ? '+' : ''} · ${BASIS_LABEL[t.p.mw.basis]}`,
        pri: opts.pri ?? 90, force: opts.force ?? false, cls: opts.cls ?? 'sel' };
    }
    const r = demand.ringItems.find((u) => u.p.id === spec);
    if (r) return { id: spec, pos: r.cur, text: short(r.p), sub: 'power use not disclosed', pri: opts.pri ?? 85, force: opts.force ?? false, cls: 'q' };
    return null;
  }
  // 1 GW is always labelled; the other ticks give way when the ruler is too short on screen to label them all
  const TICK_PRI = { 1000: 130, 2000: 125, 500: 120, 1500: 110, 250: 105 };
  const rulerDefs = () => (ruler.visible ? ruler.userData.ticks.map((t) => ({ id: 'tick' + t, pos: () => ruler.position.clone().add(new THREE.Vector3(3.2, heightKm(t), 0)), text: fmt(t), cls: 'tick', pri: TICK_PRI[t] ?? 90, force: t === 1000 })) : []);

  // ---------------- camera presets (portrait-aware, fitted to the free area)
  const fitDist = (km, fov = 38) => {
    const safe = stage.safe ? stage.safe.l + stage.safe.r : 0;
    const aspect = Math.max(stage.width - safe, 200) / stage.height;
    const hf = 2 * Math.atan(Math.tan((fov * Math.PI) / 360) * aspect);
    return Math.min(Math.max((km / 2) / Math.tan(hf / 2), 30), 1090);
  };
  const portrait = () => stage.width < stage.height * 0.9;
  const VIEWS = {
    // a tall, narrow stage (phone in explore mode) can't fit the state with a normal lens: widen it
    state: () => {
      const fov = stage.width < stage.height * 0.6 ? 52 : 38;
      return { target: [portrait() ? 9 : 10, portrait() ? 4 : 10], dist: fitDist(portrait() ? 440 : 470, fov), az: portrait() ? 0.05 : 0.32, pol: portrait() ? 0.6 : 0.92, fov };
    },
    sw: () => ({ target: [-112, portrait() ? 95 : 110], dist: fitDist(portrait() ? 190 : 250), az: 0.42, pol: portrait() ? 0.72 : 0.98 }),
    // the 30 GW tower (90 km tall at this scale) centred, filling most of the frame
    ceiling: () => {
      const s = portrait() ? 18 : 0;       // phones: slide the tower left to leave room for its labels
      return { target: [na.x + s * Math.cos(VIEW_AZ), -na.y - s * Math.sin(VIEW_AZ), 42], dist: fitDist(portrait() ? 160 : 200), az: VIEW_AZ, pol: portrait() ? 1.2 : 1.1 };
    },
    clermont: () => ({ target: [-125, 120], dist: fitDist(portrait() ? 110 : 150), az: 0.5, pol: portrait() ? 0.8 : 1.0 }),
    lebanon: () => ({ target: [leb.x, -leb.y + 10], dist: fitDist(portrait() ? 130 : 170), az: 0.3, pol: portrait() ? 0.75 : 0.95 }),
  };
  function cameraFor(cam) {
    if (cam.preset) return VIEWS[cam.preset]();
    const p = byId[cam.focus];
    const tgt = [p.x + (portrait() ? 0 : cam.dist * 0.08), -p.y, cam.ty || 0];
    return { target: tgt, dist: portrait() ? cam.dist * 1.35 : cam.dist, az: cam.az ?? 0.4, pol: cam.pol ?? 0.95 };
  }

  // ---------------- responsive footprints + labels after each camera change
  let lastMin = 0;
  stage.onCamera.add(() => {
    const kpp = stage.kmPerPixel();
    const min = Math.min(Math.max(kpp * 7, 0.25), 9);
    if (Math.abs(min - lastMin) / (lastMin || 1) > 0.06) {
      lastMin = min; demand.minSide = min; supply.radius = Math.min(Math.max(kpp * 3.2, 0.2), 5);
      demand.update(); supply.update();
      const rs = Math.min(Math.max((kpp * 1.6) / 0.18, 0.15), 4);
      ruler.scale.set(rs, 1, rs);
      stage.invalidate();
    }
    if (ruler.visible && ruler.userData.anchor) positionRuler();
    labels.update(stage.camera, stage.width, stage.height);
  });

  // ---------------- layer fades
  const fadeState = new Map(), fades = new Map();      // how far a layer has faded; the fade now running
  function materialsOf(obj) { const ms = []; obj.traverse((o) => { const m = o.material; if (m) (Array.isArray(m) ? m : [m]).forEach((x) => ms.push(x)); }); return ms; }
  function setLayer(id, on, fade = true) {      // a layer still on its way shows as soon as it is in
    const l = layers[id]; if (!l) return;
    const obj = l.obj;
    if (!fade || stage.reducedMotion || id === 'demand' || id === 'supply' || id === 'ground') {
      if (fades.has(id)) { stage.tweens.delete(fades.get(id)); fades.delete(id); fadeState.delete(id); materialsOf(obj).forEach((m) => { m.opacity = m.userData.base ?? m.opacity; }); }
      obj.visible = on; return;
    }
    if (on === obj.visible && !fadeState.has(id)) return;
    const ms = materialsOf(obj);
    ms.forEach((m) => { if (m.userData.base == null) m.userData.base = m.opacity; });
    const from = obj.visible ? (fadeState.get(id) ?? 1) : 0;
    stage.tweens.delete(fades.get(id));      // or the older one would end by hiding what this one shows
    obj.visible = true;
    const tw = stage.tween(650, (e) => {
      const k = from + ((on ? 1 : 0) - from) * e;
      fadeState.set(id, k);
      ms.forEach((m) => { m.opacity = m.userData.base * k; });
    }, () => { fadeState.delete(id); fades.delete(id); if (!on) obj.visible = false; ms.forEach((m) => { m.opacity = m.userData.base; }); });
    fades.set(id, tw);
    return tw;
  }

  // ---------------- scene state (used by story chapters)
  /** State lines and rivers: a quiet background in the story, below the shaded areas; in their own colors in the explorer. */
  const quiet = (on) => ['states', 'rivers'].forEach((id) => layers[id].obj.traverse((o) => { if (o.userData.lineMaterial) o.userData.lineMaterial.transparent = !on; }));
  let arrangement = 'map';
  // the MW ruler stands a fixed on-screen distance to the left of its tower, whatever the zoom
  function placeRulerAt(p) {
    if (!p) { ruler.visible = false; ruler.userData.anchor = null; return; }
    const t = demand.tall.find((u) => u.p.id === p.id);
    ruler.userData.anchor = { x: p.x, z: -p.y, side: t ? t.trueSide : 0 };
    positionRuler();
    ruler.visible = true;
  }
  function positionRuler() {
    const a = ruler.userData.anchor; if (!a) return;
    const off = Math.max(a.side, demand.minSide) / 2 + stage.kmPerPixel() * 46;
    ruler.position.set(a.x - off, 0, a.z);
    // flip to the right of the tower when the left side would be off-screen (narrow phones, towers near the edge)
    const v = ruler.position.clone().project(stage.camera);
    const leftPx = (v.x + 1) / 2 * stage.width - (stage.safe?.l || 0);
    if (leftPx < 36) ruler.position.set(a.x + off, 0, a.z);
  }
  function applyScene(sc, { instant = false, still = false } = {}) {      // still: leave the camera where it is
    const want = new Set(sc.layers || []);
    quiet(true);
    for (const id of Object.keys(layers)) setLayer(id, want.has(id), !instant);
    // territories subset
    terr.children.forEach((sub) => { sub.visible = !sc.territories || sc.territories.includes(sub.userData.zone); });
    // plant subset
    const sup = sc.supply || ['op', 'retired', 'planned'];
    supply.meshes[0].visible = sup.includes('op'); supply.meshes[1].visible = sup.includes('retired'); supply.meshes[2].visible = sup.includes('planned');
    const ex = new Set(sc.extras || []);
    ceiling.visible = ex.has('ceiling'); votes.visible = ex.has('votes'); freeze.visible = ex.has('freeze'); zones.visible = ex.has('zones'); lebMark.visible = ex.has('lebanon');
    demand.setHighlight(sc.highlight || []);
    // ruler
    const focus = sc.camera?.focus ? byId[sc.camera.focus] : null;
    if (sc.ruler === 'mw') placeRulerAt(focus || byId.mila); else ruler.visible = false;
    const badge = document.getElementById('scale-badge');
    if (badge) {
      if (ex.has('ceiling')) { badge.hidden = false; badge.textContent = `Scale changed for this view: 1 GW = ${KM_PER_GW} km tall`; }
      else if (ex.has('to-scale')) { badge.hidden = false; badge.textContent = 'Footprint drawn to scale · height: 1 GW = 40 km'; }
      else badge.hidden = true;
    }
    // labels
    // earlier labels in the list win collisions; the first one is always shown
    let defs = (sc.labels || []).map((s, i) => labelFor(s, { pri: 200 - i * 10, force: i === 0 })).filter(Boolean);
    if (ex.has('ceiling') && ceiling.userData.figures) defs = defs.concat(ceilingLabels(ceiling, stage.camera, portrait() || stage.height < 620));
    if (sc.ruler === 'mw') defs = defs.concat(rulerDefs());
    labels.set(defs);
    if (sc.camera && !still) stage.fly(cameraFor(sc.camera), !instant);
    else labels.update(stage.camera, stage.width, stage.height);      // the camera stands still: no blink while the next frame is drawn
    stage.invalidate();
  }

  function applyExtrasOff() {
    quiet(false);
    ceiling.visible = votes.visible = freeze.visible = zones.visible = lebMark.visible = false;
    terr.children.forEach((sub) => { sub.visible = true; });
    supply.meshes.forEach((m) => { m.visible = true; });
    demand.setHighlight([]);
    const badge = document.getElementById('scale-badge'); if (badge) badge.hidden = true;
  }

  function showZones(on) { zones.visible = on; stage.invalidate(); }

  const world = {
    stage, bounds, content, manifest, points, L, layers, projects, byId, demand, supply, ruler, labels, joined, complete, firstPictureDone: go,
    get plants() { return plants; },
    get txIndex() { return (txIndex ||= L.transmission && new LineIndex(L.transmission)); },
    get gasIndex() { return (gasIndex ||= L.gas && new LineIndex(L.gas)); },
    polyPick, VIEWS, cameraFor, setLayer, applyScene, applyExtrasOff, setScenario, showZones, labelFor, rulerDefs, placeRulerAt,
    get scenario() { return scenario; }, get arrangement() { return arrangement; }, set arrangement(v) { arrangement = v; },
    towerTop, clusterHeight, fitDist,
  };
  return world;
}
