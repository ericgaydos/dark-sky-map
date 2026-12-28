// Turns the newest cloud forecast into the pictures weather.js draws. The Netlify version of tools/make_weather.py; the two
// write the same files.
import sharp from 'sharp'
import { readField } from './grib.js'
import { blur, flow, sample, shrink } from './image.js'

export const HOUR = 3600e3
const BUCKET = 'https://noaa-nbm-grib2-pds.s3.amazonaws.com'
export const WEST = -125.5, EAST = -66, SOUTH = 24, NORTH = 50, STEP = .03           // the picture: degrees, and degrees of longitude per point
const DARK = -18                                                             // an hour is dark with the sun at or below this height
// Chance that at least 90% of the dark hours stay clear, from the average and the highest cloud forecast within about 40 km.
// Fitted to 28 nights through 2026 against the satellite's cloud mask. See "Clear tonight" in the README.
const chance = (mean, most) => 1 / (1 + Math.exp(1.674 * Math.log1p(mean) + 1.094 * Math.log1p(most) - 8.061))
// Places likely to stay clear are left unmarked. The edge lies at a 30% risk of cloud and fades over this range, because a forecast
// cannot say exactly where the clear sky ends.
const RISK_FROM = .2, RISK_TO = .4
export const VERSION = 3                                                     // of the files; a new one makes the service remake them
const LEFT = -3272421.46, TOP = 3790842.11, CELL = 2539.7, RADIUS = 6371200  // the forecast grid, metres
export const R = Math.PI / 180
export const merc = lat => Math.asinh(Math.tan(lat * R))
export const W = Math.round((EAST - WEST) / STEP), H = Math.round((merc(NORTH) - merc(SOUTH)) / (STEP * R))

export const name = t => new Date(t).toISOString().replace(/[-T:]/g, '').slice(0, 10)
export const stamp = t => new Date(t).toISOString().slice(0, 16) + 'Z'
const fileUrl = (run, hour) => `${BUCKET}/blend.${name(run).slice(0, 8)}/${name(run).slice(8)}/core/blend.t${name(run).slice(8)}z.core.f${String(hour).padStart(3, '0')}.co.grib2`

/** Fetches a file, or part of one. Null when it does not exist. */
export async function get(url, range) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { headers: range ? { Range: `bytes=${range}` } : {}, signal: AbortSignal.timeout(45e3) })
      if (r.status === 404) return null
      if (!r.ok) throw Error(`${url} ${r.status}`)
      return new Uint8Array(await r.arrayBuffer())
    } catch (e) { if (attempt === 3) throw e; await new Promise(done => setTimeout(done, 500 * 2 ** attempt)) }
  }
}

/** The hours to show, and the newest run that already covers them. */
export async function newestRun(now) {
  let first = Math.floor(now / HOUR) * HOUR, last = Math.floor(now / (24 * HOUR)) * 24 * HOUR + 16 * HOUR   // 16 UTC is after sunrise everywhere here
  if (last - first < 3 * HOUR) last += 24 * HOUR
  for (let run = first; last - run <= 36 * HOUR; run -= HOUR) {              // past 36 hours the forecast is not hourly in every run
    if (await get(fileUrl(run, (last - run) / HOUR) + '.idx')) {
      const hours = []
      for (let t = Math.max(first, run + HOUR); t <= last; t += HOUR) hours.push(t)
      return { run, name: name(run), hours }
    }
  }
  throw Error('no complete forecast run found')
}

async function skyCover(run, hour) {
  const url = fileUrl(run, hour), index = await get(url + '.idx')
  if (!index) throw Error('missing ' + url)
  const lines = new TextDecoder().decode(index).trim().split('\n'), i = lines.findIndex(l => /:TCDC:surface:[^:]*fcst:$/.test(l))
  if (i < 0) throw Error('no sky cover in ' + url)
  const start = lines[i].split(':')[1], end = lines[i + 1] ? lines[i + 1].split(':')[1] - 1 : ''
  const field = readField(await get(url, `${start}-${end}`))
  if (field.width !== 2345 || field.height !== 1597) throw Error('the forecast grid has changed')
  return field.values
}

export function sunHeight(time, lng, lat) {
  const n = time / 864e5 - 10957.5, g = (357.528 + .9856003 * n) * R
  const l = (280.46 + .9856474 * n + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * R, e = 23.439 * R
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l))
  const h = ((18.697374558 + 24.06570982441908 * n) % 24 * 15 + lng) * R - ra
  return Math.asin(Math.sin(lat * R) * Math.sin(dec) + Math.cos(lat * R) * Math.cos(dec) * Math.cos(h)) / R
}

/** Where each picture point falls on the forecast grid, and how far it is faded at the grid's edge. */
function layout() {
  const col = new Float32Array(W * H), row = new Float32Array(W * H), inside = new Float32Array(W * H), lats = []
  const n = Math.sin(25 * R), polar = lat => Math.tan(Math.PI / 4 + lat * R / 2) ** -n
  const f = RADIUS * Math.cos(25 * R) / n / polar(25), r0 = f * polar(25)
  for (let y = 0, i = 0; y < H; y++) {
    const lat = Math.atan(Math.sinh(merc(NORTH) - (y + .5) / H * (merc(NORTH) - merc(SOUTH)))) / R, r = f * polar(lat)
    lats.push(lat)
    for (let x = 0; x < W; x++, i++) {
      const a = n * (WEST + (x + .5) * STEP + 95) * R
      col[i] = (r * Math.sin(a) - LEFT) / CELL - .5
      row[i] = (TOP - (r0 - r * Math.cos(a))) / CELL - .5
      inside[i] = Math.min(1, Math.max(0, Math.min(row[i], 1596 - row[i], col[i], 2344 - col[i]) / 20))
    }
  }
  return { col, row, inside, lats }
}

