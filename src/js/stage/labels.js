// DOM label layer with priority-based greedy collision placement.
// Recomputed only when the camera or label set changes (not every frame).
// Labels are aria-hidden: the accessible equivalents are the lists and ledger.
import * as THREE from '../../vendor/site3d.min.js';

const _v = new THREE.Vector3();

export class Labels {
  constructor(container) {
    this.root = document.createElement('div');
    this.root.className = 'lbl-layer';
    this.root.setAttribute('aria-hidden', 'true');
    container.appendChild(this.root);
    this.defs = [];
    this.pool = [];
    this.max = 40;
    this.onChange = null;            // the owner draws a frame, which places the labels: the camera may be standing still
    // labels are placed by their width, which changes when a font arrives after the map: measure again
    document.fonts?.addEventListener?.('loadingdone', () => { this._measured = false; this.onChange?.(); });
  }

  /** defs: [{id, pos: Vector3 | () => Vector3, text, sub?, pri, cls?, side?: 'right' | 'left'}] */
  set(defs) {
    this.defs = defs;
    while (this.pool.length < defs.length) {
      const el = document.createElement('div');
      el.className = 'lbl';
      el.innerHTML = '<span class="t"></span><span class="s"></span>';
      this.root.appendChild(el);
      this.pool.push(el);
    }
    this.order = defs.map((d, i) => i).sort((a, b) => (defs[b].pri || 0) - (defs[a].pri || 0));
    this.pool.forEach((el, i) => {
      const d = defs[i];
      this._hide(el);
      if (!d) return;
      el.className = 'lbl ' + (d.cls || '') + (d.rot ? ' rot' : '') + (d.line ? ' line' : '');
      el.firstChild.textContent = d.text;
      el.lastChild.textContent = d.sub || '';
      el.dataset.id = d.id || '';
    });
    this._measured = false;
    this.onChange?.();
  }

  // write to the page only what changed since the last frame
  _hide(el) { if (el._on !== false) { el._on = false; el.style.display = 'none'; } }
  _show(el, tf) {
    if (el._tf !== tf) { el._tf = tf; el.style.transform = tf; }
    if (!el._on) { el._on = true; el.style.display = 'block'; }
  }

  update(camera, width, height) {
    const placed = [], order = this.order || [];
    let rotX = -Infinity;
    if (!this._measured) {
      // measure once per label set (display them off-screen to read size)
      order.forEach((i) => {
        this._show(this.pool[i], 'translate(-9999px,-9999px)');
      });
      order.forEach((i) => { const el = this.pool[i]; el._w = el.offsetWidth; el._h = el.offsetHeight; });
      this._measured = true;
    }
    let shown = 0;
    for (const i of order) {
      const d = this.defs[i], el = this.pool[i];
      const p = typeof d.pos === 'function' ? d.pos() : d.pos;
      _v.copy(p).project(camera);
      const visible = _v.z < 1 && _v.z > -1 && Math.abs(_v.x) < 1.05 && Math.abs(_v.y) < 1.05;
      if (!visible || shown >= this.max) { this._hide(el); continue; }
      const x = (_v.x * 0.5 + 0.5) * width, y = (-_v.y * 0.5 + 0.5) * height;
      const w = el._w || 60, h = el._h || 16;
      // side: 'right' / 'left' puts the label beside the point (vertically centred on it) instead of centred above it
      const box = d.side === 'right' ? { l: x + 6, r: x + 6 + w, t: y - h / 2, b: y + h / 2 }
        : d.side === 'left' ? { l: x - 6 - w, r: x - 6, t: y - h / 2, b: y + h / 2 }
        : { l: x - w / 2, r: x + w / 2, t: y - h - 6, b: y - 6 };
      if (d.rot) {
        // too many bars for the screen: name only as many as can be read, the rest still open on a tap
        if (d.thin && x - rotX < h / Math.sin((d.rot * Math.PI) / 180)) { this._hide(el); continue; }
        rotX = x;
        this._show(el, `translate(${Math.round(x - 4)}px, ${Math.round(y - h - 4)}px) rotate(-${d.rot}deg)`);
        shown++;
        continue;
      }
      // keep the words on screen: slide a label in from the edge, or drop it if its point is off the map
      if (x >= 0 && x <= width) {
        const dx = box.l < 4 ? 4 - box.l : box.r > width - 4 ? width - 4 - box.r : 0;
        box.l += dx; box.r += dx;
      } else if (!d.force) { this._hide(el); continue; }
      if (!d.force && placed.some((o) => !(box.r < o.l || box.l > o.r || box.b < o.t || box.t > o.b))) {
        this._hide(el);
        continue;
      }
      placed.push(box);
      shown++;
      this._show(el, `translate(${Math.round(box.l)}px, ${Math.round(box.t)}px)`);
    }
  }
}
