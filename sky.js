// The brightness data: reading it, naming it and colouring it.
const Z = 7, T = 512
const archive = file => new pmtiles.PMTiles(new URL(file, import.meta.url).href)
// Two maps on one scale: straight overhead, and the average over the whole visible sky. 22 is a natural sky in both.
const MAPS = { overhead: archive('data/sky.pmtiles'), whole: archive('data/allsky.pmtiles') }
const cache = new Map()

/** Brightness bytes for one tile, or null where the map has no data. */
function tile(view, z, x, y) {
  const key = `${view}/${z}/${x}/${y}`
  let p = cache.get(key)
  if (p) cache.delete(key)                       // re-inserted below, so the oldest entry is always first
  else {
    p = MAPS[view].getZxy(z, x, y).then(r => {
      if (!r) return null
      const a = new Uint8Array(r.data)
      for (let i = 0; i < a.length; i += T)      // undo the left-difference used in make_tiles.py
        for (let j = i + 1; j < i + T; j++) a[j] += a[j - 1]
      return a
    })
    p.catch(() => cache.delete(key))             // allow a retry after a network failure
  }
  cache.set(key, p)
  if (cache.size > 96) cache.delete(cache.keys().next().value)
  return p
}

const mag = v => 16 + (v - 1) * .025

/** Brightness at a point for 'overhead' or 'whole', or null where the map has no data. */
export async function skyAt(view, lng, lat) {
  const n = T << Z, s = Math.sin(lat * Math.PI / 180)
  const px = Math.floor((((lng + 180) / 360) % 1 + 1) % 1 * n)
  const py = Math.floor((.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n)
  if (py < 0 || py >= n) return null
  const a = await tile(view, Z, Math.floor(px / T), Math.floor(py / T))
  const v = a && a[(py % T) * T + px % T]
  return v ? mag(v) : null
}

/** Artificial light as a multiple of the natural sky. */
export const artificial = m => Math.max(0, 10 ** ((22 - m) / 2.5) - 1)

// Names for a whole-sky reading. The first two limits are the ones the Sky Tracker device uses.
const NAMES = [[21.7, 'Very dark sky.'], [21.1, 'Fairly dark sky.'], [20.5, 'Some light pollution.'],
  [19, 'Bright sky, like a suburb.'], [0, 'Very bright sky, like a city.']]
export const describe = m => NAMES.find(([limit]) => m >= limit - 1e-9)[1]

// Colour stops: mag/arcsec², red, green, blue, opacity. Lightness rises steadily so brighter sky always looks brighter.
const STOPS = [
  [22.0, 20, 24, 48, 0], [21.9, 30, 38, 92, .7], [21.5, 36, 74, 140, .85], [21.0, 32, 112, 140, .9], [20.3, 78, 142, 122, .92],
  [19.5, 172, 160, 88, .94], [18.7, 222, 160, 74, .96], [17.7, 242, 172, 112, .97], [16.0, 255, 226, 200, 1]]
const NO_DATA = [72, 74, 82, 150]
export const DARKEST = 22, BRIGHTEST = 16

function colour(m) {
  if (m >= STOPS[0][0]) return [0, 0, 0, 0]
  const i = STOPS.findIndex(s => m >= s[0])
  const a = STOPS[i - 1], b = STOPS[i], t = (a[0] - m) / (a[0] - b[0])
  return [1, 2, 3, 4].map(k => (a[k] + (b[k] - a[k]) * t) * (k === 4 ? 255 : 1))
}
const palette = new Uint32Array(256)
const pack = c => new Uint32Array(new Uint8ClampedArray(c).buffer)[0]
palette[0] = pack(NO_DATA)
for (let v = 1; v < 256; v++) palette[v] = pack(colour(mag(v)))

/** Position along the scale, 0 at the darkest end. Dark skies get more room because small steps matter there. */
export const along = m => Math.sqrt(Math.min(1, Math.max(0, (DARKEST - m) / (DARKEST - BRIGHTEST))))
export const gradient = 'linear-gradient(90deg,' + STOPS.map(([m, r, g, b, o]) =>
  `rgba(${r},${g},${b},${o}) ${(along(m) * 100).toFixed(1)}%`).join() + ')'

/** MapLibre protocol: sky://view/z/x/y gives the coloured picture of a tile. */
export async function skyProtocol({ url }) {
  const [view, ...zxy] = url.slice(6).split('/')
  const a = await tile(view, ...zxy.map(Number)), image = new ImageData(T, T), out = new Uint32Array(image.data.buffer)
  if (a) for (let i = 0; i < out.length; i++) out[i] = palette[a[i]]
  else out.fill(palette[0])
  return { data: await createImageBitmap(image) }
}
