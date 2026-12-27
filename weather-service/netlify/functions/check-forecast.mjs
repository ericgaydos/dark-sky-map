// Looks for a new forecast every ten minutes, and starts make-forecast when there is one.
import { getStore } from '@netlify/blobs'
import { newestRun } from '../../lib/forecast.js'
import { current } from '../../lib/refresh.js'

export default async (_, context) => {
  const [newest, shown] = await Promise.all([newestRun(Date.now()), current(getStore('weather'))])
  if (newest.name === shown?.folder) return
  const r = await fetch(new URL('/.netlify/functions/make-forecast', context.site.url), { method: 'POST' })
  if (r.status !== 202) throw Error(`make-forecast did not start: ${r.status}`)
  console.log('making', newest.name)
}

export const config = { schedule: '*/10 * * * *' }
