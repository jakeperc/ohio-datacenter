// Plain story: scroll-driven chapters (native scrolling, no scroll-jacking).
// Each .step that crosses the reading line applies its scene state to the shared stage.
import { stacked } from './world.js';

const $ = (s) => document.querySelector(s);
const ODDS = { verylikely: ['Very likely', '80–95%'], likely: ['Likely', '55–80%'], even: ['Even odds', '45–55%'], unlikely: ['Unlikely', '20–45%'], lowconf: ['Low confidence', '—'] };
const BAND = { bypass: [2, 4], base: [5, 15], capture: [15, 25] };

function todayISO() {
  const q = new URLSearchParams(location.search).get('today');
  if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) return q;
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

/** @param explorer () => the map explorer, which arrives after the first picture */
export function initStory(world, explorer, { reduced }) {
  const { stage } = world;
  const chapters = world.content.story?.chapters || [];
  const byId = Object.fromEntries(chapters.map((c) => [c.id, c]));
  const steps = [...document.querySelectorAll('.step')];
  const dots = [...document.querySelectorAll('.chap-dots button')];
  let current = null, active = false;

  function apply(id, { instant = false } = {}) {
    const ch = byId[id]; if (!ch) return;
    if (document.body.classList.contains('free')) return;      // explore mode owns the stage
    current = id;
    steps.forEach((s) => s.classList.toggle('on', s.dataset.ch === id));
    dots.forEach((d) => { const on = d.dataset.goto === id; d.classList.toggle('on', on); d.setAttribute('aria-current', on ? 'step' : 'false'); });
    if (!active) return;
    world.applyScene(ch.scene || {}, { instant: instant || reduced });
    const alt = document.getElementById('chapter-' + id)?.dataset.alt;
    if (alt) stage.canvas.setAttribute('aria-label', alt);
    try { history.replaceState(null, '', `#ch=${id}`); } catch (e) { /* ignore */ }
  }

  // reading line: middle of the text area (desktop: viewport middle; phone: below the sticky map)
  const mkObserver = () => {
    const phone = stacked();
    return new IntersectionObserver((es) => {
      for (const en of es) if (en.isIntersecting && active && en.target.dataset.ch !== current) apply(en.target.dataset.ch);
    }, { rootMargin: phone ? '-68% 0px -28% 0px' : '-48% 0px -48% 0px' });
  };
  let io = mkObserver();
  steps.forEach((s) => io.observe(s));
  let wasPhone = stacked();
  addEventListener('resize', () => {
    const phone = stacked();
    if (phone !== wasPhone) { wasPhone = phone; io.disconnect(); io = mkObserver(); steps.forEach((s) => io.observe(s)); }
  });

  dots.forEach((d) => d.addEventListener('click', () => {
    const el = document.getElementById('chapter-' + d.dataset.goto);
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: stacked() ? 'start' : 'center' });
    el.querySelector('h2')?.focus({ preventScroll: true });
  }));

  // the utility areas and the power plants bring shapes and labels that some chapters show: draw the current one again
  world.joined.add((id) => {
    if (active && current && (id === 'territories' || id === 'plants') && !document.body.classList.contains('free')) world.applyScene(byId[current].scene || {}, { instant: true, still: true });
  });

  // ---------------- "three cases" controls
  const zoneKey = $('#zone-key');
  const zoneDefs = world.content.regions.zones || {};
  function renderCase(s) {
    world.setScenario(s);
    document.querySelectorAll('.scen [data-scen]').forEach((b) => { const on = b.dataset.scen === s; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    const [lo, hi] = BAND[s];
    const fill = $('#gauge-fill');
    if (fill) { fill.style.left = `${(lo / 25) * 100}%`; fill.style.width = `${((hi - lo) / 25) * 100}%`; }
    const gl = $('#gauge-label'); if (gl) gl.textContent = `${lo}–${hi}% of Ohio's data-center electricity use`;
    if (zoneKey) {
      const sc = world.content.scenarios.scenarios[s];
      zoneKey.innerHTML = Object.entries(zoneDefs).map(([z, d]) => {
        const k = sc.zone[z][0];
        return `<li><span class="zk ${k}"></span><b>${ODDS[k][0]}</b> <span class="muted">(${ODDS[k][1]})</span> — ${d.label}</li>`;
      }).join('');
    }
  }
  document.querySelectorAll('.scen [data-scen]').forEach((b) => b.addEventListener('click', () => renderCase(b.dataset.scen)));
  renderCase('base');

  // ---------------- dates: grey out past items, move them last
  const today = todayISO();
  document.querySelectorAll('#story-dates li[data-d]').forEach((li) => { if (li.dataset.d < today) { li.classList.add('past'); li.firstElementChild.insertAdjacentHTML('beforeend', '<span class="sr"> (past)</span>'); li.parentNode.append(li); } });

  // ---------------- free explore (Plain)
  let resumeAt = null;
  function enterFree() {
    resumeAt = current;
    document.body.classList.add('free');
    stage.resize();
    world.updateSafe?.();
    stage.controls.enabled = true;
    world.applyScene({ layers: ['ground', 'states', 'counties', 'rivers', 'transmission', 'demand'], ruler: 'mw' });
    explorer().enterFree();
    stage.fly({ fov: 38, ...world.VIEWS.state() });
    $('#free-back')?.focus();
  }
  function exitFree() {
    document.body.classList.remove('free');
    document.body.classList.remove('has-card');
    $('#free-card')?.classList.remove('on');
    stage.setSafeBottom(0);
    stage.resize();
    world.updateSafe?.();
    stage.controls.enabled = false;
    if (current) apply(current);
    // back to the chapter the reader was on
    document.getElementById('chapter-' + (resumeAt || current))?.scrollIntoView({ block: stacked() ? 'start' : 'center' });
  }
  document.querySelectorAll('[data-free-go]').forEach((b) => b.addEventListener('click', enterFree));
  $('#free-back')?.addEventListener('click', exitFree);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('free')) exitFree(); });

  return {
    start({ instant = true } = {}) {
      active = true;
      stage.controls.enabled = document.body.classList.contains('free');
      const hash = (location.hash.match(/ch=([\w-]+)/) || [])[1];
      const first = hash && byId[hash] ? hash : (steps.find((s) => { const r = s.getBoundingClientRect(); return r.bottom > innerHeight * 0.5; })?.dataset.ch || chapters[0]?.id);
      apply(first, { instant });
      if (hash && byId[hash]) document.getElementById('chapter-' + hash)?.scrollIntoView({ block: stacked() ? 'start' : 'center' });
    },
    stop() { active = false; document.body.classList.remove('free'); },
    get current() { return current; },
  };
}
