// Ohio Data Center Buildout — entry point. Reading content is pre-rendered in the HTML;
// this adds the 3D stage, the story (Plain) and the explorer (Analyst).
import { buildWorld, loadMapData, json, pause, phoneMQ, stacked } from './world.js';
import { initStory } from './story.js';
import { initTerms, initBill, initHandout } from './plain.js';
import { V } from './stage/lyr.js';
// explorer.js, nav.js and evidence.js are fetched when they are needed: Plain draws its first picture without them

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = matchMedia('(max-width: 899px)').matches;
const $ = (s) => document.querySelector(s);
const A = { ready: false };      // shown: when the first picture was up; ready: every part of the map is in
window.__atlas = A;   // QA hook
/** Resolves when the next frame has been drawn (or after a second: a hidden tab draws nothing). */
const drawn = () => new Promise((r) => { setTimeout(r, 1000); requestAnimationFrame(() => setTimeout(r)); });
/** Do it when the page has a moment, or after `ms` at the latest. */
const soon = (f, ms) => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: ms }) : setTimeout(f, Math.min(ms, 200)));
/** A script fetched when needed. If the download fails, or nothing comes in 20 s, it is tried once more. */
const inTime = (p) => Promise.race([p, new Promise((_, no) => setTimeout(no, 20000, new Error('no answer')))]);
const part = (url) => inTime(import(url + V)).catch(() => new Promise((r) => setTimeout(r, 400)).then(() => inTime(import(`${url}${V || '?'}&again`))));

