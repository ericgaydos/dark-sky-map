// Tonight's weather over the map: drifting clouds with a time scrubber, and where the night is forecast clear.
// The data comes from tools/make_weather.py.
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e }
const HOUR = 3600e3, SPEED = 1.1                 // forecast hours per second while playing
const KEEP = .25, GONE = 2                       // hours after a satellite scan until it starts to give way to the forecast, and has done so

// Lilac is the one soft hue the sky colours do not use, so it reads as weather and not as light pollution.
// It has no steps or outline: a forecast cannot say where the clear sky ends, so the colour fades out instead.
const LILAC = [196, 178, 206], CLOUD = [225, 230, 238]
const CLEAR_FROM = .1, CLEAR_TO = .95, CLEAR_MOST = .36              // share of the dark hours forecast clear, and the most opacity

const vec = c => `vec3(${c.map(v => (v / 255).toFixed(4))})`
const VERTEX = `#version 300 es
uniform mat4 matrix; uniform vec4 box; in vec2 corner; out vec2 at;
void main() { at = corner; gl_Position = matrix * vec4(mix(box.xy, box.zw, corner), 0., 1.); }`
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D before, after, drift, clear, scan; uniform vec2 size; uniform float t, clouds, tint, since, real; in vec2 at; out vec4 colour;
// Smooth cubic sampling, so the picture points do not show when zoomed in.
float soft(sampler2D s, vec2 uv) {
  vec2 p = uv * size - .5, i = floor(p), f = p - i, g = 1. - f;
  vec2 a = g * g * g / 6., b = 2. / 3. - .5 * f * f * (2. - f), c = 2. / 3. - .5 * g * g * (2. - g), d = f * f * f / 6.;
  vec2 m = a + b, n = c + d, u = (i - .5 + b / m) / size, v = (i + 1.5 + d / n) / size;
  return m.y * (m.x * texture(s, u).r + n.x * texture(s, vec2(v.x, u.y)).r)
       + n.y * (m.x * texture(s, vec2(u.x, v.y)).r + n.x * texture(s, v).r);
}
void main() {
  vec4 sum = vec4(0.);
  if (tint > 0.) {
    float a = ${CLEAR_MOST} * smoothstep(${CLEAR_FROM}, ${CLEAR_TO}, soft(clear, at)) * tint;
    sum = vec4(${vec(LILAC)} * a, a);
  }
  if (clouds > 0.) {
    vec2 move = (texture(drift, at).rg * 255. - 128.) / 4. / size;
    float c = mix(soft(before, at - t * move), soft(after, at + (1. - t) * move), t);
    if (real > 0.) c = mix(c, soft(scan, at - since * move), real);
    float a = .85 * c * clouds;
    sum = vec4(${vec(CLOUD)} * a, a) + sum * (1. - a);
  }
  vec2 rim = smoothstep(vec2(0.), vec2(.012), at) * smoothstep(vec2(0.), vec2(.012), 1. - at);
  colour = sum * rim.x * rim.y;
}`

/** A map layer that draws the two weather pictures. */
function layer(info, base) {
  const [west, south, east, north] = info.bounds
  const x = lng => (lng + 180) / 360, y = lat => .5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI)
  const key = i => info.hours[i].replace(/[-T]/g, '').slice(0, 10)
  let gl, map, program, quad, vao, where
  const textures = new Map()                     // file name to { texture, ready }
  let scan = null                                // the satellite picture on screen: { hour, picture }
  function picture(file, grey, folder = info.folder + '/') {
    let p = textures.get(file)
    if (p) return p
    p = { ready: null }
    p.ready = fetch(base + folder + file).then(r => { if (!r.ok) throw Error(file + ' ' + r.status); return r.blob() })
      .then(b => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })).then(image => {
        const texture = gl.createTexture()
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
        gl.texImage2D(gl.TEXTURE_2D, 0, grey ? gl.R8 : gl.RGBA, grey ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, image)
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
          gl.texParameteri(gl.TEXTURE_2D, k, v)
        image.close()
        p.texture = texture
        map.triggerRepaint()
      })
    p.ready.catch(() => textures.delete(file))   // allow a retry after a network failure
    textures.set(file, p)
    return p
  }
  const hour = i => picture(`cloud-${key(i)}.webp`, true)
  const step = i => picture(`drift-${key(i)}.png`, false)
  const last = info.hours.length - 1
  return {
    id: 'weather', type: 'custom', renderingMode: '2d', time: 0, clouds: 0, tint: 0,
    onAdd(m, context) {
      map = m; gl = context
      const shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s)); return s }
      program = gl.createProgram()
      gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT))
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
      where = Object.fromEntries(['matrix', 'box', 'size', 't', 'clouds', 'tint', 'before', 'after', 'drift', 'clear', 'scan', 'since', 'real'].map(n => [n, gl.getUniformLocation(program, n)]))
      vao = gl.createVertexArray(); quad = gl.createBuffer()
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, quad)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
      const corner = gl.getAttribLocation(program, 'corner')
      gl.enableVertexAttribArray(corner); gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
      gl.bindVertexArray(null)
    },
    /** Resolves when the pictures for an hour position are ready to draw. */
    load(time) { const i = Math.min(Math.floor(time), last - 1); return Promise.all([hour(i), hour(i + 1), step(i)].map(p => p.ready)) },
    /** Shows a satellite picture for the hours around its scan. */
    async loadScan({ time, file }) {
      const p = picture(file, true, '')
      await p.ready
      const old = scan
      scan = { hour: (Date.parse(time) - Date.parse(info.hours[0])) / HOUR, picture: p, file }
      if (old && old.file !== file) { gl.deleteTexture(old.picture.texture); textures.delete(old.file) }
      map.triggerRepaint()
    },
    /** How much of the picture at an hour position comes from the satellite, 0 to 1. */
    real(time) { return scan ? Math.min(1, Math.max(0, (scan.hour + GONE - time) / (GONE - KEEP))) : 0 },
    loadClear() { return picture('clear.webp', true).ready },
    render(_, args) {
      const i = Math.min(Math.floor(this.time), last - 1), a = hour, use = []
      let clouds = this.clouds, tint = this.tint
      if (clouds) {
        const set = [a(i), a(i + 1), step(i)]
        if (set.every(p => p.texture)) this.shown = { set, t: this.time - i, time: this.time }
        if (!this.shown) clouds = 0              // while loading, the last complete picture stays up
      }
      const clear = tint ? picture('clear.webp', true) : null
      if (!clear?.texture) tint = 0
      if (!clouds && !tint) return
      const any = clear?.texture || this.shown.set[0].texture
      const s = clouds ? this.shown.set.map(p => p.texture) : [any, any, any]
      const real = clouds ? this.real(this.shown.time) : 0
      use.push(s[0], s[1], s[2], clear?.texture || any, real ? scan.picture.texture : any)
      gl.useProgram(program); gl.bindVertexArray(vao)
      use.forEach((t, k) => { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t) })
      gl.uniform1i(where.before, 0); gl.uniform1i(where.after, 1); gl.uniform1i(where.drift, 2); gl.uniform1i(where.clear, 3); gl.uniform1i(where.scan, 4)
      gl.uniformMatrix4fv(where.matrix, false, args.defaultProjectionData.mainMatrix)
      gl.uniform4f(where.box, x(west), y(north), x(east), y(south))
      gl.uniform2f(where.size, ...info.size)
      gl.uniform1f(where.t, clouds ? this.shown.t : 0); gl.uniform1f(where.clouds, clouds); gl.uniform1f(where.tint, tint)
      gl.uniform1f(where.real, real); gl.uniform1f(where.since, real ? this.shown.time - scan.hour : 0)
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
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

/** Adds the weather controls to `box` and the weather layer under the map layer `below`. Does nothing without a current forecast. */
export async function setupWeather(map, box, { base, below, now = Date.now(), notice = () => {} }) {
  const info = await fetch(base + 'latest.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).catch(() => null)
  if (!info) return
  const from = Date.parse(info.hours[0]), until = Date.parse(info.hours.at(-1)), span = until - from
  if (now > until - HOUR) return                 // the forecast has run out: show no weather rather than old weather
  const pictures = layer(info, base)
  const add = () => map.addLayer(pictures, map.getLayer(below) ? below : undefined)
  if (map.isStyleLoaded()) add(); else await new Promise(done => map.once('load', () => { add(); done() }))

  const option = (id, text, note, colour) => {
    const b = el('button', { type: 'button', id, ariaPressed: 'false' }, el('i', {}), el('span', {}, text, el('small', { textContent: note })))
    b.firstChild.style.background = colour
    return b
  }
  const cloudsButton = option('clouds', 'Clouds', 'Satellite now, then the forecast', `rgb(${CLOUD})`)
  const clearButton = option('clear', 'Clear tonight', 'Where the night may be clear', `rgb(${LILAC})`)
  const key = el('div', { id: 'key', hidden: true }, el('i', {}), el('span', { textContent: 'Little of the night' }), el('span', { textContent: 'All night' }))
  key.firstChild.style.background = `linear-gradient(90deg, rgba(${LILAC},0), rgba(${LILAC},.8))`
  const menu = el('div', { id: 'weather-menu', hidden: true }, cloudsButton, clearButton, key)
  const opener = el('button', { type: 'button', id: 'weather-open', title: 'Weather tonight', ariaLabel: 'Weather tonight', ariaExpanded: 'false' })
  opener.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.75 5.75 0 0 0 6.6 9.6 4.5 4.5 0 0 0 7 18.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>'
  const corner = el('div', { id: 'weather-corner', className: 'maplibregl-ctrl maplibregl-ctrl-group' }, opener, menu)
  map.addControl({ onAdd: () => corner, onRemove: () => corner.remove() }, 'top-right')
  const openMenu = on => { menu.hidden = !on; opener.ariaExpanded = String(on) }
  opener.onclick = () => openMenu(menu.hidden)
  document.addEventListener('pointerdown', e => {                     // a tap elsewhere closes the menu, and does not also pick a spot
    if (menu.hidden || corner.contains(e.target)) return
    openMenu(false)
    if (!map.getCanvasContainer().contains(e.target)) return
    const swallow = c => c.stopPropagation()
    document.addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => document.removeEventListener('click', swallow, true), 700)
  }, true)
  corner.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { openMenu(false); opener.focus() } })

  const play = el('button', { type: 'button', id: 'play', ariaLabel: 'Play' })
  const time = el('output', { id: 'time' }), age = el('small', { id: 'age' })
  const slider = el('input', { type: 'range', id: 'scrub', min: 0, max: span / 6e4, step: 5, ariaLabel: 'Forecast time' })
  const sky = el('div', { id: 'night', ariaHidden: 'true' })
  box.replaceChildren(play, el('div', { id: 'rail' }, sky, slider), el('div', { id: 'when' }, time, age))

  let at = Math.max(from, Math.min(now, until)), playing = false, previous = 0, moved = false, seen = null
  const place = t => (t - from) / span * 100
  function drawNight() {                         // the rail is darkest when the sky at the middle of the map is
    const { lng, lat } = map.getCenter(), stops = []
    for (let t = from; t <= until; t += HOUR / 4) {
      const d = Math.min(1, Math.max(0, -sunHeight(t, lng, lat) / 18))
      stops.push(`rgb(${[96, 116, 146].map((c, k) => Math.round(c + ([13, 17, 28][k] - c) * d))}) ${place(t).toFixed(1)}%`)
    }
    sky.style.background = `linear-gradient(90deg,${stops})`
  }
  drawNight()
  map.on('moveend', drawNight)

  function label() {                             // where the picture on screen comes from
    const real = pictures.clouds ? pictures.real(pictures.time) : 0
    age.textContent = real === 1 ? 'Satellite' : real ? 'Changing over' : 'Forecast'
    age.title = real === 1 ? `Scanned at ${minutes.format(seen)}` : `${hourOnly.format(Date.parse(info.run))} forecast`
  }
  let asking = 0
  async function satellite(tries = 4) {          // the newest scan, looked for only while the clouds are on screen
    clearTimeout(asking)
    if (!pictures.clouds) return
    let wait = 5 * 60e3
    if (!document.hidden) try {
      const s = await fetch(base + 'satellite.json').then(r => r.ok ? r.json() : {})
      if (s.file && Date.parse(s.time) !== seen) {
        await pictures.loadScan(s)
        seen = Date.parse(s.time)
        if (!moved && !playing) show(Math.max(from, Math.min(Date.now(), until))); else label()
      }
      if (s.due && tries > 1) wait = 12e3        // a newer one is being made
    } catch (e) { console.warn(e) }              // without it the forecast is shown
    clearTimeout(asking)
    asking = setTimeout(satellite, wait, wait < 6e4 ? tries - 1 : 4)
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) satellite() })

  function show(t) {
    at = t
    pictures.time = (t - from) / HOUR
    slider.value = (t - from) / 6e4
    const round = Math.round(t / 3e5) * 3e5, text = clock.format(round)
    time.textContent = minutes.format(round)
    time.title = `${text} ${zone}`
    slider.ariaValueText = `${text} ${zone}`
    label()
    map.triggerRepaint()
  }
  const failed = () => { setPlaying(false); notice('The cloud pictures did not load. Check your connection and try again.') }
  let ahead = false
  async function loadAll() {                     // the hour on screen first, then the rest in order
    await pictures.load(pictures.time)
    if (ahead) return
    ahead = true
    try { for (let i = 0; i < info.hours.length - 1; i++) await pictures.load(i) } catch (e) { ahead = false; throw e }
  }
  function frame(stamp) {
    if (!playing) return
    const dt = Math.min(100, stamp - previous)
    previous = stamp
    const next = at + dt / 1000 * SPEED * HOUR
    show(next >= until ? from : next)
    requestAnimationFrame(frame)
  }
  function setPlaying(on) {
    playing = on
    play.classList.toggle('playing', on); play.ariaLabel = on ? 'Pause' : 'Play'
    if (on) loadAll().then(() => { previous = performance.now(); requestAnimationFrame(frame) }, failed)
  }
  function toggle(b, name, on) {
    b.ariaPressed = String(on)
    pictures[name] = on ? 1 : 0
    opener.classList.toggle('on', pictures.clouds + pictures.tint > 0)
    label()
    map.triggerRepaint()
  }
  const setClouds = on => { toggle(cloudsButton, 'clouds', on); box.hidden = !on; if (on) { loadAll().catch(failed); satellite() } else setPlaying(false) }
  const setClear = on => { toggle(clearButton, 'tint', on); key.hidden = !on; if (on) pictures.loadClear().catch(failed) }
  cloudsButton.onclick = () => setClouds(cloudsButton.ariaPressed !== 'true')
  clearButton.onclick = () => setClear(clearButton.ariaPressed !== 'true')
  play.onclick = () => { moved = true; setPlaying(!playing) }
  slider.oninput = () => { moved = true; if (playing) setPlaying(false); show(from + slider.value * 6e4) }
  show(at)
  return { setClouds, setClear, show, info }
}
