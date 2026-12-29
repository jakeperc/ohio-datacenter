// Ohio Data Center Buildout — entry point. Reading content is pre-rendered in the HTML;
// this adds the 3D stage, the story (Plain) and the explorer (Analyst).
import { buildWorld, loadMapData, json } from './world.js';
import { initExplorer } from './explorer.js';
import { initStory } from './story.js';
import { initNav } from './nav.js';
import { initTerms, initBill, initHandout } from './plain.js';
import { initEvidence } from './evidence.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = matchMedia('(max-width: 899px)').matches;
const $ = (s) => document.querySelector(s);
const A = { ready: false };
const pause = () => new Promise((r) => setTimeout(r));   // start-up work in pieces, so a tap or scroll is answered in between
window.__atlas = A;   // QA hook

function level() { return document.body.classList.contains('analyst') ? 'analyst' : 'plain'; }
function markLevel(lv) {
  document.body.classList.toggle('analyst', lv === 'analyst');
  document.body.classList.toggle('plain', lv !== 'analyst');
  document.querySelectorAll('.lvl button').forEach((b) => { const on = b.dataset.level === lv; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}

async function boot() {
  const contentP = json('data/content.json');
  const msg = $('#stage-msg');
  const test = document.createElement('canvas');
  const hasGL = !!(test.getContext('webgl2') || test.getContext('webgl'));
  const q = new URLSearchParams(location.search).get('lite');
  const weak = (navigator.deviceMemory && navigator.deviceMemory <= 2) || matchMedia('(prefers-reduced-data: reduce)').matches;
  const lite = !hasGL || q === '1' || (weak && q !== '0');
  const data = lite ? null : loadMapData(contentP);
  data?.catch(() => {});      // reported where it is awaited, in buildWorld
  // page-level features first (work even if 3D fails)
  const content = await contentP;
  initTerms(content.terms);
  initBill(content.rates);
  initHandout(content);
  markLevel(level());
  if (lite) {
    startLite(hasGL);
    wireLevelSwitch(null);
    return;
  }
  const world = await buildWorld($('#stage'), { reduced, mobile, data });
  await pause();
  A.world = world; A.stage = world.stage; A.demand = world.demand; A.supply = world.supply;
  const explorer = initExplorer(world, { reduced });
  const story = initStory(world, explorer, { reduced });
  initNav(world, { reduced });
  await pause();
  const evidence = initEvidence(world.content, {
    reduced,
    onScenario: (k) => explorer.setScen(k),
    onSelectProject: (p) => { explorer.select(p, true); scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' }); },
  });
  explorer.onSelect = (id) => evidence.highlightRow?.(id);
  explorer.onScen = (k) => evidence.applyScenario?.(k);
  A.explorer = explorer; A.story = story; A.evidence = evidence;

  const updateSafe = () => {
    const phone = matchMedia('(max-width: 899px)').matches;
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
  }
  await pause();
  wireLevelSwitch(setLevel);
  msg.hidden = true;
  setLevel(level(), { instant: true });

  // deep links for the explorer (full URL state arrives with the explorer phase)
  const qs = new URLSearchParams(location.search);
  if (level() === 'analyst') {
    (qs.get('layers') || '').split(',').filter((id) => world.layers[id]).forEach((id) => {
      explorer.S.on[id] = true; world.setLayer(id, true, false); const cb = document.getElementById('ly-' + id); if (cb) cb.checked = true;
    });
    if (qs.get('layers')) explorer.renderLegend();
    if (qs.get('sel') && world.byId[qs.get('sel')]) explorer.select(world.byId[qs.get('sel')], true);
    if (qs.get('arr') === 'lineup') explorer.arrange('lineup');
  }
  // an old analyst anchor (e.g. index.html#signals) scrolls to that evidence section once laid out
  const legacyAnchor = location.hash.match(/^#(scenario|layers|projects|zones|institutions|rate|angles|signals|verify)$/);
  if (legacyAnchor && level() === 'analyst') document.getElementById(legacyAnchor[1])?.scrollIntoView();
  document.body.classList.add('map-ready');   // reveals the buttons that need the live map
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
  const phone = () => matchMedia('(max-width: 899px)').matches;
  const show = (id) => {
    const el = document.getElementById('chapter-' + id); if (!el) return;
    img.src = `img/posters/${id}-${phone() ? 'm' : 'd'}.webp`;
    img.alt = el.dataset.alt || '';
    document.querySelectorAll('.step').forEach((s) => s.classList.toggle('on', s === el));
  };
  const io = new IntersectionObserver((es) => es.forEach((en) => en.isIntersecting && show(en.target.dataset.ch)), { rootMargin: phone() ? '-68% 0px -28% 0px' : '-48% 0px -48% 0px' });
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
    if (setLevel) setLevel(lv); else markLevel(lv);
    scrollTo({ top: 0 });
  });
}

boot().catch((err) => {
  console.error(err);
  // fall back to the still images so the story keeps its pictures
  if (!A.lite && document.querySelector('.step')) {
    try {
      document.querySelector('#stage canvas')?.remove();
      startLite(false, 'The 3D map could not load, so these are still images of it.');
      if (!A.wired) wireLevelSwitch(null);
      return;
    } catch (e) { console.error(e); }
  }
  const m = document.getElementById('stage-msg');
  if (m) m.textContent = 'The 3D map could not load (' + err.message + '). The text still works.';
});