function level() { return document.body.classList.contains('analyst') ? 'analyst' : 'plain'; }
function markLevel(lv) {
  document.body.classList.toggle('analyst', lv === 'analyst');
  document.body.classList.toggle('plain', lv !== 'analyst');
  document.querySelectorAll('.lvl button').forEach((b) => { const on = b.dataset.level === lv; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}

/** Change the layout without moving the line the reader is on. Some browsers do this themselves, some only partly, Safari not at all. */
function keepPlace(change) {
  const line = scrollY > 0 ? document.elementFromPoint(innerWidth * 0.25, innerHeight * 0.65) : null, marks = line ? [line, line.closest('section')].filter(Boolean) : [];
  const was = marks.map((m) => m.getBoundingClientRect().top);
  const r = change();
  const i = marks.findIndex((m) => m.isConnected), moved = i < 0 ? 0 : marks[i].getBoundingClientRect().top - was[i];
  if (Math.abs(moved) >= 1) scrollBy(0, moved);
  return r;
}

/** Lay out what the first view skipped, one section at a time while nothing else is going on (.quick in app.css). */
let laying = false;
async function layRest() {
  if (laying) return;
  laying = true;
  for (let s; (s = document.querySelector(level() === 'analyst' ? '.quick .evidence>section:not(.laid),.quick .site-foot:not(.laid)' : '.quick .step:not(.laid),.quick #appendix:not(.laid),.quick .site-foot:not(.laid)'));) {
    await new Promise((r) => soon(r, 250));
    keepPlace(() => s.classList.add('laid'));
  }
  laying = false;
}

async function boot() {
  // an old analyst anchor (e.g. index.html#signals), read now: the map writes its own state into the address later
  const legacyAnchor = location.hash.match(/^#(scenario|layers|projects|zones|institutions|rate|angles|signals|verify)$/);
  let readerMoved = false;
  for (const e of ['wheel', 'touchmove', 'keydown', 'mousedown']) addEventListener(e, () => { readerMoved = true; }, { once: true, passive: true });
  const contentP = json('data/content.json');
  const msg = $('#stage-msg');
  const test = document.createElement('canvas');
  const hasGL = !!(test.getContext('webgl2') || test.getContext('webgl'));
  const q = new URLSearchParams(location.search).get('lite');
  const weak = (navigator.deviceMemory && navigator.deviceMemory <= 2) || matchMedia('(prefers-reduced-data: reduce)').matches;
  const lite = !hasGL || q === '1' || (weak && q !== '0');
  const data = lite ? null : loadMapData(contentP);
  data?.first.catch(() => {});      // reported where it is awaited, in buildWorld
  // page-level features first (work even if 3D fails)
  const content = await contentP;
  initTerms(content.terms);
  // the bill calculator and the printed summary do not need the map: when there is a moment, and never later than this
  let extras = () => { extras = () => {}; initBill(content.rates); initHandout(content); };
  soon(() => extras(), 2500);
  addEventListener('beforeprint', () => extras());
  markLevel(level());
  if (lite) {
    extras();
    startLite(hasGL);
    wireLevelSwitch(null);
    return;
  }
  const world = await buildWorld($('#stage'), { reduced, mobile, data });
  await pause();
  A.world = world; A.stage = world.stage; A.demand = world.demand; A.supply = world.supply;
  let explorer = null;
  const tools = async () => {
    const [e, n] = await Promise.all([part('./explorer.js'), part('./nav.js')]);
    if (explorer) return;
    explorer = A.explorer = e.initExplorer(world, { reduced });
    n.initNav(world, { reduced });
  };
  const story = A.story = initStory(world, () => explorer, { reduced });

  const updateSafe = () => {
    const phone = phoneMQ.matches;
    // phones: the zoom / drag buttons run down the right edge, keep the map clear of them
    if (level() !== 'analyst' || phone) { world.stage.setSafeArea(0, phone && (level() === 'analyst' || document.body.classList.contains('free')) ? 68 : 0); return; }
    const lp = $('.layers').getBoundingClientRect(), rp = $('.inspector').getBoundingClientRect();
    world.stage.setSafeArea(lp.right + 8, innerWidth - rp.left + 8);
  };
  addEventListener('resize', updateSafe);
  world.updateSafe = updateSafe;

  function setLevel(lv, { instant = false } = {}) {
    markLevel(lv);
    world.stage.resize();          // the stage changes shape between Plain and Analyst
    try { localStorage.setItem('opa-level', lv); } catch (e) { /* storage blocked */ }
    try { const u = new URL(location.href); u.searchParams.set('view', lv); if (lv === 'analyst' && u.hash.startsWith('#ch=')) u.hash = ''; history.replaceState(null, '', u); } catch (e) { /* ignore */ }
    updateSafe();
    if (lv === 'analyst') {
      story.stop();
      world.stage.controls.enabled = true;
      explorer.enter({ instant });
    } else {
      world.arrangement !== 'map' && explorer.arrange('map');
      story.start({ instant });
    }
    if (A.evidence) layRest();
  }
  await pause();
  if (level() === 'analyst') await tools();
  let at = level();                          // the switch at the top already works, so this can change while things load
  if (at === 'analyst' && !explorer) { await tools(); at = level(); }
  setLevel(at, { instant: true });

  // deep links for the explorer (full URL state arrives with the explorer phase)
  const qs = new URLSearchParams(location.search);
  if (at === 'analyst') {
    (qs.get('layers') || '').split(',').filter((id) => world.layers[id]).forEach((id) => {
      explorer.S.on[id] = true; world.setLayer(id, true, false); const cb = document.getElementById('ly-' + id); if (cb) cb.checked = true;
    });
    if (qs.get('layers')) explorer.renderLegend();
    if (qs.get('sel') && world.byId[qs.get('sel')]) explorer.select(world.byId[qs.get('sel')], true);
    if (qs.get('arr') === 'lineup') explorer.arrange('lineup');
  }
  world.stage.start();
  await drawn();
  msg.hidden = true;                          // the still picture stays until the live one is there
  A.shown = performance.now();
  world.firstPictureDone();

  // everything else, now that the map is up
  await pause();
  extras();
  if (!explorer) await tools();
  wireLevelSwitch(setLevel);
  if (level() !== at) setLevel(level(), { instant: true });
  document.body.classList.add('map-ready');   // reveals the buttons that need the live map
  const { initEvidence } = await part('./evidence.js');
  const evidence = keepPlace(() => initEvidence(world.content, {
    reduced,
    onScenario: (k) => explorer.setScen(k),
    onSelectProject: (p) => { explorer.select(p, true); scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' }); },
  }));
  explorer.onSelect = (id) => evidence.highlightRow?.(id);
  explorer.onScen = (k) => evidence.applyScenario?.(k);
  if (explorer.S.selected) explorer.onSelect(explorer.S.selected);
  if (explorer.S.scen !== 'base') explorer.onScen(explorer.S.scen);
  A.evidence = evidence;
  if (legacyAnchor && !readerMoved && level() === 'analyst') document.getElementById(legacyAnchor[1])?.scrollIntoView();
  layRest();
  const lost = await world.complete;
  if (lost.length) explorer.toast(`Did not load: ${lost.join(', ')}. Reload the page to try again.`, 9000);
  await drawn();
  A.ready = true;
}

/** Lite mode: static per-chapter posters instead of the live 3D stage (no WebGL, or a very low-memory device). */
function startLite(hasGL, failNote) {
  document.body.classList.add('lite');
  const stage = $('#stage');
  $('#stage-msg').hidden = true;
  const img = document.createElement('img');
  img.className = 'poster'; img.decoding = 'async';
  stage.appendChild(img);
  const note = document.createElement('div');
  note.className = 'lite-note';
  note.innerHTML = failNote ? failNote : hasGL ? 'Showing still images. <button type="button" class="pbtn ghost" id="lite-3d">Load the 3D map</button>' : 'Your browser can’t show the 3D map; these are still images of it.';
  stage.appendChild(note);
  $('#lite-3d')?.addEventListener('click', () => { const u = new URL(location.href); u.searchParams.set('lite', '0'); location.href = u; });
  const show = (id) => {
    const el = document.getElementById('chapter-' + id); if (!el) return;
    img.src = `img/posters/${id}-${stacked() ? 'm' : 'd'}.webp`;
    img.alt = el.dataset.alt || '';
    document.querySelectorAll('.step').forEach((s) => s.classList.toggle('on', s === el));
  };
  const io = new IntersectionObserver((es) => es.forEach((en) => en.isIntersecting && show(en.target.dataset.ch)), { rootMargin: stacked() ? '-68% 0px -28% 0px' : '-48% 0px -48% 0px' });
  document.querySelectorAll('.step').forEach((s) => io.observe(s));
  show(document.querySelector('.step')?.dataset.ch);
  A.ready = true; A.lite = true;
}

function wireLevelSwitch(setLevel) {
  A.wired = true;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.lvl button, [data-level-switch]');
    if (!b) return;
    const lv = b.dataset.level || b.dataset.levelSwitch;
    if (setLevel) setLevel(lv); else { markLevel(lv); layRest(); }
    scrollTo({ top: 0 });
  });
}

boot().catch((err) => {      // whatever happened, the page is laid out in full afterwards (see the end)
  console.error(err);
  if (A.shown) {      // the map is up and the story works; only later parts are missing
    const el = document.createElement('div');
    el.className = 'toast'; el.setAttribute('role', 'status');
    el.innerHTML = 'Some map controls did not load. <button type="button" class="linkbtn" onclick="location.reload()">Try again</button>';
    document.body.appendChild(el);
    return;
  }
  // fall back to the still images so the story keeps its pictures
  if (!A.lite && document.querySelector('.step')) {
    try {
      document.querySelector('#stage canvas')?.remove();
      startLite(false, 'The 3D map could not load. These are still images of it. <button type="button" class="pbtn ghost" onclick="location.reload()">Try again</button>');
      if (!A.wired) wireLevelSwitch(null);
      return;
    } catch (e) { console.error(e); }
  }
  const m = document.getElementById('stage-msg');
  if (m) m.textContent = 'The 3D map could not load (' + err.message + '). The text still works.';
}).finally(layRest);
