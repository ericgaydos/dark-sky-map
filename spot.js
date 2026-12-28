// The line in the panel that tells when the sky over a picked spot is expected to be clear tonight.
const HALF = 30 * 60e3
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e }

const list = parts => parts.length < 3 ? parts.join(' and ') : parts.slice(0, -1).join(', ') + ' and ' + parts.at(-1)

/** The forecast of spot.json in words: { sky, night }. Times are the spot's own, to the nearest half hour. */
export function words(spot, here = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const [from, to] = [spot.from, spot.to].map(Date.parse), round = t => Math.round(t / HALF) * HALF
  const parts = (t, options, timeZone = spot.zone) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, ...options }).formatToParts(t).map(p => [p.type, p.value]))
  const time = t => { const p = parts(round(t), { hour: 'numeric', minute: '2-digit' }); return `${p.hour}${p.minute === '00' ? '' : ':' + p.minute} ${p.dayPeriod}` }
  const wall = zone => { const p = parts(from, { day: 'numeric', hour: 'numeric', minute: '2-digit' }, zone); return [p.day, p.hour, p.minute, p.dayPeriod].join() }
  const zone = wall(spot.zone) === wall(here) ? '' : ' ' + parts(from, { timeZoneName: 'short' }).timeZoneName

  const spells = spot.clear.map(s => s.map(Date.parse)), whole = spells.some(([a, b]) => a <= from && b >= to)
  const longest = [...spells].sort((a, b) => b[1] - b[0] - a[1] + a[0]).slice(0, 3).sort((a, b) => a[0] - b[0])
  const sky = spot.all ? 'Likely clear all night'
    : whole ? 'Mostly clear, but it may cloud over'
    : longest.length ? 'Likely clear ' + list(longest.map(([a, b]) => spot.begun && a <= from ? `until ${time(b)}` : `${time(a)} – ${time(b)}`))
    : 'No clear spell expected'
  const night = to - from > 23.5 * 2 * HALF ? 'Dark around the clock'
    : (spot.begun ? `Dark until ${time(to)}` : `Dark ${time(from)} – ${time(to)}`) + zone
  return { sky, night: spot.full ? night : night.replace('Dark', 'Darkest') + ', never fully dark' }
}

/** Makes the line for a spot and fills it in once the forecast is there. */
export function tonight(base, lng, lat) {
  const sky = el('span', { textContent: 'Checking the clouds…' }), night = el('small', { textContent: '\u00a0' })
  // Rounded to about 5 km, which is finer than the forecast, so that picks close together share an answer.
  const near = v => (Math.round(v * 20) / 20).toFixed(2)
  fetch(`${base}spot.json?lat=${near(Math.min(85, Math.max(-85, lat)))}&lng=${near(lng)}`).then(r => { if (!r.ok) throw Error('spot.json ' + r.status); return r.json() })
    .then(spot => { const w = words(spot); sky.textContent = w.sky; night.textContent = w.night })
    .catch(e => { console.warn(e); sky.textContent = 'The cloud forecast did not load'; night.textContent = 'Pick the spot again to retry.' })
  return el('p', { id: 'tonight' }, el('b', { textContent: 'Tonight' }), sky, night)
}
