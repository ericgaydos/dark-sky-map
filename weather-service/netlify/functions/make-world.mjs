// Makes the pictures for the newest world forecast. Runs in the background, like make-forecast.
import { getStore } from '@netlify/blobs'
import { refreshWorld } from '../../lib/refresh.js'

export default async () => {
  const made = await refreshWorld(getStore('weather'))
  console.log(made ? `made ${made.fresh ? made.folder : 'tonight in ' + made.folder}` : 'already up to date')
}

export const config = { background: true }
