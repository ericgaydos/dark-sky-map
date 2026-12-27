// Serves the forecast files. The map page is on another address, so other sites are allowed to read them.
import { getStore } from '@netlify/blobs'

const TYPES = { json: 'application/json', webp: 'image/webp', png: 'image/png' }

export default async (_, context) => {
  const file = context.params[0], type = TYPES[file.split('.').pop()]
  const headers = { 'Access-Control-Allow-Origin': '*' }
  const missing = () => new Response('Not found', { status: 404, headers: { ...headers, 'Cache-Control': 'no-store' } })
  if (!type || !/^(latest\.json|\d{10}\/[a-z]+(-\d{10})?\.(webp|png)|satellite\/\d{12}\.webp)$/.test(file)) return missing()
  const latest = file === 'latest.json'
  const data = await getStore('weather').get(file, { type: 'stream', consistency: latest ? 'strong' : 'eventual' })
  if (!data) return missing()
  const keep = latest ? 'public, max-age=60' : 'public, max-age=86400, immutable'      // a run's pictures never change
  return new Response(data, { headers: { ...headers, 'Content-Type': type, 'Cache-Control': keep, 'Netlify-CDN-Cache-Control': latest ? keep : keep + ', durable' } })
}

export const config = { path: '/weather/*', excludedPath: '/weather/satellite.json', method: 'GET' }
