import * as maplibregl from './vendor/maplibre-gl.mjs'
import { style } from './basemap.js'
import { setupSearch } from './search.js'
import { along, artificial, describe, gradient, skyAt, skyProtocol } from './sky.js'
import { tonight } from './spot.js?v=1'
import { setupWeather } from './weather.js?v=2'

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
  map = new maplibregl.Map({ container: 'map', style, hash: 'map', center: [-96, 39], zoom: innerWidth < 640 ? 2.6 : 3.7, minZoom: 1, maxZoom: 17,
    attributionControl: { compact: true, customAttribution: 'Clouds: NOAA, <a href="https://www.ecmwf.int/en/forecasts/datasets/open-data" target="_blank" rel="noopener">ECMWF</a> (modified)' }, dragRotate: false, pitchWithRotate: false, touchPitch: false })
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
const isSky = id => id === 'overhead' || id === 'whole'
map.on('error', e => {
  console.warn(e.error)
  if (isSky(e.sourceId)) notice('The sky brightness data did not load. Check your connection and reload the page.')
})
map.on('data', e => { if (isSky(e.sourceId) && e.tile) notice('') })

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
  const p = el('p', { id: 'explain' }, el('strong', { textContent: describe(overhead) + ' ' }))
  p.append(a < .01 && b < .01 ? 'No measurable artificial light anywhere in the sky.'
    : `Compared with a natural sky: ${amount(a)} straight up, ${amount(b)} averaged over the whole sky.`)
  if (overhead >= 21.5 && b >= .33) p.append(' Expect some town glow low in the sky.')
  return p
}

let view = 'overhead', picked = null             // the map being shown, and the readings in the panel
const radio = v => document.querySelector(`#views input[value=${v}]`)
const UNITS = { overhead: 'Brightness straight overhead in mag/arcsec². Higher is darker.',
  whole: 'Average over the whole sky, on the same scale: 22 is a natural sky.' }
function setView(v) {
  view = v
  radio(v).checked = true
  $('units').textContent = UNITS[v]
  mark(picked && picked[v])
  const show = () => { for (const id of ['overhead', 'whole']) map.setLayoutProperty(id, 'visibility', id === v ? 'visible' : 'none') }
  if (map.getLayer('overhead')) show(); else map.once('styledata', show)
}
$('views').onchange = e => { setView(e.target.value); setAddress('view', view === 'whole' ? 'whole' : '') }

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
  mark(picked && picked[view])
  for (const v of ['overhead', 'whole']) {
    const b = radio(v).nextElementSibling
    b.hidden = !picked
    b.textContent = picked ? picked[v].toFixed(2) : ''
  }
  const copy = el('button', { type: 'button', textContent: 'Copy link' })
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); copy.textContent = 'Copied' } catch { copy.textContent = 'Copy failed' }
    setTimeout(() => { copy.textContent = 'Copy link' }, 1500)
  }
  $('reading').replaceChildren(name ? el('p', { id: 'where' }, name, el('small', { textContent: [detail, spot].filter(Boolean).join(' · ') })) : el('p', { id: 'where' }, spot), clear)
  $('more').replaceChildren(
    picked ? explain(picked) : el('p', { id: 'explain' }, 'The map has no data this far north or south. It covers 75° N to 65° S.'),
    el('div', { id: 'actions' },
      el('a', { href: `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(5)},${lng.toFixed(5)}`, target: '_blank', rel: 'noopener', textContent: 'Directions' }), copy))
}

// The address keeps the picked point, the view and the weather choices next to the map position MapLibre writes, so that a shared link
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
  setView(fromHash('view') === 'whole' ? 'whole' : 'overhead')
  const p = fromHash('p')?.match(/^(-?[\d.]+),(-?[\d.]+)$/)
  if (p && Math.abs(p[1]) <= 90) pick({ lat: +p[1], lng: +p[2], name: fromHash('name')?.replaceAll('+', ' ').trim().slice(0, 80) })
}
fromAddress()
addEventListener('hashchange', fromAddress)

map.on('click', e => pick(e.lngLat))
locate.on('geolocate', e => pick({ lat: e.coords.latitude, lng: e.coords.longitude, name: 'Your location', share: false }))
locate.on('error', () => notice('Your location is not available. Allow location for this site in your browser, or search for a place.'))

// With a mouse, the mark on the scale follows the pointer.
if (matchMedia('(hover: hover)').matches) {
  let hover = 0
  map.on('mousemove', async e => {
    const mine = ++hover
    if (map.getZoom() < 4) return                // the full-detail tiles are too many to fetch when zoomed far out
    const m = await skyAt(view, e.lngLat.lng, e.lngLat.lat).catch(() => null)
    if (mine === hover) mark(m)
  })
  map.on('mouseout', () => { hover++; mark(picked && picked[view]) })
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
