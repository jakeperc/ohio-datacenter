// Loader for the binary .lyr layer format written by tools/geo.py:
// 'LYR2' | u32 header length | header JSON | 8-byte-aligned typed arrays.
const TYPES = { int16: Int16Array, uint16: Uint16Array, uint32: Uint32Array, int32: Int32Array, float32: Float32Array };

/** The build this script belongs to ("?v=..."), for the files it asks for: never mix them with another build's (tools/dist.py). */
export const V = new URL(import.meta.url).search;

/** Phones drop requests: try a failed download once more before giving up on it. */
export const twice = (load) => load().catch(() => new Promise((r) => setTimeout(r, 400)).then(load));
/** A request that gets no answer at all in 20 s counts as failed. A slow download that has started is left alone. */
const answered = (p, url) => new Promise((ok, no) => {
  const t = setTimeout(() => no(new Error(`${url}: no answer`)), 20000);
  p.then(ok, no).finally(() => clearTimeout(t));
});
/** The page starts the first files itself, before the scripts are in (see the script at the top of index.html). */
const started = (url) => { const e = window.__early, p = e && e[url]; if (p) delete e[url]; return p; };
export const get = (url) => twice(async () => {
  const r = await answered(started(url) || fetch(url + V), url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r;
});

/** Low and high bytes are stored apart, for each of s interleaved components, because that compresses better (encode() in tools/geo.py). */
function unsplit(T, buf, at, n, s) {
  const w = T.BYTES_PER_ELEMENT, m = n / s, from = new Uint8Array(buf, at, n * w), to = new Uint8Array(n * w);
  let p = 0;
  for (let c = 0; c < s; c++) for (let k = 0; k < w; k++) for (let j = 0; j < m; j++) to[(j * s + c) * w + k] = from[p++];
  return new T(to.buffer);
}

export async function loadLyr(url) {
  const res = await get(url);
  const buf = await res.arrayBuffer();
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== 'LYR2') throw new Error(`layer ${url}: bad magic`);
  const hlen = new DataView(buf).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hlen)));
  const base = 8 + hlen;
  const arrays = {};
  for (const [name, a] of Object.entries(header.arrays)) {
    let arr = a.split ? unsplit(TYPES[a.dtype], buf, base + a.offset, a.count, a.split) : new TYPES[a.dtype](buf, base + a.offset, a.count);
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
