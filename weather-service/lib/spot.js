// When the sky over one spot is expected to be clear in its current or next night.
import sharp from 'sharp'
import findZone from '@photostructure/tz-lookup'
import * as us from './forecast.js'
import * as world from './world.js'

const { DARK, HOUR, merc, stamp, sunHeight } = us
// An hour counts as clear with at most this much cloud forecast. On 12 nights through 2026 the satellites found such hours clear
// 86% of the time with the US forecast and 81% with the world forecast.
const CLEAR = 25
const SHORT = HOUR                               // clear spells shorter than this are left out

/** The night going on at a place, or the next one: { from, to, begun, full }. `full` tells whether it gets fully dark. */
export function nightAt(lng, lat, now) {
  const step = HOUR / 12, height = t => sunHeight(t, lng, lat)
  let least = 90
  for (let t = now; t <= now + 24 * HOUR; t += step) least = Math.min(least, height(t))
  const limit = Math.max(DARK, least + 1.5), dark = t => height(t) <= limit, end = now + 24 * HOUR
  const next = (t, on) => { while (t < end && dark(t) !== on) t += step; return Math.min(t, end) }
  let from = now, to = dark(now) ? next(now, false) : now
  if (to - now < HOUR) { from = next(to, true); to = next(from, false) }      // the last hour of a night gives way to the next one
  return { from, to, begun: from === now, full: limit === DARK }
}

/** Clear spells within a night, from the cloud (0 to 100) at given times: straight lines are drawn between the hours. */
export function clearSpells(times, cloud, { from, to }) {
  const spells = [], at = t => {
    if (t <= times[0]) return cloud[0]
    const k = times.findIndex(h => h > t)
    if (k < 0) return cloud.at(-1)
    return cloud[k - 1] + (cloud[k] - cloud[k - 1]) * (t - times[k - 1]) / (times[k] - times[k - 1])
  }
  const step = HOUR / 12
  let start = null
  for (let t = from; ; t = Math.min(to, t + step)) {
    const clear = at(t) <= CLEAR
    if (clear && start === null) start = t
    if (start !== null && (!clear || t === to)) { if (t - start >= Math.min(SHORT, to - from)) spells.push([start, t]); start = null }
    if (t === to) return spells
  }
}

/** The forecast for a spot, as spot.json gives it. Null when there is no forecast. */
export async function spotForecast(store, lng, lat, now = Date.now()) {
  const json = file => store.get(file, { type: 'json', consistency: 'strong' })
  const [fine, coarse] = await Promise.all([json('latest.json'), json('world.json')])
  const u = (lng - us.WEST) / (us.EAST - us.WEST), v = (merc(us.NORTH) - merc(lat)) / (merc(us.NORTH) - merc(us.SOUTH))
  // Where the page draws mostly the US forecast; see `rim` in weather.js.
  const inUs = fine && u > .035 && 1 - .115 * Math.max(0, v - .6) - u > .035 && v > .05 && v < .95
  const source = inUs ? fine : coarse
  if (!source) return null
  const night = nightAt(lng, lat, now), first = inUs ? Date.parse(fine.hours[0]) : Date.parse(coarse.first), last = Date.parse(inUs ? fine.hours.at(-1) : coarse.until)
  const times = []
  for (let t = Math.floor(night.from / HOUR) * HOUR; t < night.to + HOUR; t += HOUR) if (t >= first && t <= last) times.push(t)
  if (!times.length) return null
  // The cloud within about 40 km, as for "Cloudy tonight".
  const [W, H] = source.size, x = inUs ? u * W : (lng + 180) / 360 * W, y = inUs ? v * H : (1 - merc(lat) / Math.PI) / 2 * H, half = inUs ? 12 : 1
  const left = Math.round(Math.min(W - 2 * half - 1, Math.max(0, x - half - .5))), top = Math.round(Math.min(H - 2 * half - 1, Math.max(0, y - half - .5)))
  const cloud = await Promise.all(times.map(async t => {
    const file = await store.get(`${source.folder}/cloud-${us.name(t)}.webp`, { type: 'arrayBuffer' })
    if (!file) throw Error('missing cloud picture ' + us.name(t))
    const box = await sharp(Buffer.from(file)).extract({ left, top, width: 2 * half + 1, height: 2 * half + 1 }).extractChannel(0).raw().toBuffer()
    return box.reduce((s, c) => s + c, 0) / box.length / 2.55
  }))
  const inside = cloud.filter((_, k) => times[k] >= night.from && times[k] <= night.to), some = inside.length ? inside : cloud
  const chance = (inUs ? us.chance : world.chance)(some.reduce((s, c) => s + c, 0) / some.length, Math.max(...some))
  return {
    zone: findZone(lat, lng), from: stamp(night.from), to: stamp(night.to), begun: night.begun, full: night.full,
    all: chance >= .7,                           // the same rule as the unmarked places of "Cloudy tonight"
    clear: clearSpells(times, cloud, night).map(s => s.map(stamp)), cloud: cloud.map(Math.round), run: source.run
  }
}
