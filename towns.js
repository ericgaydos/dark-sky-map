// A worker that keeps the town list for the search box. Reading 135,000 towns takes long enough to freeze a phone, so none of it happens
// on the page itself. The list is sorted by size, and the largest towns can be found while the rest is still on its way.
// Takes { id, text, limit, whole }. Answers { id, found, done }, at first with the towns so far (unless `whole`), and once more when all are in.
import { fold, places, read } from './match.js'

const all = [], waiting = []
let loading = null, loaded = false

async function load() {
  const r = await fetch(new URL('data/places.txt', import.meta.url))
  if (!r.ok) throw Error(r.status)
  const reader = r.body.getReader(), decoder = new TextDecoder()
  let rest = ''
  all.length = 0
  for (;;) {
    const { done, value } = await reader.read()
    const rows = (rest + (done ? decoder.decode() : decoder.decode(value, { stream: true }))).split('\n')
    rest = done ? '' : rows.pop()
    for (const row of rows) if (row) all.push(read(row, all.length))
    if (done) break
    for (const q of waiting) if (!q.whole && !q.early) answer(q)
  }
  loaded = true
}
function answer(q) {
  const found = places(all, q.text, q.limit)
  if (found.length || loaded) { q.early = true; postMessage({ id: q.id, found, done: loaded }) }
}
const start = () => loading ??= load().then(() => { for (const q of waiting.splice(0)) answer(q) }, e => {
  loading = null                                 // the next letter typed tries again
  console.warn(e)
  for (const q of waiting.splice(0)) postMessage({ id: q.id, found: [], done: true })
})

onmessage = ({ data: q }) => {
  start()
  if (!q) return                                 // only asked to get ready
  if (!loaded) {
    if (!q.whole) for (let i = waiting.length; i--;) if (!waiting[i].whole) waiting.splice(i, 1)    // only the latest letters matter
    waiting.push(q)
  }
  if (loaded || !q.whole) answer(q)
}
