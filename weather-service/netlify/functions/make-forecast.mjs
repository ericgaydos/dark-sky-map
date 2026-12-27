// Makes the pictures for the newest forecast. Runs in the background because it can take longer than a scheduled function may.
import { getStore } from '@netlify/blobs'
import { refresh } from '../../lib/refresh.js'

export default async () => {
  const made = await refresh(getStore('weather'))
  console.log(made ? `made ${made.folder}, ${made.hours.length} hours` : 'already up to date')
}

export const config = { background: true }
