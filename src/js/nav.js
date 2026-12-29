// Map navigation for Analyst and Plain's explore mode: drag slides the map (right-drag turns it; the Move/Turn
// switch swaps them, which is how a phone turns it), zoom buttons, W A S D / arrows to move, Q / E to turn,
// + / - to zoom, 0 for all of Ohio, double-click to zoom in.
import * as THREE from '../vendor/site3d.min.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const $ = (s) => document.querySelector(s);

export function initNav(world, { reduced }) {
  const { stage } = world;
  const c = stage.controls, cv = stage.canvas, A = c.constructor.ACTION;
  const live = () => (document.body.classList.contains('analyst') || document.body.classList.contains('free')) && c.enabled;
  const _t = new THREE.Vector3();
  let mode = 'move';

  function setDragMode(m) {
    mode = m;
    const move = m === 'move';
    c.mouseButtons.left = move ? A.NONE : A.ROTATE;
    c.mouseButtons.right = move ? A.ROTATE : A.NONE;
    c.touches.one = move ? A.NONE : A.TOUCH_ROTATE;
    cv.dataset.dragmode = m;
    document.querySelectorAll('button[data-drag]').forEach((b) => { const on = b.dataset.drag === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  }
  document.querySelectorAll('button[data-drag]').forEach((b) => b.addEventListener('click', () => setDragMode(b.dataset.drag)));
  setDragMode('move');

  function moveTo(x, y, z, smooth) {
    const b = world.bounds;
    if (world.arrangement === 'map' && b) { x = clamp(x, b.x0, b.x1); z = clamp(z, b.z0, b.z1); }
    c.moveTo(x, y, z, smooth && !reduced);
    stage.invalidate();
  }
  // horizontal camera axes on the ground: right, and the way the camera looks
  const axes = () => { const az = c.azimuthAngle; return { rx: Math.cos(az), rz: -Math.sin(az), fx: -Math.sin(az), fz: -Math.cos(az) }; };

  // km of ground per screen pixel where the pointer is (perspective stretches the ground toward the horizon);
  // this keeps the spot you grabbed under your finger
  function groundScale(x, y) {
    const cap = stage.kmPerPixel() * 6;
    const g = stage.groundPoint(x, y), gx = stage.groundPoint(x + 6, y), gy = stage.groundPoint(x, y + 6);
    if (!g || !gx || !gy) return [stage.kmPerPixel(), stage.kmPerPixel() / Math.max(Math.cos(c.polarAngle), 0.2)];
    return [Math.min(g.distanceTo(gx) / 6, cap), Math.min(g.distanceTo(gy) / 6, cap)];
  }

  // grab-and-slide (a second finger hands over to the camera controls' pinch)
  const down = new Set();
  let pan = null;
  cv.addEventListener('pointerdown', (e) => {
    down.add(e.pointerId);
    if (down.size > 1) { pan = null; return; }
    if (!live()) return;
    const touch = e.pointerType === 'touch';
    if (mode === 'move' ? (touch || e.button === 0) : (!touch && e.button === 2)) pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointermove', (e) => {
    if (!pan || e.pointerId !== pan.id) return;
    const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
    pan.x = e.clientX; pan.y = e.clientY;
    const { rx, rz, fx, fz } = axes(), [kx, ky] = groundScale(e.clientX, e.clientY);
    const sx = -dx * kx, sf = dy * ky;
    c.getTarget(_t, true);
    moveTo(_t.x + rx * sx + fx * sf, _t.y, _t.z + rz * sx + fz * sf, false);
  });
  const up = (e) => { down.delete(e.pointerId); if (pan && pan.id === e.pointerId) pan = null; };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);

  function zoomBy(f) {
    c.dollyTo(clamp(c.distance * f, c.minDistance, c.maxDistance), !reduced);
    stage.invalidate();
  }
  document.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => zoomBy(b.dataset.nav === 'in' ? 0.6 : 1 / 0.6)));
  cv.addEventListener('dblclick', (e) => {
    const g = live() && stage.groundPoint(e.clientX, e.clientY); if (!g) return;
    c.getTarget(_t, true);
    moveTo(g.x, _t.y, g.z, true);
    zoomBy(0.5);
  });

  // keyboard: hold to glide, Shift for fast; ignored while typing or when the map is scrolled out of view
  const DIR = { w: 'f', arrowup: 'f', s: 'b', arrowdown: 'b', a: 'l', arrowleft: 'l', d: 'r', arrowright: 'r', q: 'tl', e: 'tr' };
  const held = new Set();
  let fast = false;
  const typing = (t) => !!t.closest?.('input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable=""],[contenteditable="true"]');
  const mapInView = () => { const r = stage.host.getBoundingClientRect(); return r.bottom > innerHeight * 0.5 && r.top < innerHeight * 0.5; };
  window.addEventListener('keydown', (e) => {
    if (!live() || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || !mapInView()) return;
    const k = e.key.toLowerCase();
    if (k in DIR) {
      if (k.startsWith('arrow') && e.target.matches?.('.panel')) return;       // a focused, scrollable panel keeps its arrow keys
      held.add(DIR[k]); fast = e.shiftKey; e.preventDefault(); stage.invalidate();
    } else if (k === '+' || k === '=') { zoomBy(0.7); e.preventDefault(); }
    else if (k === '-' || k === '_') { zoomBy(1 / 0.7); e.preventDefault(); }
    else if (k === '0' || k === 'home') { $('#navpad [data-view="state"]')?.click(); e.preventDefault(); }
  });
  window.addEventListener('keyup', (e) => { held.delete(DIR[e.key.toLowerCase()]); fast = e.shiftKey; });
  window.addEventListener('blur', () => held.clear());
  stage.onFrame.add((dt) => {
    if (!held.size) return false;
    if (!live()) { held.clear(); return false; }
    const step = c.distance * 0.4 * (fast ? 2.5 : 1) * dt;
    const fw = (held.has('f') ? 1 : 0) - (held.has('b') ? 1 : 0), rt = (held.has('r') ? 1 : 0) - (held.has('l') ? 1 : 0);
    if (fw || rt) {
      const { rx, rz, fx, fz } = axes();
      c.getTarget(_t, true);
      moveTo(_t.x + (rx * rt + fx * fw) * step, _t.y, _t.z + (rz * rt + fz * fw) * step, true);
    }
    const tr = (held.has('tr') ? 1 : 0) - (held.has('tl') ? 1 : 0);
    if (tr) c.rotate(tr * 1.3 * dt, 0, !reduced);
    return true;
  });

  // between the map and the evidence library below it
  const smooth = reduced ? 'auto' : 'smooth';
  $('#ev-pill')?.addEventListener('click', () => $('#evidence')?.scrollIntoView({ behavior: smooth }));
  $('#ev-up')?.addEventListener('click', () => scrollTo({ top: 0, behavior: smooth }));
}
