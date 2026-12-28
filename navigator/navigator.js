import { setupSearch } from '../search.js'
import { skyAt } from '../sky.js'
import { startCompass } from './compass.js'
import { distance, nearest } from './find.js'
import { declination } from './north.js'

const $ = id => document.getElementById(id), root = document.querySelector('main')
const NAMES = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
const RULE = 'Dark means 21.7 or darker over the whole sky. Distance is a straight line.'

for (let d = 0; d < 360; d += 10) {
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'), main = d % 90 === 0
  g.setAttribute('transform', `rotate(${d})`)
  g.innerHTML = main ? `<text y="-88" class="${d ? '' : 'north'}">${'NESW'[d / 90]}</text>` : `<line y1="-93" y2="-${d % 30 ? 89 : 85}" ${d % 30 ? '' : 'class="main"'}/>`
  $('ring').append(g)
}

let from = null                                  // where the arrow starts: { lat, lng, name }, with a name when it was searched for
let place = null                                 // what nearest() found from there
let heading = null, unsure = false, compass = 'asking', waited = false     // the compass, in true degrees
let watch = null, turn = 0

// The dial turns with the phone. Each part keeps easing towards where it should be, by the shorter way round.
const still = matchMedia('(prefers-reduced-motion: reduce)')
const parts = { ring: { at: 0 }, arrow: { at: 0 } }
let frame = 0, last = 0
function draw(now) {
  const ease = still.matches ? 1 : 1 - Math.exp(-Math.min(100, now - last) / 110)
  let moving = false
  last = now
  for (const id in parts) {
    const p = parts[id], goal = id === 'ring' ? -(heading ?? 0) : (place?.bearing ?? 0) - (heading ?? 0)
    const gap = ((goal - p.at + 180) % 360 + 360) % 360 - 180
    p.at += Math.abs(gap) < .05 ? gap : gap * ease
    if (Math.abs(gap) >= .05) moving = true
    $(id).setAttribute('transform', `rotate(${p.at.toFixed(2)})`)
  }
  frame = moving ? requestAnimationFrame(draw) : 0
}
function aim() { if (!frame) { last = performance.now(); frame = requestAnimationFrame(draw) } }

const set = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text }
function say(state, main, way = '') {
  if (root.dataset.state !== state || state !== 'arrow') set('sky', '')
  root.dataset.state = state
  if (state !== 'arrow') set('main', main)
  set('way', way)
  $('links').hidden = state !== 'arrow'
}
function hints() {
  const s = root.dataset.state
  $('tap').hidden = compass !== 'tap' || s !== 'arrow'
  if (s === 'busy') return
  if (s === 'ready') return set('hint', 'Your phone will ask to use its compass and your location. Your exact location is never sent.')
  const parts = []
  if (s === 'arrow') {
    if (place.across) parts.push('No dark sky can be reached by road from here, so this one is across water.')
    if (heading === null && compass === 'refused') parts.push('The compass is off, so north is at the top. To turn it on, close the browser fully, reopen this page and allow motion access.')
    else if (heading === null && waited) parts.push('North is at the top.')
    else if (unsure) parts.push('The compass is unsure. Move away from metal and tilt the phone in a figure eight.')
    parts.push(RULE)
  }
  set('hint', parts.join(' '))
}
function button(text) { $('go').hidden = !text; if (text) set('go', text); $('go').classList.toggle('quiet', !!from) }

let magnetic = null, offset = 0
function onHeading(h, accuracy) {
  const first = heading === null, was = unsure
  magnetic = h
  heading = h + offset
  unsure = accuracy !== null && accuracy > 25
  if (first || was !== unsure) hints()
  aim()
}

