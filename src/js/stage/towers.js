// Demand (data-center towers) and supply (power plants) as instanced meshes.
//
// Encoding rules (see plan "guiding principles"):
//  * Height is linear in megawatts on ONE shared scale (KM_PER_MW), capped at CAP_MW
//    with a break glyph above the cap.
//  * MW basis is shown by fill style: disclosed/filing = solid, reported/planned = striped,
//    requested = outline, floor (">1 GW") = open top.
//  * Unknown MW never gets height: a flat ring plus a "?" label instead.
//  * Plants use cylinders (different shape), muted fuel colours, and are hidden unless asked.
import * as THREE from '../../vendor/site3d.min.js';
import { PAL } from './layers.js';

export const KM_PER_MW = 0.04;      // 1 GW = 40 km of height on the map
export const CAP_MW = 2000;         // taller than this gets a break glyph + number
export const STATUS_COLOR = { op: PAL.green, uc: PAL.amber, ap: PAL.teal, pr: PAL.slate, pa: PAL.red };
export const STATUS_LABEL = { op: 'Operational', uc: 'Under construction', ap: 'Approved', pr: 'Proposed', pa: 'Paused / contested' };
export const FUEL_COLOR = { gas: 0xc9a46a, coal: 0x8c7b70, nuclear: 0xb08cd9, solar: 0x7fbf8f, wind: 0x7fbf8f, hydro: 0x6fb3c9, storage: 0x6f8193, other: 0x6f8193 };
const STYLE = { disclosed: 0, filing: 0, reported: 1, planned: 1, requested: 2, floor: 3 };

export function heightKm(mw) { return Math.min(mw, CAP_MW) * KM_PER_MW; }

function styledMaterial() {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05, vertexColors: false });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aStyle; attribute float aHi; varying float vStyle; varying float vHi; varying vec2 vBoxUv; varying vec3 vObjN; varying vec3 vW;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vStyle = aStyle; vHi = aHi; vBoxUv = uv; vObjN = normal;
        vW = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vStyle; varying float vHi; varying vec2 vBoxUv; varying vec3 vObjN; varying vec3 vW;`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float edge = min(min(vBoxUv.x, 1.0 - vBoxUv.x), min(vBoxUv.y, 1.0 - vBoxUv.y));
        float fw = max(fwidth(vBoxUv.x), fwidth(vBoxUv.y)) * 1.6;
        if (vStyle > 1.5 && vStyle < 2.5 && edge > fw) discard;            // requested: outline only (hollow)
        if (vStyle > 2.5 && vObjN.y > 0.5) discard;                         // floor value: open top`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vStyle > 0.5 && vStyle < 1.5) {                                 // reported/planned: stripes
          float s = fract((vW.y * 1.0 + vW.x * 0.35 + vW.z * 0.35) / 1.6);
          diffuseColor.rgb *= mix(0.42, 1.0, step(0.5, s));
        }
        if (vStyle > 2.5) diffuseColor.rgb *= mix(1.0, 0.45, smoothstep(0.55, 1.0, vBoxUv.y)); // floor: fades upward`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * (0.28 + 0.55 * vHi);`);
  };
  return mat;
}

/**
 * Build tower + ring meshes from content projects.
 * Returns an object with meshes, per-item metadata and helpers to update footprints and arrangements.
 */
