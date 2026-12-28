// Looks for new forecasts every ten minutes, and starts make-forecast (US) or make-world when there is one.
import { getStore } from '@netlify/blobs'
import { newestRun } from '../../lib/forecast.js'
import { current, currentWorld, upToDate, worldUpToDate } from '../../lib/refresh.js'
import { newestWorld } from '../../lib/world.js'

export default async (_, context) => {
  const store = getStore('weather'), now = Date.now()
  const check = async (newest, shown, same, job) => {
    if (same(await shown, await newest)) return
    const r = await fetch(new URL('/.netlify/functions/' + job, context.site.url), { method: 'POST' })
    if (r.status !== 202) throw Error(`${job} did not start: ${r.status}`)
    console.log('started', job)
  }
  const done = await Promise.allSettled([            // trouble with one forecast does not hold up the other
    check(newestRun(now), current(store), upToDate, 'make-forecast'), check(newestWorld(now), currentWorld(store), worldUpToDate, 'make-world')])
  for (const { reason } of done) if (reason) throw reason
}

export const config = { schedule: '*/10 * * * *' }
