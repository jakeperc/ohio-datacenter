// "The ceiling": AEP Ohio's peak-demand band vs the data-center requests it received.
// Uses its own gigawatt scale (announced on screen) — data-center towers are hidden in this scene
// so the two scales are never mixed.
import * as THREE from '../../vendor/site3d.min.js';
import { PAL, buildLines } from './layers.js';
import { eachPolyline } from './lyr.js';

export const KM_PER_GW = 3;          // 30 GW -> 90 km tall
export const VIEW_AZ = 0.6;          // camera azimuth of this scene; the ruler is laid out along the camera's right-hand axis

/**
 * @param territories decoded territories.lyr
 * @param at {x,y} km where the requests tower stands (Columbus / New Albany)
 * @param figures {requests, afterTariff, pending, peakLo, peakHi} in GW (from content, sourced)
 * @param mat line material for the outline (made by the caller, see lineMaterial)
 */
export function buildCeiling(territories, at, figures, mat) {
  const g = new THREE.Group();
  g.visible = false;
  const { requests, afterTariff, pending, peakLo, peakHi } = figures;
  const lo = peakLo * KM_PER_GW, hi = peakHi * KM_PER_GW;
  // --- the band: AEP Ohio's service area lifted to the peak range, as a see-through slab (sheets joined by boundary walls)
  const pos = territories.arrays.p_pos, idx = territories.arrays.p_idx, vf = territories.arrays.p_vfeat, q = territories.q;
  const fid = territories.features.findIndex((f) => f.id === 'aep_ohio');
  const tri = [];
  for (let t = 0; t < idx.length; t += 3) if (vf[idx[t]] === fid) tri.push(idx[t], idx[t + 1], idx[t + 2]);
  const glass = (opacity) => new THREE.MeshBasicMaterial({ color: PAL.teal, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
  const sheet = (hKm, opacity) => {
    const P = new Float32Array(vf.length * 3);
    for (let i = 0; i < vf.length; i++) { P[3 * i] = pos[2 * i] * q; P[3 * i + 1] = hKm; P[3 * i + 2] = -pos[2 * i + 1] * q; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
    geo.setIndex(tri);
    const m = new THREE.Mesh(geo, glass(opacity));
    m.renderOrder = 8;
    return m;
  };
  g.add(sheet(lo, 0.035));
  g.add(sheet(hi, 0.07));
  const walls = [];
  const lp = territories.arrays.l_pos;
  eachPolyline(territories, 'l', (fi, a, b) => {
    if (fi !== fid) return;
    for (let k = a; k < b - 1; k++) {
      const x1 = lp[2 * k] * q, z1 = -lp[2 * k + 1] * q, x2 = lp[2 * k + 2] * q, z2 = -lp[2 * k + 3] * q;
      walls.push(x1, lo, z1, x2, lo, z2, x2, hi, z2, x1, lo, z1, x2, hi, z2, x1, hi, z1);
    }
  });
  const wallGeo = new THREE.BufferGeometry();
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(walls, 3));
  const wall = new THREE.Mesh(wallGeo, glass(0.11));
  wall.renderOrder = 8;
  g.add(wall);
  // outline the slab with the real AEP Ohio boundary at both heights
  for (const h of [lo, hi]) g.add(buildLines(territories, { y: h, mat, color: (f, i) => (i === fid ? PAL.teal : null) }));
  // --- the requests tower: three nested columns, each in its label's colour
  const box = (hGW, side) => { const geo = new THREE.BoxGeometry(side, hGW * KM_PER_GW, side); geo.translate(0, (hGW * KM_PER_GW) / 2, 0); return geo; };
  const place = (m, order) => { m.position.set(at.x, 0, -at.y); m.renderOrder = order; return m; };
  const wire = (geo, color, opacity) => new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
  const solid = (geo, color, opacity, depthWrite) => new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4, transparent: true, opacity, depthWrite }));
  const reqGeo = box(requests, 16), aftGeo = box(afterTariff, 12), penGeo = box(pending, 8);
  g.add(place(wire(reqGeo, PAL.red, 0.95), 9));                  // requested in 2023: outline only (a request, not a load)
  g.add(place(solid(aftGeo, PAL.amber, 0.32, false), 10));       // after the tariff: see-through sleeve
  g.add(place(wire(aftGeo, PAL.amber, 0.95), 10));
  g.add(place(solid(penGeo, PAL.teal, 1, true), 11));            // still pending: solid core, drawn last to keep its colour
  // --- the band where it crosses the tower: a collar from 8 to 10.5 GW
  const collarGeo = new THREE.BoxGeometry(18, hi - lo, 18);
  collarGeo.translate(0, (lo + hi) / 2, 0);
  g.add(place(new THREE.Mesh(collarGeo, glass(0.1)), 12));
  g.add(place(wire(collarGeo, PAL.teal, 1), 12));
  // --- GW ruler, level with the tower (offset along the camera's right axis), with the busiest-hour range marked
  const rmat = new THREE.MeshBasicMaterial({ color: PAL.ink, transparent: true, opacity: 0.85, depthWrite: false });
  const ruler = new THREE.Group();
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 30 * KM_PER_GW, 0.5), rmat);
  bar.position.y = (30 * KM_PER_GW) / 2;
  ruler.add(bar);
  for (const t of [10, 20, 30]) { const tk = new THREE.Mesh(new THREE.BoxGeometry(5, 0.5, 0.5), rmat); tk.position.set(2.5, t * KM_PER_GW, 0); ruler.add(tk); }
  ruler.rotation.y = VIEW_AZ;
  const span = new THREE.Mesh(new THREE.BoxGeometry(1.6, hi - lo, 1.6), new THREE.MeshBasicMaterial({ color: PAL.teal, depthWrite: false }));
  span.position.y = (lo + hi) / 2;
  ruler.add(span);
  const RULER_GAP = 30;
  ruler.position.set(at.x - RULER_GAP * Math.cos(VIEW_AZ), 0, -at.y + RULER_GAP * Math.sin(VIEW_AZ));
  ruler.renderOrder = 9;
  g.add(ruler);
  g.userData.anchor = new THREE.Vector3(at.x, 0, -at.y);
  g.userData.rulerAt = ruler.position.clone();
  g.userData.figures = figures;
  return g;
}

