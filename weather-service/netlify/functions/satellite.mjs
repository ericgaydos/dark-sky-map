// Tells the page which satellite pictures to show, and starts new ones when they are due. The American satellite scans every
// five minutes and the world picture comes out hourly, but pictures are made only while somebody has the clouds open, so a quiet site uses next to nothing.
import { getStore } from '@netlify/blobs'
import { latestScan, latestWorldScan } from '../../lib/satellite.js'

const DUE = 8 * 60e3                             // a scan is about this old when the next one is out

export default async (_, context) => {
  const store = getStore('weather'), [shown, world] = await Promise.all([latestScan(store), latestWorldScan(store)])
  const due = !shown || !world || Date.now() - Date.parse(shown.time) > DUE
  if (due) await fetch(new URL('/.netlify/functions/make-satellite', context.site.url), { method: 'POST' })
  return Response.json({ ...shown, world, due }, { headers: {
    'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store',
    'Netlify-CDN-Cache-Control': 'public, durable, max-age=10'               // many visitors at once start one job, not many
  } })
}

export const config = { path: '/weather/satellite.json', method: 'GET' }
