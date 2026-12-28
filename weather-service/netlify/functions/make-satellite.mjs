// Makes the cloud pictures for the newest satellite scans. Started by satellite.mjs.
import { getStore } from '@netlify/blobs'
import { refreshSatellite, refreshWorldSatellite } from '../../lib/satellite.js'

export default async () => {
  const store = getStore('weather')
  for (const [name, job] of [['US', refreshSatellite], ['world', refreshWorldSatellite]]) try {
    const scan = await job(store)
    console.log(name, scan ? `made ${new Date(scan.time).toISOString()}` : 'already up to date')
  } catch (e) { console.error(name, e) }         // trouble with one does not hold up the other
}

export const config = { background: true }
