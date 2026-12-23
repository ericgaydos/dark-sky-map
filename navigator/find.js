// Finds the nearest dark sky. The search file and its format are described in tools/make_navigator.py.
const NORTH = 75.002083, WEST = -180.002083, ROWS = 56, COLS = 144, SIDE = 2.5, T = 300, RAD = Math.PI / 180
const FILE = new URL('../data/navigator.bin', import.meta.url).href
const KM = 12742                                 // the Earth's diameter
const wrap = d => ((d + 180) % 360 + 360) % 360 - 180

async function bytes(from, to) {
  const r = await fetch(FILE, { headers: { Range: `bytes=${from}-${to - 1}` } })
  if (!r.ok) throw Error(r.status)
  const b = await r.arrayBuffer()
  return r.status === 206 ? b : b.slice(from, to)
}
const unzip = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())

let index
const loadIndex = () => index ??= (async () => {
  let b = await bytes(0, 16384)
  const end = 8 + new DataView(b).getUint32(4, true)
  if (end > b.byteLength) b = await bytes(0, end)
  const raw = await unzip(b.slice(8, end)), view = new DataView(raw.buffer), tiles = []
  for (let p = 0, at = end; p < raw.length;) {
    const size = view.getUint32(p, true), n = raw[p + 4]
    tiles.push({ at, size, networks: raw.slice(p + 5, p + 5 + n) })
    at += size; p += 5 + n
  }
  return tiles
})().catch(e => { index = null; throw e })

const cache = new Map()
function tile(tiles, i) {
  if (!cache.has(i)) {
    const p = bytes(tiles[i].at, tiles[i].at + tiles[i].size).then(unzip).then(a => {
      const w = T / 4
      for (let k = 2500 + w; k < a.length; k++) a[k] ^= a[k - w]
      return { network: a.subarray(0, 2500), cells: a.subarray(2500) }
    })
    p.catch(() => cache.delete(i))
    cache.set(i, p)
    if (cache.size > 200) cache.delete(cache.keys().next().value)
  }
  return cache.get(i)
}

const haversine = (cosLat, lat, lng, lat2, lng2) =>
  Math.sin((lat2 - lat) * RAD / 2) ** 2 + cosLat * Math.cos(lat2 * RAD) * Math.sin((lng2 - lng) * RAD / 2) ** 2
const km = h => KM * Math.asin(Math.sqrt(Math.min(1, h)))
export const distance = (a, b) => km(haversine(Math.cos(a.lat * RAD), a.lat, a.lng, b.lat, b.lng))

/** Compass direction to set off in, degrees from true north. */
export function bearing(a, b) {
  const p = a.lat * RAD, q = b.lat * RAD, d = (b.lng - a.lng) * RAD
  return (Math.atan2(Math.sin(d) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(d)) / RAD + 360) % 360
}

/** The least distance from a point to anywhere in a tile. */
function reach({ lat, lng }, i) {
  const top = NORTH - Math.floor(i / COLS) * SIDE, bottom = top - SIDE
  const side = wrap(lng - (WEST + (i % COLS + .5) * SIDE)), away = Math.abs(side) - SIDE / 2
  if (away <= 0) return Math.max(0, lat - top, bottom - lat) * RAD * KM / 2
  // The nearest point of the tile's near edge, which on a globe is not at the same latitude
  const near = away >= 90 ? (lat >= 0 ? 90 : -90) : Math.atan(Math.tan(lat * RAD) / Math.cos(away * RAD)) / RAD
  return km(haversine(Math.cos(lat * RAD), lat, 0, Math.min(top, Math.max(bottom, near)), away))
}

/** The road network a point is on: the closest one within about 40 km, or 0. */
async function networkAt(tiles, here) {
  const near = tiles.map((_, i) => i).filter(i => reach(here, i) < 40)
  let best = 40, id = 0
  for (const i of near) {
    const { network } = await tile(tiles, i), top = NORTH - Math.floor(i / COLS) * SIDE, left = WEST + i % COLS * SIDE
    for (let k = 0; k < 2500; k++) {
      if (!network[k]) continue
      const d = distance(here, { lat: top - (Math.floor(k / 50) + .5) / 20, lng: left + (k % 50 + .5) / 20 })
      if (d < best) { best = d; id = network[k] }
    }
  }
  return id
}

/** The closest place to go in one tile, if it beats `best` km. */
function closest(here, i, { network, cells }, id, best) {
  const top = NORTH - Math.floor(i / COLS) * SIDE, left = WEST + i % COLS * SIDE, cosLat = Math.cos(here.lat * RAD)
  let limit = Math.sin(Math.min(best / KM, Math.PI / 2)) ** 2, found = null
  for (let r = 0; r < T; r++) {
    const lat = top - (r + .5) / 120
    if (Math.sin((lat - here.lat) * RAD / 2) ** 2 >= limit) continue
    for (let c = 0; c < T; c++) {
      if (!(cells[(r * T + c) >> 2] >> (c & 3) * 2 & 2)) continue
      if (id && network[Math.floor(r / 6) * 50 + Math.floor(c / 6)] !== id) continue
      const lng = left + (c + .5) / 120, h = haversine(cosLat, here.lat, here.lng, lat, lng)
      if (h < limit) { limit = h; found = { lat, lng: wrap(lng), km: km(h) } }
    }
  }
  return found
}

async function search(tiles, here, id) {
  const order = tiles.map((t, i) => ({ i, d: t.networks.length && (!id || t.networks.includes(id)) ? reach(here, i) : Infinity }))
    .filter(t => t.d < Infinity).sort((a, b) => a.d - b.d)
  let best = null
  for (let k = 0; k < order.length && !(best && order[k].d >= best.km); k += 4) {
    const some = order.slice(k, k + 4)           // four at a time, so a slow phone connection waits less
    const loaded = await Promise.all(some.map(t => tile(tiles, t.i)))
    some.forEach((t, j) => { best = closest(here, t.i, loaded[j], id, best ? best.km : Infinity) ?? best })
  }
  return best
}

/**
 * The nearest dark sky to { lat, lng }: { dark } when the point is already under one, otherwise { lat, lng, km, bearing, across }.
 * `across` means no road leads there, so it is over the sea. Null when the point is outside the map.
 */
export async function nearest(here) {
  const y = (NORTH - here.lat) / SIDE, x = ((here.lng - WEST) % 360 + 360) % 360 / SIDE
  if (y < 0 || y >= ROWS) return null
  const tiles = await loadIndex(), { cells } = await tile(tiles, Math.floor(y) * COLS + Math.floor(x))
  const at = Math.floor(y % 1 * T) * T + Math.floor(x % 1 * T)
  if (cells[at >> 2] >> (at & 3) * 2 & 1) return { dark: true }
  const id = await networkAt(tiles, here)
  let place = id ? await search(tiles, here, id) : null
  const across = !place
  place ??= await search(tiles, here, 0)
  return { ...place, bearing: bearing(here, place), across }
}
