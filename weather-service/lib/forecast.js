// Turns the newest US cloud forecast into the pictures weather.js draws.
import sharp from 'sharp'
import { readField } from './grib.js'
import { blur, flow, sample, shrink } from './image.js'

export const HOUR = 3600e3
const BUCKET = 'https://noaa-nbm-grib2-pds.s3.amazonaws.com'
export const WEST = -125.5, EAST = -66, SOUTH = 24, NORTH = 50, STEP = .03           // the picture: degrees, and degrees of longitude per point
export const DARK = -18                                                             // it is night with the sun at or below this height
// Chance that at least 90% of the dark hours stay clear, from the average and the highest cloud forecast within about 40 km.
// Fitted to 28 nights through 2026 against the satellite's cloud mask. See "Cloudy tonight" in the README.
export const chance = (mean, most) => 1 / (1 + Math.exp(1.674 * Math.log1p(mean) + 1.094 * Math.log1p(most) - 8.061))
export const AHEAD = 24                                                      // hours to show
// Places likely to stay clear are left unmarked. The edge lies at a 30% risk of cloud and fades over this range, because a forecast
// cannot say exactly where the clear sky ends.
const RISK_FROM = .2, RISK_TO = .4
export const VERSION = 5                                                     // of the files; a new one makes the service remake them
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

async function exists(url) {
  const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(8e3) })
  if (!r.ok && r.status !== 404) throw Error(`${url} ${r.status}`)
  return r.ok
}
/** Whether a run is out for all of its hours. The files do not come out in order. */
export async function allThere(hours, address) {
  return await exists(address(hours.at(-1))) && (await Promise.all(hours.map(t => exists(address(t))))).every(Boolean)
}

