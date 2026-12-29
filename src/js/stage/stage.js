// The 3D stage: one WebGL context, camera-controls, render-on-demand loop,
// resize/context-loss handling, simple tweens and picking.
import * as THREE from '../../vendor/site3d.min.js';
import { syncLineResolution } from './layers.js';

const { CameraControls } = THREE;
CameraControls.install({ THREE });

const ease = (t) => 1 - Math.pow(1 - t, 3);

export class Stage {
  constructor(host, { reducedMotion = false, mobile = false } = {}) {
    this.host = host;
    this.reducedMotion = reducedMotion;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'stage-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Interactive 3D map of Ohio showing data centers, power plants and transmission lines');
    host.appendChild(this.canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));
    const night = () => this.renderer.setClearColor(0x04070c, 1);
    night();
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x04070c, 900, 1900);
    this.camera = new THREE.PerspectiveCamera(38, 1, 1, 5000);
    this.camera.position.set(0, 380, 420);
    this.controls = new CameraControls(this.camera, this.canvas);
    Object.assign(this.controls, {
      minDistance: 6, maxDistance: 1100, minPolarAngle: 0.05, maxPolarAngle: 1.42,
      dollyToCursor: true, smoothTime: 0.28, draggingSmoothTime: 0.08, restThreshold: 0.004,
    });
    this.controls.mouseButtons.right = CameraControls.ACTION.TRUCK;
    this.controls.touches.two = CameraControls.ACTION.TOUCH_DOLLY_TRUCK;
    // lights
    this.scene.add(new THREE.AmbientLight(0x9fb3c8, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(-300, 500, 250);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x3ce8d0, 0.45);
    fill.position.set(300, 200, -300);
    this.scene.add(fill);

    this.world = new THREE.Group();
    this.scene.add(this.world);
    this._last = performance.now();
    this.tweens = new Set();
    this.onFrame = new Set();       // callbacks (dt) while animating
    this.onCamera = new Set();      // callbacks after a render in which the camera changed
    this._raf = 0;
    this._dirty = true;
    this._camDirty = true;
    this.waiting = true;            // nothing is drawn until start(): the scene is still being put together
    this.frames = 0;                // rendered frames (exposed for QA)
    this.controls.addEventListener('control', () => this.invalidate());
    this.controls.addEventListener('wake', () => this.invalidate());
    this.controls.addEventListener('update', () => { this._camDirty = true; });

    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    this.canvas.addEventListener('webglcontextrestored', () => { this.lost = false; night(); this.invalidate(); });      // three.js forgets the background colour
    new ResizeObserver(() => this.resize()).observe(host);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.invalidate(); });
    this.resize();
  }

  resize() {
    const w = Math.max(this.host.clientWidth, 1), h = Math.max(this.host.clientHeight, 1);
    this.width = w; this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const pr = this.renderer.getPixelRatio();
    syncLineResolution(this.scene, w * pr, h * pr);
    this._camDirty = true;
    this.invalidate();
  }

  /** The first view is set up: draw it. */
  start() {
    this.waiting = false;
    this.controls.update(0);       // the camera is where the view put it: sizes and labels that follow it are right from the first frame
    if (this.applySafeArea()) this.controls.update(0);
    this._cameraMoved();
    this.invalidate();
  }

  /** After the camera has moved: everything that follows it. */
  _cameraMoved() {
    this._camDirty = false;
    const d = this.controls.distance;                     // fog scales with zoom so nothing in view is fogged out
    this.scene.fog.near = d * 1.4; this.scene.fog.far = d * 3.2;
    this.camera.far = Math.max(5000, d * 4); this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    for (const f of this.onCamera) f();
  }

  invalidate() {
    this._dirty = true;
    if (!this._raf && !this.waiting) this._raf = requestAnimationFrame(() => this._frame());
  }

  _frame() {
    this._raf = 0;
    const now = performance.now();
    const dt = Math.min((now - this._last) / 1000, 0.1);
    this._last = now;
    const moving = this.controls.update(dt);
    let animating = false;
    for (const tw of [...this.tweens]) {
      const t = Math.min(1, (now - tw.t0) / tw.dur);
      tw.step(ease(t), t);
      animating = true;
      if (t >= 1) { this.tweens.delete(tw); tw.done && tw.done(); }
    }
    for (const f of this.onFrame) animating = f(dt) || animating;
    if (moving || animating || this._dirty) {
      if (!this.lost) {
        this.renderer.render(this.scene, this.camera);
        this.frames++;
      }
      if (moving || this._camDirty) {
        if (this.applySafeArea()) this.invalidate();     // the shifted view needs one more frame
        this._cameraMoved();
      }
      this._dirty = false;
    }
    if (moving || animating) this.invalidate();
  }

  /** Tween any values: step(e, t) receives eased and linear progress in [0,1]. */
  tween(dur, step, done) {
    const d = this.reducedMotion ? Math.min(dur, 150) : dur;
    const tw = { t0: performance.now(), dur: Math.max(d, 1), step, done };
    this.tweens.add(tw);
    this.invalidate();
    return tw;
  }

  /** Fly the camera: target [x,z] in km (world), distance km, azimuth/polar radians. */
  fly({ target, dist, az, pol, fov }, smooth = true) {
    const c = this.controls;
    const [tx, tz, ty = 0] = target;
    const sp = new THREE.Spherical(dist, pol, az);
    const off = new THREE.Vector3().setFromSpherical(sp);
    const anim = smooth && !this.reducedMotion;
    c.setLookAt(tx + off.x, ty + off.y, tz + off.z, tx, ty, tz, anim);
    const f1 = fov || 38;                    // normal lens unless a view asks otherwise
    if (f1 !== this.camera.fov) {
      const f0 = this.camera.fov;
      if (!anim) { this.camera.fov = f1; this.camera.updateProjectionMatrix(); this._camDirty = true; }
      else this.tween(900, (e) => { this.camera.fov = f0 + (f1 - f0) * e; this.camera.updateProjectionMatrix(); this._camDirty = true; });
    }
    this.invalidate();
  }

  /** Shift the view so the target sits in the middle of the area not covered by side panels. */
  setSafeArea(leftPx, rightPx) { this.safe = { l: leftPx, r: rightPx }; this._camDirty = true; this.invalidate(); }
  /** Height (px) of a sheet over the bottom of the stage (phones): keep the target above it. */
  setSafeBottom(px) { this.safeB = px || 0; this._camDirty = true; this.invalidate(); }
  applySafeArea() {
    if (!this.safe && !this.safeB) return;
    const s = this.safe || { l: 0, r: 0 }, kpp = this.kmPerPixel();
    const px = (s.l - s.r) / 2;                             // +ve => shift target to the right on screen
    const km = -px * kpp, kmY = ((this.safeB || 0) / 2) * kpp;    // covered bottom => shift target up on screen (+y focal offset moves it up)
    const cur = this.controls.getFocalOffset(new THREE.Vector3());
    if (Math.abs(cur.x - km) > kpp * 2 || Math.abs(cur.y - kmY) > kpp * 2) { this.controls.setFocalOffset(km, kmY, 0, false); return true; }
    return false;
  }

  /** Current camera distance to target (km). */
  distance() { return this.controls.distance; }

  /** Raycast instanced meshes; returns {object, instanceId, item} or null. */
  pick(clientX, clientY, meshes) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.camera);
    const hits = rc.intersectObjects(meshes.filter((m) => m.visible && m.parent?.visible !== false && m.count > 0), false);
    for (const h of hits) {
      const items = h.object.userData.items;
      if (items && h.instanceId != null && items[h.instanceId]) return { object: h.object, instanceId: h.instanceId, item: items[h.instanceId] };
    }
    return null;
  }

  /** Intersect the ground plane (y=0) -> world point or null. */
  groundPoint(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.camera);
    const p = new THREE.Vector3();
    return rc.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p) ? p : null;
  }

  /** km per screen pixel at the target distance (for pick tolerances and footprint sizing). */
  kmPerPixel() {
    const d = this.controls.distance;
    return (2 * d * Math.tan((this.camera.fov * Math.PI) / 360)) / this.height;
  }
}

