import * as maplibregl from './vendor/maplibre-gl.mjs'
import { opening, style } from './basemap.js?v=3'
import { setupSearch } from './search.js?v=3'
import { along, artificial, describe, gradient, prepare, skyAt, skyProtocol } from './sky.js?v=4'
import { tonight } from './spot.js?v=1'
import { setupWeather } from './weather.js?v=4'

const WEATHER = 'https://dark-sky-weather.netlify.app/weather/'      // see weather-service/
const $ = id => document.getElementById(id)
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e }
function notice(text) { $('notice').textContent = text; $('notice').hidden = !text }

$('bar').style.background = gradient + ', #151922'
for (const m of [22, 21.5, 20, 18, 16]) {
  const s = el('span', { textContent: m }); s.style.left = along(m) * 100 + '%'; $('ticks').append(s)
}

maplibregl.addProtocol('sky', skyProtocol)
let map
try {
  map = new maplibregl.Map({ container: 'map', style, hash: 'map', ...opening(), minZoom: 1, maxZoom: 17,
    attributionControl: { compact: true, customAttribution: 'Clouds: NOAA, <a href="https://www.ecmwf.int/en/forecasts/datasets/open-data" target="_blank" rel="noopener">ECMWF</a> (modified)' }, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    pixelRatio: devicePixelRatio > 2 ? 2 : undefined })      // phones with 3 screen pixels to a point would draw twice as much for no visible gain
} catch (e) {
  notice('This map needs WebGL, which this browser has turned off or does not support.')
  throw e
}
map.touchZoomRotate.disableRotation()
map.keyboard.disableRotation()
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
const locate = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true, timeout: 15000 }, fitBoundsOptions: { maxZoom: 9 } })
map.addControl(locate, 'top-right')
map.addControl(new maplibregl.ScaleControl({ unit: 'imperial' }), 'bottom-right')
map.on('error', e => {
  console.warn(e.error)
  if (e.sourceId === 'whole') notice('The sky brightness data did not load. Check your connection and reload the page.')
})
map.on('data', e => { if (e.sourceId === 'whole' && e.tile) notice('') })

const marker = new maplibregl.Marker({ color: '#f3e9b8' })
let turn = 0

function mark(m) {
  $('mark').hidden = m === null
  if (m !== null) $('mark').style.left = along(m) * 100 + '%'
}

const amount = a => a < .01 ? 'no brighter' : a < 1 ? `${Math.round(a * 100)}% brighter` : `${(a + 1).toFixed(a < 9 ? 1 : 0)} times as bright`

/** One plain sentence or two about a spot, given its overhead and whole-sky readings. */
function explain({ overhead, whole }) {
  const a = artificial(overhead), b = artificial(whole)
  const p = el('p', { id: 'explain' }, el('strong', { textContent: describe(whole) + ' ' }))
  p.append(a < .01 && b < .01 ? 'No measurable artificial light anywhere in the sky.'
    : `Compared with a natural sky: ${amount(b)} averaged over the whole sky, ${amount(a)} straight up.`)
  if (overhead >= 21.5 && b >= .33) p.append(' Expect some town glow low in the sky.')
  return p
}

let picked = null                                // the readings in the panel: { overhead, whole }

// In a browser on a computer, Google Maps often guesses a wrong starting point or finds none, so the link brings the person's own location
// along. It is asked for at the first press, and kept only while the page is open. Phones know where they are.
let here = null
const locateOnce = () => new Promise((resolve, reject) =>
  navigator.geolocation.getCurrentPosition(p => { here = p.coords; resolve() }, reject, { timeout: 10000, maximumAge: 600000 }))
function directions(lng, lat) {
  const point = (lat, lng) => `${lat.toFixed(5)}%2C${lng.toFixed(5)}`
  const address = () => `https://www.google.com/maps/dir/?api=1&destination=${point(lat, lng)}` + (here ? `&origin=${point(here.latitude, here.longitude)}` : '')
  const a = el('a', { href: address(), target: '_blank', rel: 'noopener', textContent: 'Directions' })
  if (matchMedia('(pointer: coarse)').matches || !navigator.geolocation) return a
  a.onclick = async e => {
    if (here) { a.href = address(); return }
    e.preventDefault()
    if (a.ariaBusy) return
    a.ariaBusy = 'true'
    a.textContent = 'Finding your location…'
    await locateOnce().catch(() => {})           // without it, Google Maps asks for the starting point
    a.ariaBusy = null
    a.textContent = 'Directions'
    if (a.isConnected) location.assign(address())    // in this tab, because Safari blocks a new one after a wait
  }
  return a
}

