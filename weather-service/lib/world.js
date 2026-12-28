// The cloud forecast for the whole world: the average of the American (GFS) and the European (ECMWF) global models, which was closer
// to the satellites than either alone. Much coarser than the US forecast, which the page draws on top of it.
import { AHEAD, HOUR, Quick, R, allThere, avif, drift, driftPicture, get, name, shadeTonight, stamp, webp } from './forecast.js'
import { readField } from './grib.js'
import { blur, sample } from './image.js'

const GFS = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com', ECMWF = 'https://storage.googleapis.com/ecmwf-open-data'
export const SIDE = 1440                                                     // the picture: the square web map of the world, a quarter degree per point
const COLS = 1440, ROWS = 721                                                // both models' grids, a quarter degree
const SPARE = 8                                                              // extra hours, so that the pictures last until the next run
const WRAP = 64                                                              // points repeated past the date line while following the clouds
export const VERSION = 2                                                     // of the files; a new one makes the service remake them
export const latitude = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + .5) / SIDE))) / R
// Chance that at least 90% of the night stays clear, from the average and the highest cloud forecast. Fitted on land against weather
// satellites over the Americas, eastern Asia and Australia. See "Cloudy tonight" in the README.
export const chance = (mean, most) => 1 / (1 + Math.exp(1.833 * Math.log1p(mean) - .534 * Math.log1p(most) - 2.551))

const day = run => name(run).slice(0, 8), clock = run => name(run).slice(8)
const gfsUrl = (run, hour) => `${GFS}/gfs.${day(run)}/${clock(run)}/atmos/gfs.t${clock(run)}z.pgrb2.0p25.f${String(hour).padStart(3, '0')}`
const ecmwfUrl = (run, hour) => {
  const kind = new Date(run).getUTCHours() % 12 ? 'scda' : 'oper'
  return `${ECMWF}/${day(run)}/${clock(run)}z/ifs/0p25/${kind}/${name(run)}0000-${hour}h-${kind}-fc`
}
const text = bytes => new TextDecoder().decode(bytes).trim().split('\n')

/** The newest run of each model that reaches `last`. */
async function newestRuns(first, last) {
  const steps = every => Array.from({ length: (last - first) / HOUR / every + 1 }, (_, k) => first + k * every * HOUR), after = (t, run) => (t - run) / HOUR
  const newest = async there => {
    for (let run = Math.floor(first / (6 * HOUR)) * 6 * HOUR, n = 0; n < 5; n++, run -= 6 * HOUR) if (await there(run)) return run
    return null
  }
  const [gfs, ecmwf] = await Promise.all([
    newest(run => allThere(steps(1), t => gfsUrl(run, after(t, run)) + '.idx')),
    newest(run => allThere(steps(3), t => ecmwfUrl(run, Math.ceil(after(t, run) / 3) * 3) + '.index')).catch(() => null)
  ])
  if (gfs === null) throw Error('no complete world forecast run found')
  return { gfs, ecmwf }
}

/** What should be on show: the runs, their folder, and the hours the page needs. */
export async function newestWorld(now) {
  const first = Math.floor(now / HOUR) * HOUR, runs = await newestRuns(first, first + (AHEAD + SPARE) * HOUR)
  return { ...runs, folder: `world${name(runs.gfs)}${runs.ecmwf ? name(runs.ecmwf).slice(6) : ''}`, first, last: first + AHEAD * HOUR }
}

/** Puts a model's grid into rows from -180 to 180 degrees, 0 to 100. */
function turn({ width, height, values }, west, scale) {
  if (width !== COLS || height !== ROWS) throw Error('the world forecast grid has changed')
  const out = new Float32Array(COLS * ROWS), shift = ((west + 180) * 4 + 2 * COLS) % COLS
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) out[y * COLS + (x + shift) % COLS] = values[y * COLS + x] * scale
  return out
}

/** One GFS field, such as 'TCDC:entire atmosphere'. */
export async function gfsField(run, hour, what) {
  const url = gfsUrl(run, hour), index = await get(url + '.idx')
  if (!index) throw Error('missing ' + url)
  const lines = text(index), i = lines.findIndex(l => l.includes(`:${what}:${hour ? hour + ' hour fcst' : 'anl'}`))
  if (i < 0) throw Error(`no ${what} in ${url}`)
  return turn(readField(await get(url, `${lines[i].split(':')[1]}-${lines[i + 1] ? lines[i + 1].split(':')[1] - 1 : ''}`)), 0, 1)
}

async function ecmwfCover(run, hour) {
  const url = ecmwfUrl(run, hour), index = await get(url + '.index')
  if (!index) throw Error('missing ' + url)
  const field = text(index).map(l => JSON.parse(l)).find(l => l.param === 'tcc')
  if (!field) throw Error('no cloud cover in ' + url)
  return turn(readField(await get(url + '.grib2', `${field._offset}-${field._offset + field._length - 1}`)), 180, 100)
}