async function find(next) {
  const mine = ++turn, moved = !from || from.name !== next.name || distance(from, next) > 50
  from = next
  offset = declination(from.lat, from.lng)
  if (magnetic !== null) heading = magnetic + offset
  if (moved) { place = null; say('busy', 'Looking for the nearest dark sky…'); hints() }
  let found
  try { found = await nearest(from) } catch (e) {
    console.warn(e)
    if (mine === turn && !place) { say('stuck', 'The map did not load', 'Check your connection and try again.'); button('Try again'); hints() }
    return
  }
  if (mine !== turn) return
  place = found
  if (!place) say('stuck', 'No map here', 'It covers 75° N to 65° S.')
  else if (place.dark) say('dark', from.name ? `${from.name} is under a dark sky` : 'You are under a dark sky')
  else {
    const far = place.km < 10 ? place.km.toFixed(1) : Math.round(place.km).toLocaleString('en')
    const degrees = Math.round(place.bearing) % 360
    say('arrow', '', `${NAMES[Math.round(degrees / 45) % 8]}, ${degrees}°${from.name ? ` from ${from.name}` : ''}`.replace(/^./, c => c.toUpperCase()))
    if ($('main').textContent !== far + ' km') $('main').innerHTML = `${far}<small> km</small>`
    const [lat, lng] = [place.lat.toFixed(4), place.lng.toFixed(4)]
    $('directions').href = `https://www.google.com/maps/dir/?api=1&destination=${lat}%2C${lng}`
    $('onmap').href = `../#map=9/${lat}/${lng}&p=${lat},${lng}&view=whole`
  }
  button(from.name ? 'Use my location' : '')
  hints(); aim()
  const here = await skyAt('whole', from.lng, from.lat).catch(() => null)
  if (mine === turn && here !== null && place) set('sky', `The sky ${from.name ? `in ${from.name}` : 'here'} is ${here.toFixed(2)}`)
}

function onPosition({ coords }) {
  const here = { lat: coords.latitude, lng: coords.longitude }
  if (from && !from.name && place && distance(from, here) < .05) return     // standing still
  find(here)
}
function onNoPosition(e) {
  if (from && !from.name) return                 // keep the last answer through a gap in the signal
  say('stuck', e.code === 1 ? 'Location is off' : 'Your location is not available',
    e.code === 1 ? 'Allow location for this site, or type a place above.' : 'Try again outdoors, or type a place above.')
  button('Try again'); hints()
}
function stopWatching() { if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null }

// Everything starts on opening. The one exception is the compass on an iPhone, which needs a tap the first time.
async function wake() {
  if (compass === 'on' || compass === 'refused') return
  compass = await startCompass(onHeading)
  if (compass === 'on') setTimeout(() => { waited = true; hints() }, 1500)
  hints()
}
// On main, not document: an iPhone sends no click for plain text unless something inside the body listens for it.
root.addEventListener('click', async e => {
  stayOn()
  if (!e.target.closest('a')) await wake()
  if (root.dataset.state === 'ready') { say('busy', 'Finding where you are…'); follow() }
})

// Keep the screen on while the page is showing. The browser drops this whenever the page is hidden.
let lock = null
async function stayOn() {
  if (!navigator.wakeLock || document.hidden || (lock && !lock.released)) return
  try { lock = await navigator.wakeLock.request('screen') } catch { /* an iPhone needs a tap first, or the battery is low */ }
}

// Start at once, unless both questions are still open on an iPhone. Then one tap asks them one after the other.
async function begin() {
  await wake()
  const location = await navigator.permissions?.query({ name: 'geolocation' }).then(s => s.state, () => 'prompt') ?? 'prompt'
  if (from || watch !== null) return             // a place was searched for in the meantime
  if (compass === 'tap' && location === 'prompt') { say('ready', 'Find the nearest dark sky', 'Tap anywhere to begin'); hints() }
  else follow()
}

function follow() {
  stopWatching()
  if (!navigator.geolocation) return onNoPosition({ code: 2 })
  // The phone's last known position gives an answer at once. The watch then corrects it and follows along.
  if (!from) navigator.geolocation.getCurrentPosition(at => { if (!from) onPosition(at) }, () => {}, { maximumAge: Infinity, timeout: 5000 })
  watch = navigator.geolocation.watchPosition(onPosition, onNoPosition, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 })
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  stayOn()
  if (watch !== null) follow()                   // a phone may stop the watch while the page is in the background
})

$('go').onclick = () => {
  if (from && !from.name && !place) return find(from)                      // the map had not loaded
  turn++; from = null; place = null
  $('q').value = ''
  history.replaceState(null, '', location.pathname + location.search)
  say('busy', 'Finding where you are…'); button(''); hints()
  follow()
}

function startFrom(p) {
  stopWatching()
  history.replaceState(null, '', `#p=${p.lat.toFixed(4)},${p.lng.toFixed(4)}`)
  find({ lat: p.lat, lng: p.lng, name: p.name || `${p.lat.toFixed(2)}, ${p.lng.toFixed(2)}` })
}
setupSearch(startFrom)
const p = location.hash.match(/^#p=(-?[\d.]+),(-?[\d.]+)$/)
if (p && Math.abs(p[1]) <= 90) startFrom({ lat: +p[1], lng: +p[2] })
else begin()
if (p) wake()
stayOn()
