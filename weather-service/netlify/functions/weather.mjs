// Serves the forecast files. The map page is on another address, so other sites are allowed to read them.
import { getStore } from '@netlify/blobs'

const TYPES = { json: 'application/json', webp: 'image/webp', avif: 'image/avif', png: 'image/png' }

export default async (_, context) => {
  const file = context.params[0], type = TYPES[file.split('.').pop()]
  const headers = { 'Access-Control-Allow-Origin': '*' }
  const missing = () => new Response('Not found', { status: 404, headers: { ...headers, 'Cache-Control': 'no-store' } })
  if (!type || !/^((latest|world)\.json|(\d{10}|world\d{14}|world\d{10})\/[a-z]+(-\d{10})?\.(webp|png|avif)|satellite\/(world)?\d{12}\.webp)$/.test(file)) return missing()
  const latest = type === TYPES.json
  const data = await getStore('weather').get(file, { type: 'stream', consistency: latest ? 'strong' : 'eventual' })
  if (!data) return missing()
  const keep = latest ? 'public, max-age=60' : 'public, max-age=86400, immutable'      // a run's pictures never change
  return new Response(data, { headers: { ...headers, 'Content-Type': type, 'Cache-Control': keep, 'Netlify-CDN-Cache-Control': latest ? keep : keep + ', durable' } })
}

export const config = { path: '/weather/*', excludedPath: ['/weather/satellite.json', '/weather/spot.json'], method: 'GET' }
