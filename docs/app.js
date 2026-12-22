import * as maplibregl from './vendor/maplibre-gl.mjs'
import { style } from './basemap.js'
import { setupSearch } from './search.js'
import { along, artificial, describe, gradient, skyAt, skyProtocol } from './sky.js'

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
    attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, touchPitch: false })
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
  if (e.sourceId === 'sky') notice('The sky brightness data did not load. Check your connection and reload the page.')
})
map.on('data', e => { if (e.sourceId === 'sky' && e.tile) notice('') })

const marker = new maplibregl.Marker({ color: '#f3e9b8' })
let turn = 0

function mark(m) {
  $('mark').hidden = m === null
  if (m !== null) $('mark').style.left = along(m) * 100 + '%'
}

function explain(m) {
  const a = artificial(m)
  if (a < .01) return 'No measurable artificial light overhead.'
  if (a < 1) return `Artificial light adds ${Math.round(a * 100)}% to the natural night sky.`
  return `The sky is ${(a + 1).toFixed(a < 9 ? 1 : 0)} times as bright as a natural night sky.`
}

let picked = null                                // the point shown in the panel
async function pick({ lng, lat, name, detail }) {
  const mine = ++turn
  lng = ((lng + 180) % 360 + 360) % 360 - 180
  marker.setLngLat([lng, lat]).addTo(map)
  const spot = `${lat.toFixed(4)}, ${lng.toFixed(4)}`
  setPoint(`${lat.toFixed(4)},${lng.toFixed(4)}`)
  let m
  try { m = await skyAt(lng, lat) } catch {
    if (mine === turn) $('reading').replaceChildren(el('p', { id: 'where' }, 'The sky brightness here did not load. Check your connection and pick the spot again.'))
    return
  }
  if (mine !== turn) return
  picked = m
  mark(m)
  const where = name ? el('p', { id: 'where' }, name, el('small', { textContent: [detail, spot].filter(Boolean).join(' · ') })) : el('p', { id: 'where' }, spot)
  const copy = el('button', { type: 'button', textContent: 'Copy link' })
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); copy.textContent = 'Copied' } catch { copy.textContent = 'Copy failed' }
    setTimeout(() => { copy.textContent = 'Copy link' }, 1500)
  }
  $('reading').replaceChildren(where,
    ...m === null ? [el('p', { id: 'explain' }, 'The map has no data this far north or south. It covers 75° N to 65° S.')]
      : [el('p', { id: 'value' }, el('b', { textContent: m.toFixed(2) }), el('span', { textContent: describe(m) })), el('p', { id: 'explain' }, explain(m))],
    el('div', { id: 'actions' },
      el('a', { href: `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(5)},${lng.toFixed(5)}`, target: '_blank', rel: 'noopener', textContent: 'Directions' }), copy))
}

// The address keeps the picked point next to the map position MapLibre writes, so a copied link reopens both.
const getPoint = () => location.hash.match(/[#&]p=(-?[\d.]+),(-?[\d.]+)/)
function setPoint(p) {
  const rest = location.hash.slice(1).split('&').filter(s => s && !s.startsWith('p='))
  history.replaceState(history.state, '', '#' + [...rest, 'p=' + p].join('&'))
}
function fromAddress() {
  const p = getPoint()
  if (p && Math.abs(p[1]) <= 90) pick({ lat: +p[1], lng: +p[2] })
}
fromAddress()
addEventListener('hashchange', fromAddress)

map.on('click', e => pick(e.lngLat))
locate.on('geolocate', e => pick({ lat: e.coords.latitude, lng: e.coords.longitude, name: 'Your location' }))
locate.on('error', () => notice('Your location is not available. Allow location for this site in your browser, or search for a place.'))

// With a mouse, the mark on the scale follows the pointer.
if (matchMedia('(hover: hover)').matches) {
  let hover = 0
  map.on('mousemove', async e => {
    const mine = ++hover
    if (map.getZoom() < 4) return                // the full-detail tiles are too many to fetch when zoomed far out
    const m = await skyAt(e.lngLat.lng, e.lngLat.lat).catch(() => null)
    if (mine === hover) mark(m)
  })
  map.on('mouseout', () => { hover++; mark(picked) })
}

setupSearch(p => {
  notice('')
  const padding = innerWidth < 640 ? { top: 70, bottom: $('panel').offsetHeight + 20, left: 20, right: 20 } : { top: 70, bottom: 60, left: 380, right: 60 }
  if (p.bounds) map.fitBounds(p.bounds, { padding, maxZoom: 12 })
  else map.flyTo({ center: [p.lng, p.lat], zoom: p.zoom, padding: { top: 0, bottom: innerWidth < 640 ? $('panel').offsetHeight : 0, left: 0, right: 0 } })
  pick(p)
})

new ResizeObserver(() => document.documentElement.style.setProperty('--panel-height', $('panel').offsetHeight + 'px')).observe($('panel'))