/** Label defs. The camera keeps labels just beside the tower/ruler on screen; compact (short stages) = one line each. */
export function ceilingLabels(g, camera, compact = false) {
  const a = g.userData.anchor, r = g.userData.rulerAt, f = g.userData.figures, V = THREE.Vector3;
  const right = new V();
  const beside = (base, gw, dist) => () => {
    right.setFromMatrixColumn(camera.matrixWorld, 0); right.y = 0; right.normalize();
    return new V(base.x, gw * KM_PER_GW, base.z).addScaledVector(right, dist);
  };
  const say = (text, sub, short = sub) => (compact ? { text: `${text} · ${short}` } : { text, sub });
  const col = (id, gw, pri, cls, t) => ({ id, pos: beside(a, gw, 14), pri, force: true, cls, side: 'right', ...t });
  return [
    col('c-req', f.requests, 90, 'c-red', say(`${f.requests} GW requested`, 'data centers, 2023', '2023')),
    col('c-aft', f.afterTariff, 89, 'c-amber', say(`${f.afterTariff} GW`, 'after the tariff')),
    col('c-band', (f.peakLo + f.peakHi) / 2, 88, 'c-teal', compact
      ? { text: `Busiest hour: ${f.peakLo}–${f.peakHi} GW` }
      : { text: `AEP Ohio's busiest hour: ${f.peakLo}–${f.peakHi} GW`, sub: 'the see-through band' }),
    col('c-pen', f.pending, 87, 'c-teal', say(`${f.pending} GW`, 'still pending, Mar 2026', 'still pending')),
    ...[10, 20, 30].map((t) => ({ id: 'c-t' + t, pos: beside(r, t, -1.5), text: `${t} GW`, cls: 'tick', pri: 80, force: true, side: 'left' })),
  ];
}
