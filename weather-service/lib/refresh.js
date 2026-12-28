import sharp from 'sharp'
import * as us from './forecast.js'
import * as world from './world.js'

const shown = (store, file) => store.get(file, { type: 'json', consistency: 'strong' })
/** The run now being served, or null. */
export const current = store => shown(store, 'latest.json')
export const currentWorld = store => shown(store, 'world.json')

/** Whether these files are the ones for a run. */
export const upToDate = (shown, run) => shown?.folder === run.name && shown.version === us.VERSION
export const worldUpToDate = (shown, plan) => shown?.folder === plan.folder && shown.version === world.VERSION && shown.first === us.stamp(plan.first)

/** Deletes the runs that `isOld(folder name)` picks out. */
async function tidy(store, isOld) {
  const { directories } = await store.list({ directories: true })
  for (const old of directories.map(d => d.replace('/', '')).filter(isOld))
    for (const { key } of (await store.list({ prefix: old + '/' })).blobs) await store.delete(key)
}
const runOf = digits => Date.parse(digits.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:00Z'))
const HOUR = us.HOUR

/** Brings the store up to the newest US forecast. Does nothing when it already is, so calling it too often is harmless. */
export async function refresh(store, now = Date.now()) {
  const plan = await us.newestRun(now)
  if (upToDate(await current(store), plan)) return null
  const latest = await us.makePictures(plan, (file, bytes) => store.set(file, new Blob([bytes])), now)
  await store.setJSON('latest.json', latest)     // last, so a page never sees half a run
  // The previous runs are kept for pages that are still open.
  await tidy(store, name => /^\d{10}$/.test(name) && Date.parse(latest.run) - runOf(name) > 6 * HOUR)
  return latest
}

/** The same for the world. The cloud pictures are made once for each run, and the picture of tonight every hour. */
export async function refreshWorld(store, now = Date.now()) {
  const [plan, before] = await Promise.all([world.newestWorld(now), currentWorld(store)])
  if (worldUpToDate(before, plan)) return null
  const save = (file, bytes) => store.set(file, new Blob([bytes]))
  let quick = before?.quick, until = before?.folder === plan.folder && before.version === world.VERSION ? Date.parse(before.until) : 0
  const fresh = until < plan.last
  if (fresh) ({ until, quick } = await world.makeWorld(plan, save))
  const read = async file => sharp(Buffer.from(await store.get(file, { type: 'arrayBuffer', consistency: 'strong' }))).extractChannel(0).raw().toBuffer()
  const tonight = `${plan.folder}/tonight-${us.name(plan.first)}.webp`
  await save(tonight, await world.worldTonight(plan, read))
  const latest = world.describe(plan, until, tonight, quick, now)
  await store.setJSON('world.json', latest)
  if (fresh) await tidy(store, name => /^world\d+$/.test(name) && plan.gfs - runOf(name.slice(5, 15)) > 6 * HOUR)
  return { ...latest, fresh }
}
