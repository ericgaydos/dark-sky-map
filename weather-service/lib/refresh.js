import { VERSION, makePictures, newestRun } from './forecast.js'

/** The run now being served, or null. */
export const current = store => store.get('latest.json', { type: 'json', consistency: 'strong' })

/** Whether these files are the ones for a run. */
export const upToDate = (shown, run) => shown?.folder === run.name && shown.version === VERSION

/** Brings the store up to the newest forecast. Does nothing when it already is, so calling it too often is harmless. */
export async function refresh(store, now = Date.now()) {
  const plan = await newestRun(now)
  if (upToDate(await current(store), plan)) return null
  const latest = await makePictures(plan, (file, bytes) => store.set(file, new Blob([bytes])), now)
  await store.setJSON('latest.json', latest)     // last, so a page never sees half a run
  const { directories } = await store.list({ directories: true })
  for (const old of directories.map(d => d.replace('/', ''))) {
    const made = Date.parse(old.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:00Z'))
    if (!(Date.parse(latest.run) - made > 6 * 3600e3)) continue      // keep the previous runs for pages that are still open
    for (const { key } of (await store.list({ prefix: old + '/' })).blobs) await store.delete(key)
  }
  return latest
}