/** The hours to show, and the newest run that already covers them. */
export async function newestRun(now) {
  const first = Math.floor(now / HOUR) * HOUR, last = first + AHEAD * HOUR
  for (let run = first; last - run <= 36 * HOUR; run -= HOUR) {              // past 36 hours the forecast is not hourly in every run
    const hours = []
    for (let t = Math.max(first, run + HOUR); t <= last; t += HOUR) hours.push(t)
    if (await allThere(hours, t => fileUrl(run, (t - run) / HOUR) + '.idx')) return { run, name: name(run), hours }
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

/** Where each picture point falls on the forecast grid. Outside the grid the nearest value is held; the page fades to the world there. */
function layout() {
  const col = new Float32Array(W * H), row = new Float32Array(W * H), lats = []
  const n = Math.sin(25 * R), polar = lat => Math.tan(Math.PI / 4 + lat * R / 2) ** -n
  const f = RADIUS * Math.cos(25 * R) / n / polar(25), r0 = f * polar(25)
  for (let y = 0, i = 0; y < H; y++) {
    const lat = Math.atan(Math.sinh(merc(NORTH) - (y + .5) / H * (merc(NORTH) - merc(SOUTH)))) / R, r = f * polar(lat)
    lats.push(lat)
    for (let x = 0; x < W; x++, i++) {
      const a = n * (WEST + (x + .5) * STEP + 95) * R
      col[i] = (r * Math.sin(a) - LEFT) / CELL - .5
      row[i] = (TOP - (r0 - r * Math.cos(a))) / CELL - .5
    }
  }
  return { col, row, lats }
}

/** Movement of the cloud pattern between two pictures (0 to 255), smoothed to the scale of weather systems, one point per 16 by 16. */
export function drift(a, b, W, H) {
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

export const webp = (grey, quality, width = W, height = H) => sharp(grey, { raw: { width, height, channels: 1 } }).toColourspace('srgb').webp({ quality, effort: 4 }).toBuffer()

/** The movement as a picture: red is to the right and green is down, in quarters of a point around 128. */
export const driftPicture = ({ width, height, u, v }) => sharp(driftPoints({ u, v }), { raw: { width, height, channels: 3 } }).png().toBuffer()
function driftPoints({ u, v }, blue = 0) {
  const rgb = new Uint8Array(u.length * 3).fill(blue), step = m => Math.min(255, Math.max(0, Math.round(m * 4 + 128)))
  for (let i = 0; i < u.length; i++) { rgb[3 * i] = step(u[i]); rgb[3 * i + 1] = step(v[i]) }
  return rgb
}

/** The same picture in about half the bytes, for browsers that know AVIF. */
export const avif = (grey, quality, width = W, height = H) => sharp(grey, { raw: { width, height, channels: 1 } }).toColourspace('srgb').avif({ quality, effort: 0, chromaSubsampling: '4:2:0' }).toBuffer()

/** Two pictures that let a page show every hour at once while the sharp ones are on their way: `day` holds all hours at a sixth of the
 *  size, one below the other, and `drift` all movements. Pictures are added in order of time. */
export class Quick {
  constructor(first, width, height) { this.first = first; this.from = [width, height]; this.size = [width, height].map(n => Math.floor(n / 6)); this.hours = []; this.moves = [] }
  add(grey) { this.hours.push(Uint8Array.from(shrink(grey, ...this.from, 6), Math.round)) }
  addDrift({ width, height, u, v }) { this.grid = [width, height]; this.moves.push(driftPoints({ u, v }, 128)) }
  async save(folder, save) {
    const strip = (parts, [width, height], channels) => sharp(Buffer.concat(parts), { raw: { width, height: height * parts.length, channels } })
    await save(`${folder}/day.avif`, await strip(this.hours, this.size, 1).toColourspace('srgb').avif({ quality: 28, effort: 1, chromaSubsampling: '4:2:0' }).toBuffer())
    await save(`${folder}/drift.avif`, await strip(this.moves, this.grid, 3).avif({ quality: 60, effort: 1, chromaSubsampling: '4:4:4' }).toBuffer())
    return { first: stamp(this.first), hours: this.hours.length, size: this.size, drift: this.grid }
  }
}

/** How strongly to shade each point for tonight, 0 to 255 and 0 where the night is likely to stay clear.
 *  `near` holds the cloud within about 40 km at every hour on a grid of w by h, `cover` the full pictures (0 to 255), `size` times finer. */
export function shadeTonight({ hours, near, cover, w, h, size, W, H, place, chance }) {
  const night = nights(hours, w, h, place), count = hours.length, out = new Uint8Array(W * H)
  const edge = r => { const s = Math.min(1, Math.max(0, (r - RISK_FROM) / (RISK_TO - RISK_FROM))); return s * s * (3 - 2 * s) }
  const risk = [0, 1].map(n => {
    const r = new Float32Array(w * h)
    for (let i = 0; i < r.length; i++) {
      let sum = 0, most = 0, dark = 0
      for (let k = 0; k < count; k++) if (night.of[k * w * h + i] === n + 1) { const c = near[k][i]; dark++; sum += c; if (c > most) most = c }
      r[i] = dark ? 1 - chance(sum / dark, most) : NaN
    }
    return r
  })
  // A place that has only one of the two nights in these hours uses it for both, so that no line shows where that changes.
  for (let i = 0; i < w * h; i++) for (const n of [0, 1]) if (Number.isNaN(risk[n][i])) risk[n][i] = risk[1 - n][i]
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
    const X = (x + .5) / size - .5, Y = (y + .5) / size - .5, at = Math.min(h - 1, Math.floor(y / size)) * w + Math.min(w - 1, Math.floor(x / size))
    const mix = sample(night.now, w, h, X, Y), sum = [0, 0], dark = [0, 0]
    for (let k = 0; k < count; k++) { const n = night.of[k * w * h + at]; if (n) { dark[n - 1]++; sum[n - 1] += cover[k][i] } }
    for (const n of [0, 1]) {
      const part = n ? 1 - mix : mix, m = dark[n] ? n : 1 - n
      // The average cloud of the night gives the shading its shape.
      if (part > 0) out[i] += Math.round(255 * part * edge(sample(risk[n], w, h, X, Y)) * (.4 + .6 * sum[m] / dark[m] / 255))
    }
  }
  return out
}

/** Sorts the hours at each place into the night going on now (1) and the one after it (2). `now` is how much the first counts: a night
 *  with under an hour left gives way to the next. Where it never gets fully dark, the darkest hours stand in for the night. */
function nights(hours, w, h, place) {
  const of = new Uint8Array(hours.length * w * h), now = new Float32Array(w * h), sun = new Float64Array(hours.length)
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const [lng, lat] = place(x, y)
    let least = 90
    for (let k = 0; k < hours.length; k++) { sun[k] = sunHeight(hours[k], lng, lat); if (sun[k] < least) least = sun[k] }
    const dark = Math.max(DARK, least + 1.5)
    let k = 0, left = 0, next = false
    for (; k < hours.length && sun[k] <= dark; k++) of[k * w * h + i] = 1
    if (k) left = k < hours.length ? k - 1 + (dark - sun[k - 1]) / (sun[k] - sun[k - 1]) : 99
    while (k < hours.length && sun[k] > dark) k++
    for (; k < hours.length && sun[k] <= dark; k++) { of[k * w * h + i] = 2; next = true }
    now[i] = next ? Math.min(1, Math.max(0, (left - 1) / 2)) : left ? 1 : 0
  }
  return { of, now }
}

/** Makes the pictures for a run, hands each to save(file, bytes), and returns what latest.json should say. */
export async function makePictures({ run, name: folder, hours }, save, now = Date.now()) {
  const { col, row, lats } = layout()
  const greys = [], near = [], w = W >> 2, h = H >> 2
  for (let k = 0; k < hours.length; k += 4) {    // four at a time keeps the memory use low
    const part = hours.slice(k, k + 4)
    const fields = await Promise.all(part.map(t => skyCover(run, (t - run) / HOUR)))
    part.forEach((t, j) => {
      const grey = new Uint8Array(W * H), cover = new Float32Array(W * H)
      for (let i = 0; i < cover.length; i++) {
        cover[i] = Math.min(100, Math.max(0, sample(fields[j], 2345, 1597, col[i], row[i])))
        grey[i] = Math.round(cover[i] * 2.55)
      }
      near.push(blur(shrink(cover, W, H, 4), w, h, 2.2))
      greys.push(grey)
      fields[j] = null
    })
  }
  for (const [k, g] of greys.entries()) {         // one at a time, because AVIF takes much memory
    const file = `${folder}/cloud-${name(hours[k])}`
    await save(file + '.webp', await webp(g, 72))
    await save(file + '.avif', await avif(g, 36))
  }
  const quick = new Quick(hours[0], W, H)
  for (const g of greys) quick.add(g)
  for (let k = 0; k + 1 < greys.length; k++) {
    const moved = drift(greys[k], greys[k + 1], W, H)
    await save(`${folder}/drift-${name(hours[k])}.png`, await driftPicture(moved))
    quick.addDrift(moved)
  }
  const place = (x, y) => [WEST + (x * 4 + 2) * STEP, lats[Math.min(H - 1, y * 4 + 2)]]
  await save(`${folder}/tonight.webp`, await webp(shadeTonight({ hours, near, cover: greys, w, h, size: 4, W, H, place, chance }), 80))
  return { quick: await quick.save(folder, save), version: VERSION, run: stamp(run), made: stamp(now), folder, hours: hours.map(stamp), bounds: [WEST, SOUTH, EAST, NORTH], size: [W, H] }
}
