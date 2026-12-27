// Makes the cloud picture for the newest satellite scan. Started by satellite.mjs.
import { getStore } from '@netlify/blobs'
import { refreshSatellite } from '../../lib/satellite.js'

export default async () => {
  const scan = await refreshSatellite(getStore('weather'))
  console.log(scan ? `made ${new Date(scan.time).toISOString()}` : 'already up to date')
}

export const config = { background: true }
