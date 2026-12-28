// Finding towns by name. towns.js runs this in a worker.
/** Text without accents, capitals or punctuation, for comparing. */
export const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const countries = new Intl.DisplayNames(['en'], { type: 'region' })
const country = code => { try { return countries.of(code) } catch { return code } }
const STATES = Object.fromEntries('AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'.split(',').map(s => [s.slice(0, 2), s.slice(3)]))

/** A town from its line in data/places.txt. `rank` is 0 for the largest. */
export function read(row, rank) {
  const [name, state, code, lat, lng] = row.split('\t')
  return { name, state, code, lat: +lat, lng: +lng, rank, key: fold(name) }
}

const areas = new Map()                          // "PA" -> "pa pennsylvania us united states usa"
function area(t) {
  const id = t.state + '/' + t.code
  if (!areas.has(id)) areas.set(id, ' ' + fold([t.state, STATES[t.state] ?? '', t.code, country(t.code), { US: 'usa', GB: 'uk' }[t.code] ?? ''].join(' ')))
  return areas.get(id)
}
const place = t => ({ name: t.name, detail: [STATES[t.state], country(t.code)].filter(Boolean).join(', '), lat: t.lat, lng: t.lng, zoom: 9, rank: t.rank })

/** Towns that match, best first: exact names, then names that start with the text, each largest first. */
export function places(all, text, limit = 7) {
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
