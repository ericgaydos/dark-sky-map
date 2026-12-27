// Turns the newest scan of the GOES-19 weather satellite into a picture in the same shape as the forecast's cloud pictures.
import { File as Hdf5 } from 'jsfive'
import sharp from 'sharp'
import { EAST, H, HOUR, NORTH, R, SOUTH, STEP, W, WEST, get, merc, name, stamp, webp } from './forecast.js'
import { blur, sample } from './image.js'

const BUCKET = 'https://noaa-goes19.s3.amazonaws.com'
const COLS = 2500, ROWS = 1500                                               // the satellite's own picture of the continental US
const PIXEL = 5.6e-5, FIRST_X = -.101332, FIRST_Y = .128212                  // its viewing angles, radians
const FAR = 35786023, WIDE = 6378137, TALL = 6356752.31414, ABOVE = -75      // satellite height, the Earth's radii, longitude below it
const TOO_OLD = 90 * 60e3

/** The files of one kind for an hour: scan start in ms and address, oldest first. */
async function scans(kind, match, hour) {
  const d = new Date(hour), day = Math.floor((hour - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5) + 1
  const prefix = `${kind}/${d.getUTCFullYear()}/${String(day).padStart(3, '0')}/${String(d.getUTCHours()).padStart(2, '0')}/`
  const list = new TextDecoder().decode(await get(`${BUCKET}/?list-type=2&prefix=${prefix}${match}`))
  return [...list.matchAll(/<Key>([^<]*_s(\d{4})(\d{3})(\d\d)(\d\d)(\d\d)\d_[^<]*)<\/Key>/g)]
    .map(([, key, y, n, h, m, s]) => ({ time: Date.UTC(y, 0, n, h, m, s), url: `${BUCKET}/${key}` })).sort((a, b) => a.time - b.time)
}

/** The newest scan for which both files are out, or null. */
export async function newestScan(now) {
  for (const hour of [now, now - HOUR]) {
    const [masks, heats] = await Promise.all([scans('ABI-L2-ACMC', 'OR_ABI-L2-ACMC-', hour), scans('ABI-L2-CMIPC', 'OR_ABI-L2-CMIPC-M6C13_', hour)])
    for (const mask of masks.reverse()) {
      const heat = heats.find(h => Math.abs(h.time - mask.time) < 60e3)
      if (heat) return { time: mask.time, mask: mask.url, heat: heat.url }
    }
  }
  return null
}

const read = (bytes, field) => new Hdf5(bytes.buffer, 'scan.nc').get(field).value

/** Where each picture point falls in the satellite's own picture. */
function layout() {
  const col = new Float32Array(W * H), row = new Float32Array(W * H), far = FAR + WIDE, squash = 1 - TALL * TALL / WIDE / WIDE
  for (let y = 0, i = 0; y < H; y++) {
    const lat = Math.atan(Math.sinh(merc(NORTH) - (y + .5) / H * (merc(NORTH) - merc(SOUTH))))
    const c = Math.atan(TALL * TALL / WIDE / WIDE * Math.tan(lat)), r = TALL / Math.sqrt(1 - squash * Math.cos(c) ** 2)
    for (let x = 0; x < W; x++, i++) {
      const l = (WEST + (x + .5) * STEP - ABOVE) * R
      const sx = far - r * Math.cos(c) * Math.cos(l), sy = -r * Math.cos(c) * Math.sin(l), sz = r * Math.sin(c)
      col[i] = (Math.asin(-sy / Math.hypot(sx, sy, sz)) - FIRST_X) / PIXEL
      row[i] = (FIRST_Y - Math.atan(sz / sx)) / PIXEL
    }
  }
  return { col, row }
}

/** Cloud cover for a scan, 0 to 1. `fill` is the forecast for the same moment, used where the satellite has no data. */
export function cloudPicture(chance, heat, fill) {
  const seen = new Float32Array(COLS * ROWS), cloud = new Float32Array(COLS * ROWS), warm = new Float32Array(COLS * ROWS)
  for (let i = 0; i < seen.length; i++) {
    const p = chance[i] & 65535, t = heat[i]
    if (p === 65535 || t === -1 || t === 65535) { warm[i] = 285; continue }
    seen[i] = 1; cloud[i] = p * 1.5261e-5; warm[i] = t * .06145332 + 89.62   // cloud chance, and temperature in kelvin
  }
  const { col, row } = layout(), n = W * H, valid = new Float32Array(n), cover = new Float32Array(n), depth = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const c = col[i], r = row[i]
    if (c < 0 || r < 0 || c > COLS - 1 || r > ROWS - 1) continue
    valid[i] = sample(seen, COLS, ROWS, c, r); cover[i] = sample(cloud, COLS, ROWS, c, r)
    // Higher cloud is colder. It is drawn denser, which gives the clouds their shape.
    depth[i] = .45 + .55 * Math.min(1, Math.max(0, (285 - sample(warm, COLS, ROWS, c, r)) / 60)) ** .7
  }
  const even = blur(cover, W, H, 1.8), trust = blur(valid, W, H, 25), out = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    // The satellite often mistakes a shoreline for a thin line of cloud. Weak and thin signals are dropped.
    const s = Math.min(1, Math.max(0, (even[i] - .25) / .6)), v = s * s * (3 - 2 * s) * depth[i], k = Math.min(1, Math.max(0, 2 * trust[i] - 1))
    out[i] = Math.round(255 * (v * k + fill(i) * (1 - k)))
  }
  return out
}

const shown = store => store.get('satellite.json', { type: 'json', consistency: 'strong' })

/** What the page may show now: { time, file }, or null when the last scan is too old. */
export async function latestScan(store, now = Date.now()) {
  const s = await shown(store)
  return s && now - Date.parse(s.time) < TOO_OLD ? s : null
}

/** Brings the store up to the newest scan. Does nothing when it already is. */
export async function refreshSatellite(store, now = Date.now()) {
  const [scan, before, forecast] = await Promise.all([newestScan(now), shown(store), store.get('latest.json', { type: 'json' })])
  if (!scan || !forecast || before?.time === stamp(scan.time)) return null
  const hours = forecast.hours.map(h => Date.parse(h)), k = Math.min(hours.length - 2, Math.max(0, Math.floor((scan.time - hours[0]) / HOUR)))
  const grey = async t => sharp(Buffer.from(await store.get(`${forecast.folder}/cloud-${name(t)}.webp`, { type: 'arrayBuffer' }))).extractChannel(0).raw().toBuffer()
  const [mask, heat, a, b] = await Promise.all([get(scan.mask), get(scan.heat), grey(hours[k]), grey(hours[k + 1])])
  const f = Math.min(1, Math.max(0, (scan.time - hours[k]) / HOUR))
  const picture = cloudPicture(read(mask, 'Cloud_Probabilities'), read(heat, 'CMI'), i => (a[i] * (1 - f) + b[i] * f) / 255)
  const file = `satellite/${stamp(scan.time).replace(/\D/g, '')}.webp`
  await store.set(file, new Blob([await webp(picture, 72)]))
  await store.setJSON('satellite.json', { time: stamp(scan.time), file })
  for (const { key } of (await store.list({ prefix: 'satellite/' })).blobs) if (key !== file && key !== before?.file) await store.delete(key)
  return scan
}
