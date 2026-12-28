// Tells the page when the sky over one spot is expected to be clear tonight: /weather/spot.json?lat=40&lng=-80
import { getStore } from '@netlify/blobs'
import { spotForecast } from '../../lib/spot.js'

export default async request => {
  const q = new URL(request.url).searchParams, lat = q.get('lat') ? +q.get('lat') : NaN, lng = q.get('lng') ? +q.get('lng') : NaN
  const headers = { 'Access-Control-Allow-Origin': '*' }
  if (!(Math.abs(lat) <= 85 && Math.abs(lng) <= 180)) return Response.json({ error: 'lat and lng are needed' }, { status: 400, headers })
  const spot = await spotForecast(getStore('weather'), lng, lat)
  if (!spot) return Response.json({ error: 'no forecast' }, { status: 503, headers: { ...headers, 'Cache-Control': 'no-store' } })
  return Response.json(spot, { headers: { ...headers, 'Cache-Control': 'public, max-age=300', 'Netlify-CDN-Cache-Control': 'public, durable, max-age=300', 'Netlify-Vary': 'query=lat|lng' } })
}

export const config = { path: '/weather/spot.json', method: 'GET' }
