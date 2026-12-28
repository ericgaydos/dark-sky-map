// Reads the kinds of GRIB2 message the forecasts use: one field on a Lambert or a latitude and longitude grid, packed with "complex
// packing and spatial differencing" (data representation template 5.3) or CCSDS compression (5.42). Returns rows from north to
// south, NaN where there is no value.
class Bits {
  constructor(bytes, at) { this.b = bytes; this.at = at; this.have = 0; this.held = 0 }
  read(n) {                                      // n is at most 24
    while (this.have < n) { this.held = (this.held << 8 | this.b[this.at++]) >>> 0; this.have += 8 }
    this.have -= n
    const v = this.held >>> this.have
    this.held &= (1 << this.have) - 1
    return v
  }
  unary() { let n = 0; while (!this.read(1)) n++; return n }
  align() { this.have = 0; this.held = 0 }
}

/** CCSDS 121.0 lossless decompression of `count` whole numbers of n bits, in blocks of `size` and runs of `rsi` blocks. */
function ccsds(bytes, at, count, n, size, rsi) {
  const bits = new Bits(bytes, at), idBits = n > 16 ? 5 : n > 8 ? 4 : 3, raw = 2 ** idBits - 1
  const top = 2 ** n - 1, half = 2 ** (n - 1), out = new Float64Array(count), d = new Float64Array(size)
  const word = k => k > 16 ? bits.read(k - 16) * 65536 + bits.read(16) : k ? bits.read(k) : 0
  let i = 0, x = 0
  const put = v => {                             // undoes the prediction from the value before
    if (i >= count) return
    const flip = x >= half ? top - x : x
    x = Math.ceil(v / 2) <= flip ? x + (v % 2 ? -(v + 1) / 2 : v / 2) : x >= half ? top - v : v
    out[i++] = x
  }
  while (i < count) for (let b = 0; b < rsi && i < count; b++) {
    const id = bits.read(idBits), pairs = id === 0 && bits.read(1), first = b === 0 ? 1 : 0
    if (first) { x = word(n); out[i++] = x }
    if (id === raw) for (let j = first; j < size; j++) put(word(n))
    else if (id) {
      for (let j = first; j < size; j++) d[j] = bits.unary() * 2 ** (id - 1)
      for (let j = first; j < size; j++) put(d[j] + word(id - 1))
    } else if (pairs) for (let j = first; j < size; j++) {
      const m = bits.unary(), s = Math.floor((Math.sqrt(8 * m + 1) - 1) / 2), second = m - s * (s + 1) / 2
      if (j % 2 === 0) { put(s - second); j++ }
      put(second)
    } else {
      let zero = bits.unary() + 1
      if (zero === 5) zero = Math.min(rsi - b, 64 - b % 64); else if (zero > 5) zero--
      for (let j = first; j < zero * size; j++) put(0)
      b += zero - 1
    }
  }
  return out
}

export function readField(bytes) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const signed = (at, n) => { let v = bytes[at] & 127; for (let k = 1; k < n; k++) v = v * 256 + bytes[at + k]; return bytes[at] & 128 ? -v : v }
  const at = {}
  if (d.getUint32(0) !== 0x47524942 || bytes[7] !== 2) throw Error('not a GRIB2 message')
  for (let p = 16; d.getUint32(p) !== 0x37373737; p += d.getUint32(p)) at[bytes[p + 4]] = p
  const g = at[3], r = at[5]
  const grid = d.getUint16(g + 12), packing = d.getUint16(r + 9)
  if ((grid !== 30 && grid !== 0) || (packing !== 3 && packing !== 42)) throw Error('unexpected GRIB2 templates')
  if (bytes[at[6] + 5] !== 255) throw Error('unexpected bitmap')
  const width = d.getUint32(g + 30), height = d.getUint32(g + 34), scan = bytes[g + (grid ? 64 : 71)]
  if (scan & 0xa0) throw Error('unexpected scan order')

  const base = d.getFloat32(r + 11), binary = 2 ** signed(r + 15, 2), decimal = 10 ** -signed(r + 17, 2)
  if (packing === 42) {
    if ((bytes[r + 21] & 0x3d) !== 12 || scan) throw Error('unexpected packing')
    const whole = ccsds(bytes, at[7] + 5, width * height, bytes[r + 19], bytes[r + 22], d.getUint16(r + 23))
    return { width, height, values: Float32Array.from(whole, v => (base + v * binary) * decimal) }
  }
  const refBits = bytes[r + 19], missing = bytes[r + 22]
  const groups = d.getUint32(r + 31), widthBase = bytes[r + 35], widthBits = bytes[r + 36]
  const lengthBase = d.getUint32(r + 37), lengthStep = bytes[r + 41], lastLength = d.getUint32(r + 42), lengthBits = bytes[r + 46]
  const order = bytes[r + 47], extra = bytes[r + 48]
  if (missing > 1 || order < 1 || order > 2) throw Error('unexpected packing')

  let p = at[7] + 5
  const first = []
  for (let k = 0; k < order; k++, p += extra) first.push(signed(p, extra))
  const least = signed(p, extra)
  const bits = new Bits(bytes, p + extra)
  const table = n => { const t = new Uint32Array(groups); if (n) for (let k = 0; k < groups; k++) t[k] = bits.read(n); bits.align(); return t }
  const refs = table(refBits), widths = table(widthBits), lengths = table(lengthBits)

  const out = new Float32Array(width * height)
  let i = 0, seen = 0, a = 0, b = 0              // a and b are the last two whole-number values
  for (let k = 0; k < groups; k++) {
    const w = widths[k] + widthBase, n = k === groups - 1 ? lastLength : lengths[k] * lengthStep + lengthBase
    const none = missing ? (w ? 2 ** w - 1 : 2 ** refBits - 1) : -1
    for (let j = 0; j < n; j++, i++) {
      const raw = w ? bits.read(w) : 0
      let v = NaN
      if ((w ? raw : refs[k]) !== none) {
        if (seen < order) v = first[seen]
        else v = raw + refs[k] + least + (order === 2 ? 2 * b - a : b)
        seen++; a = b; b = v
        v = (base + v * binary) * decimal
      }
      const row = Math.floor(i / width), col = i - row * width
      out[(scan & 64 ? height - 1 - row : row) * width + (scan & 16 && row & 1 ? width - 1 - col : col)] = v
    }
  }
  if (i !== out.length) throw Error(`read ${i} of ${out.length} values`)
  return { width, height, values: out }
}
