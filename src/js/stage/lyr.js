// Loader for the binary .lyr layer format written by tools/geo.py:
// 'LYR1' | u32 header length | header JSON | 8-byte-aligned typed arrays.
const TYPES = { int16: Int16Array, uint16: Uint16Array, uint32: Uint32Array, int32: Int32Array, float32: Float32Array };

/** Phones drop requests: try a failed download once more before giving up on the 3D map. */
export const twice = (load) => load().catch(() => new Promise((r) => setTimeout(r, 400)).then(load));
export const get = (url) => twice(async () => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r; });

export async function loadLyr(url) {
  const res = await get(url);
  const buf = await res.arrayBuffer();
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== 'LYR1') throw new Error(`layer ${url}: bad magic`);
  const hlen = new DataView(buf).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hlen)));
  const base = 8 + hlen;
  const arrays = {};
  for (const [name, a] of Object.entries(header.arrays)) {
    let arr = new TYPES[a.dtype](buf, base + a.offset, a.count);
    if (a.delta) {   // stored as per-component deltas (stride a.delta); undo with a running sum (int16 wrap-around is exact)
      arr = arr.slice();
      for (let i = a.delta; i < arr.length; i++) arr[i] = arr[i] + arr[i - a.delta];
    }
    arrays[name] = arr;
  }
  return { header, arrays, q: header.quantum_km, features: header.features || [] };
}

// Iterate polylines of a line section: cb(featureIndex, startVertex, endVertexExclusive)
export function eachPolyline(L, prefix, cb) {
  const start = L.arrays[prefix + '_start'], feat = L.arrays[prefix + '_feat'];
  for (let i = 0; i < feat.length; i++) cb(feat[i], start[i], start[i + 1]);
}