export function buildDemand(projects) {
  const group = new THREE.Group();
  // --- items with height (known MW)
  const tall = [], rings = [];
  const clusters = new Map();
  for (const p of projects) {
    if (p.x == null || p.kind !== 'data_center') continue;   // on-site power plants are supply, drawn with the plants
    const mw = p.mw?.value;
    if (mw == null) { rings.push(p); continue; }
    if (p.cluster) {
      if (!clusters.has(p.cluster)) clusters.set(p.cluster, []);
      clusters.get(p.cluster).push(p);
    } else tall.push({ p, base: 0 });
  }
  // stack cluster members into one column (largest at the bottom)
  for (const members of clusters.values()) {
    members.sort((a, b) => b.mw.value - a.mw.value);
    let base = 0;
    for (const p of members) { tall.push({ p, base, stacked: true }); base += heightKm(p.mw.value); }
  }
  const box = new THREE.BoxGeometry(1, 1, 1);
  box.translate(0, 0.5, 0);
  const n = tall.length;
  const mesh = new THREE.InstancedMesh(box, styledMaterial(), Math.max(n, 1));
  mesh.count = n;
  const aStyle = new Float32Array(Math.max(n, 1)), aHi = new Float32Array(Math.max(n, 1));
  mesh.geometry.setAttribute('aStyle', new THREE.InstancedBufferAttribute(aStyle, 1));
  mesh.geometry.setAttribute('aHi', new THREE.InstancedBufferAttribute(aHi, 1));
  const col = new THREE.Color();
  tall.forEach((t, i) => {
    const p = t.p;
    t.h = heightKm(p.mw.value);
    t.capped = p.mw.value > CAP_MW;
    t.trueSide = p.acres?.value ? Math.sqrt(p.acres.value * 0.00404686) : 0; // acres -> km², side of equal-area square
    t.map = new THREE.Vector3(p.x, t.base, -p.y);
    t.cur = t.map.clone();
    aStyle[i] = STYLE[p.mw.basis] ?? 0;
    mesh.setColorAt(i, col.set(STATUS_COLOR[p.status] ?? PAL.slate));
  });
  mesh.instanceColor.needsUpdate = true;
  mesh.userData.items = tall;
  mesh.userData.kind = 'tower';
  mesh.frustumCulled = false;
  group.add(mesh);

  // --- flat rings for unknown MW
  const ringGeo = new THREE.RingGeometry(0.72, 1, 40);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
  const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, Math.max(rings.length, 1));
  ringMesh.count = rings.length;
  const ringItems = rings.map((p, i) => {
    ringMesh.setColorAt(i, col.set(STATUS_COLOR[p.status] ?? PAL.slate));
    const it = { p, map: new THREE.Vector3(p.x, 0.25, -p.y), trueSide: p.acres?.value ? Math.sqrt(p.acres.value * 0.00404686) : 0 };
    it.cur = it.map.clone();
    return it;
  });
  if (rings.length) ringMesh.instanceColor.needsUpdate = true;
  ringMesh.userData.items = ringItems;
  ringMesh.userData.kind = 'ring';
  ringMesh.renderOrder = 6;
  ringMesh.frustumCulled = false;
  group.add(ringMesh);

  // --- break glyphs for capped towers (two thin slanted bars)
  const capped = tall.filter((t) => t.capped);
  const brkGeo = new THREE.BoxGeometry(1.35, 0.14, 1.35);
  const brkMat = new THREE.MeshBasicMaterial({ color: PAL.bg });
  const brk = new THREE.InstancedMesh(brkGeo, brkMat, Math.max(capped.length * 2, 1));
  brk.count = capped.length * 2;
  brk.userData.items = capped;
  brk.frustumCulled = false;
  group.add(brk);

  const api = {
    group, mesh, ringMesh, brk, tall, ringItems,
    minSide: 2,
    filter: null,          // (project) => boolean; filtered-out items collapse to nothing
    /** Update instance matrices for current positions and on-screen minimum footprint. */
    update() {
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      tall.forEach((t, i) => {
        const side = Math.max(t.trueSide, api.minSide * (t.p.mw.basis === 'requested' ? 2.4 : 1));
        const on = !api.filter || api.filter(t.p);
        s.set(on ? side : 0, on ? Math.max(t.h, 0.05) : 0, on ? side : 0);
        m.compose(t.cur, q, s);
        mesh.setMatrixAt(i, m);
      });
      mesh.instanceMatrix.needsUpdate = true;
      ringItems.forEach((it, i) => {
        const r = (!api.filter || api.filter(it.p)) ? Math.max(it.trueSide * 0.62, api.minSide * 1.1) : 0;
        s.set(r, 1, r);
        m.compose(it.cur, q, s);
        ringMesh.setMatrixAt(i, m);
      });
      ringMesh.instanceMatrix.needsUpdate = true;
      const qq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.35));
      capped.forEach((t, k) => {
        const side = (!api.filter || api.filter(t.p)) ? Math.max(t.trueSide, api.minSide) : 0;
        for (let j = 0; j < 2; j++) {
          const pos = t.cur.clone(); pos.y += t.h * (0.72 + j * 0.035);
          s.set(side, 1, side);
          m.compose(pos, qq, s);
          brk.setMatrixAt(2 * k + j, m);
        }
      });
      brk.instanceMatrix.needsUpdate = true;
    },
    setHighlight(ids) {
      const set = new Set(Array.isArray(ids) ? ids : ids ? [ids] : []);
      const a = mesh.geometry.getAttribute('aHi');
      tall.forEach((t, i) => { a.array[i] = set.has(t.p.id) ? 1 : 0; });
      a.needsUpdate = true;
    },
  };
  api.update();
  return api;
}

