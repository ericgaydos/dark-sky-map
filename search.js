// The search box. Towns come from a list loaded once, so suggestions are instant and nothing typed is sent anywhere.
// Pressing Enter with no suggestion chosen, or picking the last row, asks OpenStreetMap's Nominatim. Its rules forbid
// search-as-you-type and allow one request a second, so it is only ever called on an explicit request.
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const countries = new Intl.DisplayNames(['en'], { type: 'region' })
const country = code => { try { return countries.of(code) } catch { return code } }
const STATES = Object.fromEntries('AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'.split(',').map(s => [s.slice(0, 2), s.slice(3)]))

let list
const towns = () => list ??= fetch(new URL('data/places.txt', import.meta.url)).then(r => {
  if (!r.ok) throw Error(r.status)
  return r.text()
}).then(text => text.split('\n').map((row, rank) => {
  const [name, state, code, lat, lng] = row.split('\t')
  return { name, state, code, lat: +lat, lng: +lng, rank, key: fold(name) }
})).catch(e => { list = null; throw e })

const areas = new Map()                          // "PA" -> "pa pennsylvania us united states usa"
function area(t) {
  const id = t.state + '/' + t.code
  if (!areas.has(id)) areas.set(id, ' ' + fold([t.state, STATES[t.state] ?? '', t.code, country(t.code), { US: 'usa', GB: 'uk' }[t.code] ?? ''].join(' ')))
  return areas.get(id)
}
const place = t => ({ name: t.name, detail: [STATES[t.state], country(t.code)].filter(Boolean).join(', '), lat: t.lat, lng: t.lng, zoom: 9, rank: t.rank })

/** Towns that match, best first: exact names, then names that start with the text, each largest first. */
export function match(all, text, limit = 7) {
  const words = fold(text).split(' ').filter(Boolean), exact = [], starts = []
  if (!words.length) return []
  for (const t of all) {
    if (!t.key.startsWith(words[0])) continue
    // Take as many words as the name uses, then the rest must match the state or country: "paris texas".
    let n = words.length
    while (n && !t.key.startsWith(words.slice(0, n).join(' '))) n--
    if (!n) continue
    if (n < words.length && (t.key !== words.slice(0, n).join(' ') || !words.slice(n).every(w => area(t).includes(' ' + w)))) continue
    const whole = t.key === words.slice(0, n).join(' ')
    if (whole) exact.push(t); else if (starts.length < limit) starts.push(t)
    if (exact.length >= limit) break
  }
  return [...exact, ...starts].slice(0, limit).map(place)
}

/** "41.66, -77.82", "41.66N 77.82W" or a pasted pair, or null. */
export function coordinates(text) {
  const m = text.trim().match(/^([+-]?\d+(?:\.\d+)?)\s*°?\s*([NS])?[\s,;]+([+-]?\d+(?:\.\d+)?)\s*°?\s*([EW])?$/i)
  if (!m) return null
  const lat = m[1] * (/s/i.test(m[2]) ? -1 : 1), lng = m[3] * (/w/i.test(m[4]) ? -1 : 1)
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { name: '', lat, lng, zoom: 10 } : null
}

let last = 0
const answers = new Map()
async function nominatim(text) {
  const key = fold(text)
  if (answers.has(key)) return answers.get(key)
  const wait = last + 1100 - Date.now()
  last = Math.max(Date.now(), last + 1100)
  if (wait > 0) await new Promise(r => setTimeout(r, wait))
  const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q: text, format: 'jsonv2', limit: 7, 'accept-language': 'en' }))
  if (!r.ok) throw Error(r.status)
  const found = (await r.json()).map(p => {
    const [name, ...rest] = p.display_name.split(', '), [s, n, w, e] = p.boundingbox.map(Number)
    return { name, detail: rest.join(', '), lat: +p.lat, lng: +p.lon, bounds: [[w, s], [e, n]] }
  })
  answers.set(key, found)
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
  async function suggest() {
    const text = q.value.trim(), mine = ++turn
    if (!text) return show([])
    const more = { wide: true, name: `Search everywhere for “${text}”`, detail: 'Parks, addresses and small places' }
    const c = coordinates(text)
    if (c) return show([{ ...c, name: `${c.lat}, ${c.lng}`, detail: 'Go to these coordinates' }])
    let found = []
    try { found = match(await towns(), text) } catch { /* the wide search still works */ }
    if (mine === turn) show([...found, more])
  }
  q.oninput = suggest
  q.onfocus = () => { towns().catch(() => {}); if (q.value) { q.select(); suggest() } }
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
    let best
    try { best = match(await towns(), text, 1)[0] } catch { /* fall through */ }
    if (mine !== turn) return
    const typed = fold(text), full = best && fold(best.name)
    if (best && (typed === full ? best.rank < 10000 : typed.startsWith(full + ' '))) choose(best); else wide()
  }
  addEventListener('keydown', e => { if (e.key === '/' && document.activeElement !== q) { e.preventDefault(); q.focus() } })
}