/** Movement of the cloud pattern between two hours, smoothed to the scale of weather systems, one point per 16 by 16. */
export function drift(a, b) {
  const scale = g => { const f = new Float32Array(g.length); for (let i = 0; i < f.length; i++) f[i] = g[i] / 255; return shrink(f, W, H, 4) }
  const w = W >> 2, h = H >> 2, p = scale(a), { u, v } = flow(p, scale(b), w, h)
  const soft = blur(p, w, h, .7), edge = new Float32Array(w * h)
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++)
    edge[i] = Math.hypot(soft[x < w - 1 ? i + 1 : i] - soft[x ? i - 1 : i], soft[y < h - 1 ? i + w : i] - soft[y ? i - w : i])
  const busy = blur(edge, w, h, 3)               // trust the movement where there is a cloud edge to follow
  for (let i = 0; i < busy.length; i++) { busy[i] += 1e-3; u[i] *= busy[i]; v[i] *= busy[i] }
  const [U, V, B] = [u, v, busy].map(f => blur(f, w, h, 5))
  for (let i = 0; i < U.length; i++) { U[i] *= 4 / B[i]; V[i] *= 4 / B[i] }
  return { width: w >> 2, height: h >> 2, u: shrink(U, w, h, 4), v: shrink(V, w, h, 4) }
}

export const webp = (grey, quality) => sharp(grey, { raw: { width: W, height: H, channels: 1 } }).toColourspace('srgb').webp({ quality, effort: 4 }).toBuffer()

/** Makes the pictures for a run, hands each to save(file, bytes), and returns what latest.json should say. */
export async function makePictures({ run, name: folder, hours }, save, now = Date.now()) {
  const { col, row, inside, lats } = layout()
  const greys = [], w = W >> 2, h = H >> 2, sum = new Float32Array(w * h), most = new Float32Array(w * h), dark = new Uint8Array(w * h), night = new Float32Array(W * H)
  const quarter = (x, y) => Math.min(h - 1, y >> 2) * w + Math.min(w - 1, x >> 2)
  for (let k = 0; k < hours.length; k += 4) {    // four at a time keeps the memory use low
    const part = hours.slice(k, k + 4)
    const fields = await Promise.all(part.map(t => skyCover(run, (t - run) / HOUR)))
    part.forEach((t, j) => {
      const field = fields[j], grey = new Uint8Array(W * H), cover = new Float32Array(W * H)
      for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
        cover[i] = Math.min(100, Math.max(0, sample(field, 2345, 1597, col[i], row[i])))
        grey[i] = Math.round(cover[i] * inside[i] * 2.55)
      }
      const near = blur(shrink(cover, W, H, 4), w, h, 2.2)                   // the sky within about 40 km
      const now = new Uint8Array(w * h)
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++)
        if (sunHeight(t, WEST + (x * 4 + 2) * STEP, lats[y * 4 + 2]) <= DARK) { now[i] = 1; dark[i]++; sum[i] += near[i]; most[i] = Math.max(most[i], near[i]) }
      for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (now[quarter(x, y)]) night[i] += cover[i]
      greys.push(grey)
      fields[j] = null
    })
  }
  await Promise.all(greys.map(async (g, k) => save(`${folder}/cloud-${name(hours[k])}.webp`, await webp(g, 72))))
  for (let k = 0; k + 1 < greys.length; k++) {
    const d = drift(greys[k], greys[k + 1]), rgb = new Uint8Array(d.u.length * 3)
    const step = m => Math.min(255, Math.max(0, Math.round(m * 4 + 128)))
    for (let i = 0; i < d.u.length; i++) { rgb[3 * i] = step(d.u[i]); rgb[3 * i + 1] = step(d.v[i]) }
    await save(`${folder}/drift-${name(hours[k])}.png`, await sharp(rgb, { raw: { width: d.width, height: d.height, channels: 3 } }).png().toBuffer())
  }
  const risk = new Float32Array(w * h), picture = new Uint8Array(W * H)
  for (let i = 0; i < risk.length; i++) risk[i] = dark[i] ? 1 - chance(sum[i] / dark[i], most[i]) : 1   // that the night does not stay clear
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    const s = Math.min(1, Math.max(0, (sample(risk, w, h, (x - 1.5) / 4, (y - 1.5) / 4) - RISK_FROM) / (RISK_TO - RISK_FROM)))
    const usual = night[i] / Math.max(1, dark[quarter(x, y)])                // the average cloud of the night gives the shading its shape
    picture[i] = Math.round(255 * inside[i] * s * s * (3 - 2 * s) * (.4 + .6 * usual / 100))
  }
  await save(`${folder}/tonight.webp`, await webp(picture, 80))
  return { version: VERSION, run: stamp(run), made: stamp(now), folder, hours: hours.map(stamp), bounds: [WEST, SOUTH, EAST, NORTH], size: [W, H], sun_below: DARK }
}