async function pick({ lng, lat, name, detail, share = true }) {
  const mine = ++turn
  lng = ((lng + 180) % 360 + 360) % 360 - 180
  marker.setLngLat([lng, lat]).addTo(map)
  const spot = `${lat.toFixed(4)}, ${lng.toFixed(4)}`
  setAddress('p', `${lat.toFixed(4)},${lng.toFixed(4)}`)
  setAddress('name', share && name ? name.replace(/[\s&#%+=]+/g, ' ').trim().replaceAll(' ', '+') : '')   // MapLibre rewrites escaped characters
  const clear = tonight(WEATHER, lng, lat)
  let overhead, whole
  try { [overhead, whole] = await Promise.all([skyAt('overhead', lng, lat), skyAt('whole', lng, lat)]) } catch {
    if (mine === turn) $('reading').replaceChildren(el('p', { id: 'where' }, 'The sky brightness here did not load. Check your connection and pick the spot again.'))
    return
  }
  if (mine !== turn) return
  document.body.classList.add('picked')
  if (innerWidth < 640) document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
  picked = overhead === null || whole === null ? null : { overhead, whole }
  mark(picked && whole)
  $('value').hidden = !picked
  if (picked) $('value').replaceChildren(el('b', { textContent: whole.toFixed(2) }), el('span', { textContent: 'Whole sky' }),
    el('small', { textContent: `${overhead.toFixed(2)} straight overhead` }))
  $('reading').replaceChildren(name ? el('p', { id: 'where' }, name, el('small', { textContent: [detail, spot].filter(Boolean).join(' · ') })) : el('p', { id: 'where' }, spot), clear)
  $('more').replaceChildren(
    picked ? explain(picked) : el('p', { id: 'explain' }, 'The map has no data this far north or south. It covers 75° N to 65° S.'),
    el('div', { id: 'actions' },
      directions(lng, lat)))
}

// The address keeps the picked point and the weather choices next to the map position MapLibre writes, so that a shared link
// opens the same map.
function fromHash(key) {
  const value = location.hash.slice(1).split('&').find(s => s.startsWith(key + '='))?.slice(key.length + 1)
  try { return value && decodeURIComponent(value) } catch { return undefined }
}
function setAddress(key, value) {
  const rest = location.hash.slice(1).split('&').filter(s => s && !s.startsWith(key + '='))
  if (value) rest.push(key + '=' + value)
  history.replaceState(history.state, '', '#' + rest.join('&'))
}
function fromAddress() {
  setAddress('view', '')                         // links from when there were two views to choose from
  const p = fromHash('p')?.match(/^(-?[\d.]+),(-?[\d.]+)$/)
  if (p && Math.abs(p[1]) <= 90) pick({ lat: +p[1], lng: +p[2], name: fromHash('name')?.replaceAll('+', ' ').trim().slice(0, 80) })
}
fromAddress()
addEventListener('hashchange', fromAddress)

map.once('idle', () => { prepare('overhead'); prepare('whole') })      // the first pick reads both
map.on('click', e => pick(e.lngLat))
locate.on('geolocate', e => { here = e.coords; pick({ lat: e.coords.latitude, lng: e.coords.longitude, name: 'Your location', share: false }) })
locate.on('error', () => notice('Your location is not available. Allow location for this site in your browser, or search for a place.'))

// With a mouse, the mark on the scale follows the pointer.
if (matchMedia('(hover: hover)').matches) {
  let hover = 0
  map.on('mousemove', async e => {
    const mine = ++hover
    // Read from the tiles on screen, which are already loaded.
    const m = await skyAt('whole', e.lngLat.lng, e.lngLat.lat, Math.min(7, Math.max(0, Math.round(map.getZoom())))).catch(() => null)
    if (mine === hover) mark(m)
  })
  map.on('mouseout', () => { hover++; mark(picked && picked.whole) })
}

setupSearch(p => {
  notice('')
  const padding = innerWidth < 640 ? { top: 70, bottom: $('panel').offsetHeight + 20, left: 20, right: 20 } : { top: 70, bottom: 60, left: 380, right: 60 }
  if (p.bounds) map.fitBounds(p.bounds, { padding, maxZoom: 12 })
  else map.flyTo({ center: [p.lng, p.lat], zoom: p.zoom, padding: { top: 0, bottom: innerWidth < 640 ? $('panel').offsetHeight : 0, left: 0, right: 0 } })
  pick(p)
})

setupWeather(map, $('weather'), { base: WEATHER, below: 'river', notice, read: fromHash, save: setAddress })
  .then(weather => { if (weather) addEventListener('hashchange', weather.restore) }).catch(e => console.warn(e))
new ResizeObserver(() => document.documentElement.style.setProperty('--weather-height', $('weather').offsetHeight + 'px')).observe($('weather'))
new ResizeObserver(() => document.documentElement.style.setProperty('--panel-height', $('panel').offsetHeight + 'px')).observe($('panel'))
