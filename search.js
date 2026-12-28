// The search box. Towns come from a list that a worker (towns.js) loads once, so suggestions are
// instant and nothing typed is sent anywhere.
// Pressing Enter with no suggestion chosen, or picking the last row, asks OpenStreetMap's Nominatim. Its rules forbid
// search-as-you-type and allow one request a second, so it is only ever called on an explicit request.
import { fold } from './match.js'

let worker, asked = 0
const answers = new Map()                        // question number to what to do with the towns found
const ready = () => {
  if (worker) return worker
  worker = new Worker(new URL('towns.js', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data: { id, found, done } }) => { const f = answers.get(id); if (done) answers.delete(id); f?.(found, done) }
  worker.onerror = () => {                       // without the list, the wide search still works
    worker.terminate(); worker = null
    for (const [id, f] of [...answers]) { answers.delete(id); f([], true) }
  }
  worker.postMessage(null)
  return worker
}
/** Looks up towns by name. `then(found, done)` may be called twice: with the largest towns while the list loads, and with the full answer. */
function towns(text, limit, whole, then) {
  answers.set(++asked, then)
  ready().postMessage({ id: asked, text, limit, whole })
}

/** "41.66, -77.82", "41.66N 77.82W" or a pasted pair, or null. */
export function coordinates(text) {
  const m = text.trim().match(/^([+-]?\d+(?:\.\d+)?)\s*°?\s*([NS])?[\s,;]+([+-]?\d+(?:\.\d+)?)\s*°?\s*([EW])?$/i)
  if (!m) return null
  const lat = m[1] * (/s/i.test(m[2]) ? -1 : 1), lng = m[3] * (/w/i.test(m[4]) ? -1 : 1)
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { name: '', lat, lng, zoom: 10 } : null
}

let last = 0
const known = new Map()
async function nominatim(text) {
  const key = fold(text)
  if (known.has(key)) return known.get(key)
  const wait = last + 1100 - Date.now()
  last = Math.max(Date.now(), last + 1100)
  if (wait > 0) await new Promise(r => setTimeout(r, wait))
  const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q: text, format: 'jsonv2', limit: 7, 'accept-language': 'en' }))
  if (!r.ok) throw Error(r.status)
  const found = (await r.json()).map(p => {
    const [name, ...rest] = p.display_name.split(', '), [s, n, w, e] = p.boundingbox.map(Number)
    return { name, detail: rest.join(', '), lat: +p.lat, lng: +p.lon, bounds: [[w, s], [e, n]] }
  })
  known.set(key, found)
  return found
}

export function setupSearch(go) {
  const form = document.getElementById('search'), q = document.getElementById('q'), ul = document.getElementById('results')
  let rows = [], active = -1, turn = 0

  function show(items, info) {
    rows = items; active = -1
    ul.replaceChildren(...items.map((p, i) => {
      const li = document.createElement('li')
      li.id = 'r' + i; li.role = 'option'; li.ariaSelected = 'false'
      li.append(p.name)
      if (p.detail) { const s = document.createElement('small'); s.textContent = p.detail; li.append(s) }
      li.onclick = () => choose(p)
      return li
    }))
    if (info) { const li = document.createElement('li'); li.className = 'info'; li.role = 'status'; li.textContent = info; ul.append(li) }
    ul.hidden = !ul.childElementCount
    q.ariaExpanded = String(!ul.hidden)
    q.removeAttribute('aria-activedescendant')
  }
  function select(i) {
    ul.children[active]?.setAttribute('aria-selected', 'false')
    active = (i + rows.length) % rows.length
    ul.children[active].setAttribute('aria-selected', 'true')
    ul.children[active].scrollIntoView({ block: 'nearest' })
    q.setAttribute('aria-activedescendant', 'r' + active)
  }
  function choose(p) {
    if (p.wide) return wide()
    turn++; show([])
    if (p.name) q.value = p.name
    q.blur()
    go(p)
  }
  async function wide() {
    const text = q.value.trim(), mine = ++turn
    show([], 'Searching OpenStreetMap…')
    try {
      const found = await nominatim(text)
      if (mine !== turn) return
      if (found.length === 1) choose(found[0])
      else show(found, found.length ? '' : 'No place found with that name. Check the spelling or add a state or country.')
    } catch { if (mine === turn) show([], 'The OpenStreetMap search did not answer. Try again in a minute, or enter coordinates.') }
  }
  function suggest() {
    const text = q.value.trim(), mine = ++turn
    if (!text) return show([])
    const more = { wide: true, name: `Search everywhere for “${text}”`, detail: 'Parks, addresses and small places' }
    const c = coordinates(text)
    if (c) return show([{ ...c, name: `${c.lat}, ${c.lng}`, detail: 'Go to these coordinates' }])
    let shown = null
    towns(text, 7, false, found => {
      const same = JSON.stringify(found)
      if (mine !== turn || same === shown || shown && active >= 0) return      // the full list must not undo a choice made with the arrow keys
      shown = same
      show([...found, more])
    })
  }
  q.oninput = suggest
  q.onfocus = () => { ready(); if (q.value) { q.select(); suggest() } }
  // Losing focus must not close the list: a phone takes focus away when its keyboard closes, or just before a tap on
  // a result counts. Close it only when the person taps elsewhere or tabs away.
  const close = () => { turn++; show([]) }
  addEventListener('pointerdown', e => { if (!form.contains(e.target)) close() }, true)
  form.addEventListener('focusout', e => { if (e.relatedTarget && !form.contains(e.relatedTarget)) close() })
  q.onkeydown = e => {
    if (e.key === 'ArrowDown' && rows.length) { e.preventDefault(); select(active + 1) }
    else if (e.key === 'ArrowUp' && rows.length) { e.preventDefault(); select(active < 0 ? -1 : active - 1) }
    else if (e.key === 'Escape') close()
  }
  form.onsubmit = async e => {
    e.preventDefault()
    if (active >= 0) return choose(rows[active])
    const text = q.value.trim(), c = coordinates(text)
    if (!text) return
    if (c) return choose(c)
    // Enter goes straight to a large town, or to one typed with its state or country. Anything else is searched
    // everywhere, so that "big bend" finds the national park and not a small town.
    const mine = ++turn
    const [best] = await new Promise(done => towns(text, 1, true, done))
    if (mine !== turn) return
    const typed = fold(text), full = best && fold(best.name)
    if (best && (typed === full ? best.rank < 10000 : typed.startsWith(full + ' '))) choose(best); else wide()
  }
  addEventListener('keydown', e => { if (e.key === '/' && document.activeElement !== q) { e.preventDefault(); q.focus() } })
}