const column = Float32Array.from({ length: SIDE }, (_, x) => (x + .5) / SIDE * COLS)
const line = Float32Array.from({ length: SIDE }, (_, y) => (90 - latitude(y)) * 4)
/** Draws a model's grid as the square map, joined across the date line. */
export function toMap(field) {
  const wide = new Float32Array((COLS + 1) * ROWS), out = new Float32Array(SIDE * SIDE)
  for (let y = 0; y < ROWS; y++) { wide.set(field.subarray(y * COLS, (y + 1) * COLS), y * (COLS + 1)); wide[y * (COLS + 1) + COLS] = field[y * COLS] }
  for (let y = 0, i = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++, i++) out[i] = sample(wide, COLS + 1, ROWS, column[x], line[y])
  return out
}

/** The movement between two maps of the world, followed across the date line. */
function worldDrift(a, b) {
  const W = SIDE + 2 * WRAP, wide = g => {
    const out = new Uint8Array(W * SIDE)
    for (let y = 0; y < SIDE; y++) for (let x = 0; x < W; x++) out[y * W + x] = g[y * SIDE + (x - WRAP + SIDE) % SIDE]
    return out
  }
  const d = drift(wide(a), wide(b), W, SIDE), width = SIDE / 16, cut = f => {
    const out = new Float32Array(width * d.height)
    for (let y = 0; y < d.height; y++) out.set(f.subarray(y * d.width + WRAP / 16, y * d.width + WRAP / 16 + width), y * width)
    return out
  }
  return { width, height: d.height, u: cut(d.u), v: cut(d.v) }
}

const grey = map => Uint8Array.from(map, v => Math.round(Math.min(100, Math.max(0, v)) * 2.55))

/** Makes the cloud pictures of a plan from newestWorld, and hands each to save(file, bytes). Returns the last hour and what world.json should
 *  say about the quick pictures. */
export async function makeWorld({ gfs, ecmwf, folder, first }, save) {
  const hours = Array.from({ length: AHEAD + SPARE + 1 }, (_, k) => first + k * HOUR), european = new Map()
  // The European forecast has a step of three hours. In between, its clouds are moved along from one step to the next.
  async function between(t) {
    const step = 3 * HOUR, a = Math.floor(t / step) * step, f = (t - a) / step
    const at = async t => { if (!european.has(t)) european.set(t, toMap(await ecmwfCover(ecmwf, (t - ecmwf) / HOUR))); return european.get(t) }
    const before = await at(a)
    for (const old of european.keys()) if (old < a) european.delete(old)
    if (!f) return before
    const after = await at(a + step), key = 'move' + a
    if (between.key !== key) { between.key = key; between.move = worldDrift(grey(before), grey(after)) }
    const { width, height, u, v } = between.move, out = new Float32Array(SIDE * SIDE)
    for (let y = 0, i = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++, i++) {
      const X = (x + .5) / 16 - .5, Y = (y + .5) / 16 - .5, U = sample(u, width, height, X, Y), V = sample(v, width, height, X, Y)
      out[i] = sample(before, SIDE, SIDE, x - f * U, y - f * V) * (1 - f) + sample(after, SIDE, SIDE, x + (1 - f) * U, y + (1 - f) * V) * f
    }
    return out
  }
  const quick = new Quick(first, SIDE, SIDE)
  let previous = null
  for (const t of hours) {
    const map = toMap(await gfsField(gfs, (t - gfs) / HOUR, 'TCDC:entire atmosphere'))
    if (ecmwf !== null) { const other = await between(t); for (let i = 0; i < map.length; i++) map[i] = (map[i] + other[i]) / 2 }
    const picture = grey(map)
    const soft = grey(blur(map, SIDE, SIDE, .8)), file = `${folder}/cloud-${name(t)}`
    await save(file + '.webp', await webp(soft, 50, SIDE, SIDE))
    await save(file + '.avif', await avif(soft, 38, SIDE, SIDE))
    quick.add(soft)
    if (previous) {
      const moved = worldDrift(previous, picture)
      await save(`${folder}/drift-${name(t - HOUR)}.png`, await driftPicture(moved))
      quick.addDrift(moved)
    }
    previous = picture
  }
  return { until: hours.at(-1), quick: await quick.save(folder, save) }
}

/** Makes the picture of tonight from the cloud pictures, which read(file) gives as arrays of grey. */
export async function worldTonight({ first, last, folder }, read) {
  const hours = [], cover = [], near = []
  for (let t = first; t <= last; t += HOUR) {
    const map = await read(`${folder}/cloud-${name(t)}.webp`), small = new Float32Array(SIDE * SIDE / 4)
    for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) small[(y >> 1) * (SIDE >> 1) + (x >> 1)] += map[y * SIDE + x] / 4 / 2.55
    hours.push(t); cover.push(map); near.push(small)
  }
  const half = SIDE / 2, place = (x, y) => [(x + .5) / half * 360 - 180, latitude(2 * y + .5)]
  return webp(shadeTonight({ hours, near, cover, w: half, h: half, size: 2, W: SIDE, H: SIDE, place, chance }), 80, SIDE, SIDE)
}

/** What world.json should say. The pictures reach to `until`. */
export const describe = (plan, until, tonight, quick, now) => ({ quick, version: VERSION, run: stamp(plan.gfs), made: stamp(now), folder: plan.folder, first: stamp(plan.first), until: stamp(until), size: [SIDE, SIDE], tonight })
