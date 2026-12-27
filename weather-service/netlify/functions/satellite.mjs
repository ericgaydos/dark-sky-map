// Tells the page which satellite picture to show, and starts a new one when that is due. The satellite scans every five minutes,
// but pictures are made only while somebody has the clouds open, so a quiet site uses next to nothing.
import { getStore } from '@netlify/blobs'
import { latestScan } from '../../lib/satellite.js'

const DUE = 8 * 60e3                             // a scan is about this old when the next one is out

export default async (_, context) => {
  const shown = await latestScan(getStore('weather'))
  const due = !shown || Date.now() - Date.parse(shown.time) > DUE
  if (due) await fetch(new URL('/.netlify/functions/make-satellite', context.site.url), { method: 'POST' })
  return Response.json({ ...shown, due }, { headers: {
    'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store',
    'Netlify-CDN-Cache-Control': 'public, durable, max-age=10'               // many visitors at once start one job, not many
  } })
}

export const config = { path: '/weather/satellite.json', method: 'GET' }
