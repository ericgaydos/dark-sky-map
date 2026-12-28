// Tonight's weather over the map: drifting clouds with a time scrubber, and where the night is forecast clear.
// The data comes from weather-service/.
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e }
const HOUR = 3600e3, SPEED = 1.1                 // forecast hours per second while playing
// Hours after a satellite scan until it starts to give way to the forecast, and has done so: for the world, whose scans arrive late, and the US.
const KEEP = [1.75, .25], GONE = [3.5, 2]

const CLOUD = [225, 230, 238]
const SHADE = .8                                 // the most opacity of "Cloudy tonight", which leaves likely clear places unmarked

const vec = c => `vec3(${c.map(v => (v / 255).toFixed(4))})`
const VERTEX = `#version 300 es
uniform mat4 matrix; uniform float copy; in vec2 corner; out vec2 at;
void main() { at = corner; gl_Position = matrix * vec4(corner.x + copy, corner.y, 0., 1.); }`
// Two sets of pictures: the whole world, and the much finer US forecast that is drawn in its place where there is one.
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D before[2], after[2], drift[2], clear[2], scan[2]; uniform vec2 size[2]; uniform float has[2], since[2], real[2];
uniform vec4 box; uniform float t, clouds, tint; in vec2 at; out vec4 colour;
// Smooth cubic sampling, so the picture points do not show when zoomed in.
float soft(sampler2D s, vec2 uv) {
  vec2 size = vec2(textureSize(s, 0)), p = uv * size - .5, i = floor(p), f = p - i, g = 1. - f;
  vec2 a = g * g * g / 6., b = 2. / 3. - .5 * f * f * (2. - f), c = 2. / 3. - .5 * g * g * (2. - g), d = f * f * f / 6.;
  vec2 m = a + b, n = c + d, u = (i - .5 + b / m) / size, v = (i + 1.5 + d / n) / size;
  return m.y * (m.x * textureLod(s, u, 0.).r + n.x * textureLod(s, vec2(v.x, u.y), 0.).r)
       + n.y * (m.x * textureLod(s, vec2(u.x, v.y), 0.).r + n.x * textureLod(s, v, 0.).r);
}
${[0, 1].map(k => `float cloud${k}(vec2 p) {
  vec2 move = (textureLod(drift[${k}], p, 0.).rg * 255. - 128.) / 4. / size[${k}];
  float c = mix(soft(before[${k}], p - t * move), soft(after[${k}], p + (1. - t) * move), t);
  return real[${k}] > 0. ? mix(c, soft(scan[${k}], p - since[${k}] * move), real[${k}]) : c;
}`).join('\n')}
void main() {
  vec2 p = (at - box.xy) / (box.zw - box.xy);    // in the US picture
  float east = 1. - .115 * max(0., p.y - .6);    // the US forecast ends on a slant in the south-east
  vec2 rim = smoothstep(vec2(0.), vec2(.07, .1), p) * smoothstep(vec2(0.), vec2(.07, .1), vec2(east, 1.) - p);
  float us = has[1] * rim.x * rim.y, world = has[0] * (1. - us), a = 0.;
  if (tint > 0.) a = ${SHADE} * tint * ((us > 0. ? us * soft(clear[1], p) : 0.) + (world > 0. ? world * soft(clear[0], at) : 0.));
  if (clouds > 0.) a = .85 * clouds * ((us > 0. ? us * cloud1(p) : 0.) + (world > 0. ? world * cloud0(at) : 0.));
  colour = vec4(${vec(CLOUD)} * a, a);
}`

const RAW = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }
/** Whether this browser reads AVIF pictures, tried on one of a single point. */
const readsAvif = () => fetch('data:image/avif;base64,AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAAB4AAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAEAAAABAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAmbWRhdBIACgc4AAaQENBpMhEf8mKE7///8WfgAJA1jjx+3A==')
  .then(r => r.blob()).then(b => createImageBitmap(b, RAW)).then(() => true, () => false)

/** A map layer that draws the weather pictures. `info` is about the US and `world` about the world, or null.
 *  With `avif` it first draws rough pictures, which come for all hours in one file, and sharp ones as they arrive. */
function layer(info, world, base, avif) {
  const [west, south, east, north] = info.bounds
  const x = lng => (lng + 180) / 360, y = lat => .5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI)
  const key = i => info.hours[i].replace(/[-T]/g, '').slice(0, 10)
  const folders = [world && world.folder + '/', info.folder + '/'], nights = [world?.tonight, info.folder + '/tonight.webp'], sizes = [world?.size ?? [1, 1], info.size]
  let gl, map, program, quad, vao, where, blank, broken = false
  const textures = new Map()                     // file name to { texture, ready }
  const scans = [null, null]                     // the satellite pictures on screen: { hour, picture, file }
  let shows = new Set()                          // the pictures that the last drawing used or would have used
  const last = info.hours.length - 1
  const skip = quick => quick ? (Date.parse(info.hours[0]) - Date.parse(quick.first)) / HOUR : -1       // hours in the rough file that are over
  const quick = [world?.quick, info.quick].map(q => avif && skip(q) >= 0 && skip(q) + last < q.hours ? q : null)
  const rough = [null, null], asked = [null, null]       // the rough pictures: { clouds, drifts }, and the wait for them

  const image = file => fetch(base + file).then(r => { if (!r.ok) throw Error(file + ' ' + r.status); return r.blob() }).then(b => createImageBitmap(b, RAW))
  function upload(image, grey, round) {          // `round` for the world, which joins up with itself at the date line
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, grey ? gl.R8 : gl.RGBA, grey ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, image)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, round ? gl.REPEAT : gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
      gl.texParameteri(gl.TEXTURE_2D, k, v)
    image.close()
    return texture
  }
  function picture(file, grey) {
    let p = textures.get(file)
    if (p) return p
    p = { ready: null }
    p.ready = image(file).then(i => { p.texture = upload(i, grey, file.includes('world')); if (shows.has(p)) map.triggerRepaint() })
    p.ready.catch(() => textures.delete(file))   // allow a retry after a network failure
    textures.set(file, p)
    return p
  }
  /** Loads the rough pictures of a set, cut from two tall ones that have the hours below each other. */
  function loadRough(k) {
    const cut = (whole, [w, h], n, grey) => Promise.all(Array.from({ length: n }, (_, i) =>
      createImageBitmap(whole, 0, (i + skip(quick[k])) * h, w, h, RAW).then(part => ({ texture: upload(part, grey, k === 0) }))))
    asked[k] ??= Promise.all([image(folders[k] + 'day.avif'), image(folders[k] + 'drift.avif')]).then(async ([day, drift]) => {
      const [clouds, drifts] = await Promise.all([cut(day, quick[k].size, last + 1, true), cut(drift, quick[k].drift, last, false)])
      day.close(); drift.close()
      rough[k] = { clouds, drifts }
      map.triggerRepaint()
    }).catch(e => { asked[k] = null; throw e })
    return asked[k]
  }
  const cloud = (k, i) => picture(`${folders[k]}cloud-${key(i)}.${quick[k] ? 'avif' : 'webp'}`, true)
  /** The sharp pictures for the hour after position `i`. The rough movements are as good as the single ones. */
  const hourSet = (k, i) => [cloud(k, i), cloud(k, i + 1), ...quick[k] ? [] : [picture(`${folders[k]}drift-${key(i)}.png`, false)]]
  /** The pictures to draw for that hour: [before, after, drift], sharp if they are here and otherwise rough, or null. */
  function best(k, i) {
    if (quick[k] && !rough[k]) return null
    const sharp = hourSet(k, i), here = sharp.every(p => p.texture)
    for (const p of sharp) shows.add(p)
    if (!quick[k]) return here ? sharp : null
    return [...here ? sharp : [rough[k].clouds[i], rough[k].clouds[i + 1]], rough[k].drifts[i]]
  }
  const hour = time => Math.min(Math.floor(time), last - 1)
  /** Which of the two sets the view needs: [world, US]. */
  function needed() {
    const b = map.getBounds(), w = b.getWest(), e = b.getEast(), s = b.getSouth(), n = b.getNorth()
    const shift = 360 * Math.round(((w + e) / 2 - (west + east) / 2) / 360), W = w - shift, E = e - shift
    const us = W < east && E > west && s < north && n > south && map.getZoom() > 1.5
    const within = W > west + 4.5 && E < east - 7 && s > south + 3.5 && n < north - 2.5
    return [Boolean(world) && !within, us || !world]
  }
  return {
    id: 'weather', type: 'custom', renderingMode: '2d', time: 0, clouds: 0, tint: 0,
    onAdd(m, context) { map = m; gl = context },
    build() {                                    // only once there is something to draw, because it holds up the page for a moment
      const shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s)); return s }
      program = gl.createProgram()
      gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT))
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
      where = Object.fromEntries(['matrix', 'copy', 'box', 'size', 'has', 't', 'clouds', 'tint', 'before', 'after', 'drift', 'clear', 'scan', 'since', 'real'].map(n => [n, gl.getUniformLocation(program, n)]))
      vao = gl.createVertexArray(); quad = gl.createBuffer()
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, quad)
      const corner = gl.getAttribLocation(program, 'corner')
      gl.enableVertexAttribArray(corner); gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
      gl.bindVertexArray(null)
      blank = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, blank)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    },
    needed,
    /** Whether there is something to draw at an hour position. */
    ready(time) { return needed().every((on, k) => !on || best(k, hour(time))) },
    /** Resolves when there is: with the rough pictures of all hours, or without those, with the sharp ones of this hour. */
    prepare(time) { return Promise.all(needed().flatMap((on, k) => !on ? [] : quick[k] ? loadRough(k) : hourSet(k, hour(time)).map(p => p.ready))) },
    /** Resolves when the sharp pictures that the view needs for an hour position are ready to draw. */
    async load(time) { await this.prepare(time); await Promise.all(needed().flatMap((on, k) => on ? hourSet(k, hour(time)).map(p => p.ready) : [])) },
    /** Shows a satellite picture for the hours around its scan. `k` is 0 for the world and 1 for the US. */
    async loadScan(k, { time, file }) {
      const p = picture(file, true)
      await p.ready
      const old = scans[k]
      scans[k] = { hour: (Date.parse(time) - Date.parse(info.hours[0])) / HOUR, picture: p, file }
      if (old && old.file !== file) { gl.deleteTexture(old.picture.texture); textures.delete(old.file) }
      map.triggerRepaint()
    },
    /** How much of a picture at an hour position comes from the satellite, 0 to 1. */
    real(k, time) { const s = scans[k]; return s ? Math.min(1, Math.max(0, (s.hour + GONE[k] - time) / (GONE[k] - KEEP[k]))) : 0 },
    loadClear() { return Promise.all(needed().map((on, k) => on && picture(nights[k], true).ready)) },
    render(_, args) {
      shows = new Set()
      const need = needed(), i = hour(this.time), kinds = [0, 1], none = [null, null, null]
      let sets = [none, none], clears = [null, null], time = this.time, has = [0, 0]
      if (this.clouds) {
        const now = kinds.map(k => need[k] ? best(k, i) : none)
        if (now.every(Boolean)) this.shown = { sets: now, time }
        if (!this.shown) return                  // while loading, the last complete picture stays up
        ;({ sets, time } = this.shown)
        has = sets.map(s => s[0] ? 1 : 0)
      } else if (this.tint) {
        clears = kinds.map(k => need[k] ? picture(nights[k], true) : null)
        clears.forEach(c => c && shows.add(c))
        has = clears.map(c => c?.texture ? 1 : 0)
      }
      if (!has[0] && !has[1] || broken) return
      if (!program) try { this.build() } catch (e) { broken = true; console.warn(e); return }
      const real = kinds.map(k => this.clouds && has[k] ? this.real(k, time) : 0)
      gl.useProgram(program); gl.bindVertexArray(vao)
      const bind = { before: kinds.map(k => sets[k][0]), after: kinds.map(k => sets[k][1]), drift: kinds.map(k => sets[k][2]), clear: clears, scan: kinds.map(k => real[k] ? scans[k].picture : null) }
      Object.entries(bind).forEach(([name, pair], n) => {
        pair.forEach((p, k) => { gl.activeTexture(gl.TEXTURE0 + 2 * n + k); gl.bindTexture(gl.TEXTURE_2D, p?.texture ?? blank) })
        gl.uniform1iv(where[name], [2 * n, 2 * n + 1])
      })
      gl.uniformMatrix4fv(where.matrix, false, args.defaultProjectionData.mainMatrix)
      gl.uniform4f(where.box, x(west), y(north), x(east), y(south))
      gl.uniform2fv(where.size, sizes.flat())
      gl.uniform1fv(where.has, has)
      gl.uniform1f(where.t, this.clouds ? time - hour(time) : 0); gl.uniform1f(where.clouds, this.clouds); gl.uniform1f(where.tint, this.clouds ? 0 : this.tint)
      gl.uniform1fv(where.real, real); gl.uniform1fv(where.since, kinds.map(k => real[k] ? time - scans[k].hour : 0))
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE)
      // Only the part in view is drawn, once for each copy of the world that is on screen.
      const b = map.getBounds(), low = x(b.getWest()), high = x(b.getEast()), top = Math.max(0, y(Math.min(85.06, b.getNorth()))), bottom = Math.min(1, y(Math.max(-85.06, b.getSouth())))
      gl.bindBuffer(gl.ARRAY_BUFFER, quad)
      for (let copy = Math.floor(low); copy < high; copy++) {
        const l = Math.max(0, low - copy), r = Math.min(1, high - copy)
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([l, top, r, top, l, bottom, r, bottom]), gl.DYNAMIC_DRAW)
        gl.uniform1f(where.copy, copy)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
      gl.bindVertexArray(null)
    }
  }
}

/** Height of the sun in degrees. */
function sunHeight(time, lng, lat) {
  const r = Math.PI / 180, n = time / 864e5 - 10957.5
  const g = (357.528 + .9856003 * n) * r, l = (280.46 + .9856474 * n + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * r, e = 23.439 * r
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l))
  const h = ((18.697374558 + 24.06570982441908 * n) % 24 * 15 + lng) * r - ra
  return Math.asin(Math.sin(lat * r) * Math.sin(dec) + Math.cos(lat * r) * Math.cos(dec) * Math.cos(h)) / r
}

const clock = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts().find(p => p.type === 'timeZoneName').value
const minutes = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const hourOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric' })

/** Adds the weather controls to `box` and the weather layer under the map layer `below`. Does nothing without a current forecast.
 *  `read(key)` and `save(key, value)` keep the choices in the page address: sky (clouds or tonight), time and menu (open). */
export async function setupWeather(map, box, { base, below, now = Date.now(), notice = () => {}, read = () => undefined, save = () => {} }) {
  const styled = map.getLayer(below) ? null : new Promise(done => map.once('style.load', done))
  const about = file => fetch(base + file, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).catch(() => null)
  let [info, world, avif] = await Promise.all([about('latest.json'), about('world.json'), readsAvif()])
  if (!info) return
  const from = Date.parse(info.hours[0]), until = Date.parse(info.hours.at(-1)), span = until - from
  if (now > until - HOUR) return                 // the forecast has run out: show no weather rather than old weather
  if (world && !(Date.parse(world.until) >= until)) world = null
  const pictures = layer(info, world, base, avif)
  await styled                                   // not the map's 'load', which waits for every tile on screen
  map.addLayer(pictures, map.getLayer(below) ? below : undefined)

  const button = (id, text, colour) => { const b = el('button', { type: 'button', id, ariaPressed: 'false' }, el('i', {}), text); b.firstChild.style.background = colour; return b }
  const cloudsButton = button('clouds', 'Clouds', `rgb(${CLOUD})`), clearButton = button('clear', 'Cloudy tonight', `rgb(${CLOUD})`)
  const icon = (path, size) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  const opener = el('button', { type: 'button', id: 'weather-open', ariaExpanded: 'false' }), brief = el('span', { textContent: 'Clouds' })
  opener.innerHTML = icon('M7 18.5h10a4 4 0 0 0 .6-7.95A5.75 5.75 0 0 0 6.6 9.6 4.5 4.5 0 0 0 7 18.5z', 22)
  opener.append(brief)
  opener.insertAdjacentHTML('beforeend', icon('M6 15l6-6 6 6', 18))
  const closer = el('button', { type: 'button', id: 'weather-close', title: 'Close', ariaLabel: 'Close the cloud options' })
  closer.innerHTML = icon('M6 9l6 6 6-6', 22)
  const play = el('button', { type: 'button', id: 'play', ariaLabel: 'Play' })
  const time = el('output', { id: 'time' }), age = el('small', { id: 'age' })
  const slider = el('input', { type: 'range', id: 'scrub', min: 0, max: span / 6e4, step: 5, ariaLabel: 'Forecast time' })
  const ticks = el('div', { id: 'hours', ariaHidden: 'true' }), sky = el('div', { id: 'night', ariaHidden: 'true' })
  const scrubber = el('div', { id: 'scrubber', hidden: true }, play, el('div', { id: 'track' }, el('div', { id: 'when' }, time, age), el('div', { id: 'rail' }, sky, slider), ticks))
  const swatch = (className, text) => el('span', {}, el('i', { className }), text)
  const key = el('div', { id: 'key', hidden: true }, swatch('open', 'Likely clear all night'), swatch('shaded', 'May cloud over'), el('small', { textContent: world ? 'Each place’s own night' : 'Lower 48 states' }))
  const options = el('div', { id: 'weather-options', hidden: true }, el('div', { id: 'weather-buttons' }, cloudsButton, clearButton, closer), scrubber, key)
  box.replaceChildren(opener, options)
  box.hidden = false
  let opened = false
  function expand(on, focus = true) {                          // closing the panel leaves the overlays on the map
    options.hidden = !on; opener.hidden = on
    opener.ariaExpanded = String(on)
    box.classList.toggle('open', on)
    if (on && !opened) setClouds(true)
    const credits = map.getContainer().querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show')
    if (on && credits && innerWidth <= 640) { credits.classList.remove('maplibregl-compact-show'); credits.removeAttribute('open') }   // as the map itself does once it is moved
    opened ||= on
    save('menu', on ? 'open' : '')
    if (focus) (on ? closer : opener).focus({ preventScroll: true })
  }
  opener.onclick = () => expand(true)
  opener.onpointerenter = () => { pictures.prepare(pictures.time).catch(() => {}) }      // a head start on the click
  closer.onclick = () => expand(false)
  box.addEventListener('keydown', e => { if (e.key === 'Escape' && !options.hidden) expand(false) })

  let at = Math.max(from, Math.min(now, until)), playing = false, previous = 0, moved = false
  const seen = [null, null]
  const place = t => (t - from) / span * 100
  const every = innerWidth <= 640 ? 6 : 3        // hours between the marks
  for (let t = Math.ceil(from / HOUR) * HOUR; t <= until; t += HOUR) {
    if (new Date(t).getHours() % every || place(t) < 4 || place(t) > 96) continue
    const s = el('span', { textContent: hourOnly.format(t) }); s.style.left = place(t) + '%'; ticks.append(s)
  }
  function drawNight() {                         // the rail is darkest when the sky at the middle of the map is
    const { lng, lat } = map.getCenter(), stops = []
    for (let t = from; t <= until; t += HOUR / 4) {
      const d = Math.min(1, Math.max(0, -sunHeight(t, lng, lat) / 18))
      stops.push(`rgb(${[96, 116, 146].map((c, k) => Math.round(c + ([13, 17, 28][k] - c) * d))}) ${place(t).toFixed(1)}%`)
    }
    sky.style.background = `linear-gradient(90deg,${stops})`
  }
  drawNight()
  let had = pictures.needed()
  map.on('moveend', () => {
    drawNight()
    label()
    const need = pictures.needed(), more = need.some((on, k) => on && !had[k])
    had = need
    if (!more) return                            // moving can bring the world or the US into view for the first time
    if (pictures.tint) pictures.loadClear().catch(failed)
    if (pictures.clouds) { ahead = false; loadAll().catch(failed); satellite() }
  })

  function label() {                             // where the picture on screen comes from
    const [, us] = pictures.needed(), { lng, lat } = map.getCenter(), [w, s, e, n] = info.bounds
    const k = us && lng > w && lng < e && lat > s && lat < n ? 1 : 0, real = pictures.clouds ? pictures.real(k, pictures.time) : 0      // for the middle of the map
    age.textContent = real === 1 ? 'Satellite' : real ? 'Satellite + forecast' : 'Forecast'
    age.title = real === 1 ? `Scanned at ${minutes.format(seen[k])}` : `${hourOnly.format(Date.parse((k ? info : world ?? info).run))} forecast`
  }
  // The closed button says what is on the map.
  const named = () => { brief.textContent = pictures.clouds ? 'Clouds, ' + minutes.format(Math.round(at / 3e5) * 3e5) : pictures.tint ? 'Cloudy tonight' : 'Clouds' }
  let asking = 0
  async function satellite(tries = 4) {          // the newest scan, looked for only while the clouds are on screen
    clearTimeout(asking)
    if (!pictures.clouds) return
    let wait = 5 * 60e3
    if (!document.hidden) try {
      const s = await fetch(base + 'satellite.json').then(r => r.ok ? r.json() : {})
      const need = pictures.needed(), news = [s.world, s.file && s].map((scan, k) => need[k] && scan && Date.parse(scan.time) !== seen[k] ? scan : null)
      for (const k of [0, 1]) if (news[k]) { await pictures.loadScan(k, news[k]); seen[k] = Date.parse(news[k].time) }
      if (news[0] || news[1]) {
        if (!moved && !playing) show(Math.max(from, Math.min(Date.now(), until))); else label()
      }
      if (s.due && tries > 1) wait = 12e3        // a newer one is being made
    } catch (e) { console.warn(e) }              // without it the forecast is shown
    clearTimeout(asking)
    asking = setTimeout(satellite, wait, wait < 6e4 ? tries - 1 : 4)
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) satellite() })

  let written = 0
  function show(t) {
    at = t
    pictures.time = (t - from) / HOUR
    slider.value = (t - from) / 6e4
    map.triggerRepaint()
    const round = Math.round(t / 3e5) * 3e5
    if (round === written) return                // while playing, the text changes far less often than the picture
    written = round
    const text = clock.format(round)
    time.replaceChildren(text, el('small', { textContent: ' ' + zone }))
    named()
    slider.ariaValueText = `${text} ${zone}`
    label()
  }
  const failed = () => { setPlaying(false); notice('The cloud pictures did not load. Check your connection and try again.') }
  let ahead = false
  async function loadAll() {                     // the hour on screen first, then those after it, six at a time
    await pictures.load(pictures.time)
    if (ahead) return
    ahead = true
    const n = info.hours.length - 1, first = Math.floor(pictures.time)
    let next = 0
    const some = async () => { while (ahead && next < n) await pictures.load((first + next++) % n) }
    try { await Promise.all(Array.from({ length: 6 }, some)) } catch (e) { ahead = false; throw e }
  }
  let run = 0
  function frame(stamp, mine) {
    if (!playing || mine !== run) return
    const dt = Math.min(100, stamp - previous)
    previous = stamp
    let next = at + dt / 1000 * SPEED * HOUR
    if (next >= until) next = from
    if (pictures.ready((next - from) / HOUR)) show(next)      // else it waits for the next hour to arrive
    requestAnimationFrame(t => frame(t, mine))
  }
  function setPlaying(on) {
    playing = on
    play.classList.toggle('playing', on); play.ariaLabel = on ? 'Pause' : 'Play'
    remember()
    const mine = ++run
    if (!on) return
    loadAll().catch(failed)
    pictures.prepare(pictures.time).then(() => { previous = performance.now(); requestAnimationFrame(t => frame(t, mine)) }, failed)
  }
  function remember() {                          // the time is kept only once someone has chosen one, and not while it is running
    save('sky', pictures.clouds ? 'clouds' : pictures.tint ? 'tonight' : '')
    if (!playing) save('time', pictures.clouds && moved ? new Date(Math.round(at / 3e5) * 3e5).toISOString().slice(0, 16) + 'Z' : '')
  }
  function toggle(b, name, on) {
    b.ariaPressed = String(on)
    pictures[name] = on ? 1 : 0
    opener.classList.toggle('on', pictures.clouds + pictures.tint > 0)
    box.classList.toggle('bare', !pictures.clouds && !pictures.tint)
    named()
    label()
    remember()
    map.triggerRepaint()
  }
  // Only one of the two is on at a time, because both are drawn as cloud.
  const setClouds = on => { if (on && pictures.tint) setClear(false); toggle(cloudsButton, 'clouds', on); scrubber.hidden = !on; if (on) { loadAll().catch(failed); satellite() } else setPlaying(false) }
  const setClear = on => { if (on && pictures.clouds) setClouds(false); toggle(clearButton, 'tint', on); key.hidden = !on; if (on) pictures.loadClear().catch(failed) }
  cloudsButton.onclick = () => setClouds(cloudsButton.ariaPressed !== 'true')
  clearButton.onclick = () => setClear(clearButton.ariaPressed !== 'true')
  play.onclick = () => { moved = true; setPlaying(!playing) }
  slider.oninput = () => { moved = true; if (playing) setPlaying(false); show(from + slider.value * 6e4) }
  slider.onchange = remember
  function restore() {                           // a time that this forecast does not cover becomes the present
    const chosen = read('sky'), t = Date.parse(read('time')), menu = read('menu') === 'open'
    setPlaying(false)
    moved = t >= from && t <= until
    show(moved ? t : Math.max(from, Math.min(Date.now(), until)))
    setClouds(chosen === 'clouds')
    setClear(chosen === 'tonight')
    opened ||= Boolean(chosen) || menu
    expand(menu, false)
  }
  restore()
  return { setClouds, setClear, show, restore, info }
}
