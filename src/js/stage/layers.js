// Builders that turn decoded .lyr layers into Three.js objects.
// World frame: x = east (km), y = up (km), z = -north (km).
import * as THREE from '../../vendor/site3d.min.js';
import { eachPolyline } from './lyr.js';

export const PAL = {
  bg: 0x04070c, teal: 0x3ce8d0, amber: 0xffb640, red: 0xff6e5e, slate: 0x8aa6d6, green: 0x6fe08a,
  ink: 0xe7edf3, faint: 0x7690aa,
};

const _c = new THREE.Color();

let made = 0;
/**
 * Lines go over the shaded areas (three.js draws `transparent` things last), one above the other in the order their materials were
 * made: a layer that loads late has its material made early. `under` keeps a line below the shaded areas, as a quiet background.
 */
export const lineMaterial = ({ width = 1.2, opacity = 1, under = false } = {}) => {
  const mat = new THREE.LineMaterial({ linewidth: width, vertexColors: true, transparent: !under, opacity, depthWrite: false, worldUnits: false });
  mat.userData.order = made++;
  return mat;
};

/**
 * Fat lines from a line section. opts:
 *  y: height above ground (km); width: px; color(feature, index) -> hex|null (null = skip);
 *  prefix: 'l'; opacity; under; mat: a material made earlier with lineMaterial() (then width, opacity and under are its own)
 */
export function buildLines(L, opts) {
  const { y = 0.1, prefix = 'l', color } = opts;
  const pos = L.arrays[prefix + '_pos'], q = L.q;
  const runs = []; let n = 0;
  eachPolyline(L, prefix, (fi, a, b) => {
    const hex = color ? color(L.features[fi] || {}, fi) : 0xffffff;
    if (hex != null && b - a > 1) { runs.push([hex, a, b]); n += b - a - 1; }
  });
  const P = new Float32Array(n * 6), C = new Float32Array(n * 6);
  let o = 0;
  for (const [hex, a, b] of runs) {
    _c.set(hex);
    for (let k = a; k < b - 1; k++, o += 6) {
      P[o] = pos[2 * k] * q; P[o + 1] = y; P[o + 2] = -pos[2 * k + 1] * q;
      P[o + 3] = pos[2 * k + 2] * q; P[o + 4] = y; P[o + 5] = -pos[2 * k + 3] * q;
      C[o] = C[o + 3] = _c.r; C[o + 1] = C[o + 4] = _c.g; C[o + 2] = C[o + 5] = _c.b;
    }
  }
  const geo = new THREE.LineSegmentsGeometry();
  geo.setPositions(P);
  geo.setColors(C);
  const mat = opts.mat || lineMaterial(opts);
  const obj = new THREE.LineSegments2(geo, mat);
  obj.renderOrder = 5 + mat.userData.order / 100;      // fixed, or crossing lines would swap places as the map turns
  obj.userData.lineMaterial = mat;
  return obj;
}

/** Flat filled polygons. color(feature, index) -> hex|null (null = transparent / skipped) */
export function buildPolys(L, opts) {
  const { y = 0.02, prefix = 'p', color, opacity = 0.2 } = opts;
  const pos = L.arrays[prefix + '_pos'], idx = L.arrays[prefix + '_idx'], vf = L.arrays[prefix + '_vfeat'], q = L.q;
  const n = vf.length;
  const P = new Float32Array(n * 3), C = new Float32Array(n * 4);
  const cache = new Map();
  for (let i = 0; i < n; i++) {
    P[3 * i] = pos[2 * i] * q; P[3 * i + 1] = y; P[3 * i + 2] = -pos[2 * i + 1] * q;
    const fi = vf[i];
    if (!cache.has(fi)) { const h = color ? color(L.features[fi] || {}, fi) : 0xffffff; cache.set(fi, h); }
    const h = cache.get(fi);
    if (h == null) { C[4 * i + 3] = 0; continue; }
    _c.set(h); C[4 * i] = _c.r; C[4 * i + 1] = _c.g; C[4 * i + 2] = _c.b; C[4 * i + 3] = 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(C, 4));
  // leave out the triangles of skipped features: they would be drawn, fully transparent, on every frame
  const used = [...cache.values()].includes(null) ? idx.filter((v, i) => cache.get(vf[idx[i - (i % 3)]]) != null) : idx;
  geo.setIndex(new THREE.BufferAttribute(used, 1));
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return mesh;
}

/** Hatched polygons (used for "outline only" areas such as the aquifer). */
export function buildHatch(L, opts) {
  const mesh = buildPolys(L, { ...opts, opacity: opts.opacity ?? 0.35 });
  const spacing = opts.spacing ?? 2.2;
  mesh.material.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWxz;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWxz = (modelMatrix * vec4(position,1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vWxz;`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        float s = fract((vWxz.x + vWxz.y) / ${spacing.toFixed(2)});
        gl_FragColor.a *= smoothstep(0.62, 0.7, s) * (1.0 - smoothstep(0.9, 0.98, s));`);
  };
  return mesh;
}

/** Ground: projected lat/lon grid textured with the baked hillshade. */
export function buildGround(L, texture) {
  const { w, h } = L.header.grid;
  const pos = L.arrays.g_pos, q = L.q;
  const P = new Float32Array(w * h * 3), UV = new Float32Array(w * h * 2);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i;
    P[3 * k] = pos[2 * k] * q; P[3 * k + 1] = 0; P[3 * k + 2] = -pos[2 * k + 1] * q;
    UV[2 * k] = i / (w - 1); UV[2 * k + 1] = 1 - j / (h - 1);
  }
  const I = [];
  for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
    const a = j * w + i; I.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
  geo.setIndex(I);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: texture }, dark: { value: new THREE.Color(0x070c14) }, lite: { value: new THREE.Color(0x2a3a4e) } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
    fragmentShader: `uniform sampler2D map; uniform vec3 dark; uniform vec3 lite; varying vec2 vUv;
      void main(){ float s = texture2D(map, vUv).r; s = smoothstep(0.35, 1.0, s);
        gl_FragColor = vec4(mix(dark, lite, s), 1.0); }`,
    depthWrite: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 0;
  mesh.userData.pickPlane = true;
  return mesh;
}

/** Keep LineMaterial resolutions in sync with the drawing buffer. */
export function syncLineResolution(root, w, h) {
  root.traverse((o) => { if (o.userData.lineMaterial) o.userData.lineMaterial.resolution.set(w, h); });
}