/** Power plants: cylinders by fuel; retired plants as translucent ghosts. `api`: an earlier (empty) result to fill in place. */
export function buildSupply(plants, api = { group: new THREE.Group(), radius: 1.2, filter: null }) {
  const group = api.group;
  group.clear();
  const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 18, 1, false);
  cyl.translate(0, 0.5, 0);
  const live = plants.filter((p) => p.status === 'op');
  const ghost = plants.filter((p) => p.status === 'retired');
  const planned = plants.filter((p) => p.status === 'planned');
  const mk = (list, mat) => {
    const im = new THREE.InstancedMesh(cyl, mat, Math.max(list.length, 1));
    im.count = list.length;
    const col = new THREE.Color();
    list.forEach((p, i) => {
      p.h = heightKm(p.mw); p.map = new THREE.Vector3(p.x, 0, -p.y); p.cur = p.map.clone();
      im.setColorAt(i, col.set(FUEL_COLOR[p.fuel] ?? FUEL_COLOR.other));
    });
    if (list.length) im.instanceColor.needsUpdate = true;
    im.userData.items = list;
    im.userData.kind = 'plant';
    im.frustumCulled = false;
    group.add(im);
    return im;
  };
  const liveMesh = mk(live, new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.0 }));
  const ghostMesh = mk(ghost, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.22, depthWrite: false }));
  const plannedMesh = mk(planned, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, depthWrite: false, wireframe: true }));
  ghostMesh.renderOrder = 7; plannedMesh.renderOrder = 7;
  Object.assign(api, {     // api.filter: (plant) => boolean
    live, ghost, planned, meshes: [liveMesh, ghostMesh, plannedMesh],
    update() {
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      for (const im of api.meshes) {
        im.userData.items.forEach((p, i) => {
          const on = !api.filter || api.filter(p);
          s.set(on ? api.radius * 2 : 0, on ? Math.max(p.h, 0.05) : 0, on ? api.radius * 2 : 0);
          m.compose(p.cur, q, s);
          im.setMatrixAt(i, m);
        });
        im.instanceMatrix.needsUpdate = true;
      }
    },
  });
  api.update();
  return api;
}

/** A vertical MW ruler (thin bar + ticks) placed at `origin`. Labels are added by the caller. */
export function buildRuler() {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: PAL.ink, transparent: true, opacity: 0.85, depthWrite: false });
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.18, heightKm(2000), 0.18), mat);
  bar.position.y = heightKm(2000) / 2;
  group.add(bar);
  const ticks = [250, 500, 1000, 1500, 2000];
  for (const t of ticks) {
    const tk = new THREE.Mesh(new THREE.BoxGeometry(t % 1000 === 0 ? 2.4 : 1.4, 0.16, 0.16), mat);
    tk.position.set((t % 1000 === 0 ? 1.2 : 0.7), heightKm(t), 0);
    group.add(tk);
  }
  group.userData.ticks = ticks;
  group.renderOrder = 9;
  return group;
}