/** Nearest polyline feature to a world point, for flat line layers (transmission, gas...). */
export class LineIndex {
  constructor(L, prefix = 'l') {
    this.L = L;
    const pos = L.arrays[prefix + '_pos'], start = L.arrays[prefix + '_start'], feat = L.arrays[prefix + '_feat'], q = L.q;
    const segs = [];
    for (let i = 0; i < feat.length; i++) {
      for (let k = start[i]; k < start[i + 1] - 1; k++) {
        segs.push(pos[2 * k] * q, pos[2 * k + 1] * q, pos[2 * k + 2] * q, pos[2 * k + 3] * q, feat[i]);
      }
    }
    this.segs = Float32Array.from(segs);
  }
  nearest(x, y, maxKm, filter) {
    const s = this.segs;
    let best = -1, bd = maxKm * maxKm;
    for (let i = 0; i < s.length; i += 5) {
      const ax = s[i], ay = s[i + 1], bx = s[i + 2], by = s[i + 3];
      const dx = bx - ax, dy = by - ay;
      const L2 = dx * dx + dy * dy || 1e-9;
      let t = ((x - ax) * dx + (y - ay) * dy) / L2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + t * dx - x, py = ay + t * dy - y;
      const d = px * px + py * py;
      if (d < bd && (!filter || filter(this.L.features[s[i + 4]]))) { bd = d; best = s[i + 4]; }
    }
    return best < 0 ? null : { index: best, feature: this.L.features[best], km: Math.sqrt(bd) };
  }
}
