// Small picture helpers. A picture is a Float32Array of rows with a width and a height.
export function blur(a, w, h, sigma) {
  const r = Math.round(4 * sigma), kernel = Float64Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)))
  const total = kernel.reduce((s, v) => s + v)
  for (let i = 0; i < kernel.length; i++) kernel[i] /= total
  const fold = (i, n) => { i = ((i % (2 * n)) + 2 * n) % (2 * n); return i < n ? i : 2 * n - 1 - i }       // mirror at the edges
  const pass = (src, n, m, step, next) => {      // n values a line, m lines
    const out = new Float32Array(src.length), line = new Float32Array(n + 2 * r)
    for (let y = 0; y < m; y++) {
      for (let x = -r; x < n + r; x++) line[x + r] = src[y * next + fold(x, n) * step]
      for (let x = 0; x < n; x++) { let s = 0; for (let k = 0; k <= 2 * r; k++) s += kernel[k] * line[x + k]; out[y * next + x * step] = s }
    }
    return out
  }
  return pass(pass(a, w, h, 1, w), h, w, w, 1)
}

/** Averages blocks of n by n points. */
export function shrink(a, w, h, n) {
  const W = Math.floor(w / n), H = Math.floor(h / n), out = new Float32Array(W * H)
  for (let y = 0; y < H * n; y++) for (let x = 0; x < W * n; x++) out[Math.floor(y / n) * W + Math.floor(x / n)] += a[y * w + x]
  for (let i = 0; i < out.length; i++) out[i] /= n * n
  return out
}

/** Value between points, held at the edges. */
export function sample(a, w, h, x, y) {
  x = x < 0 ? 0 : x > w - 1 ? w - 1 : x; y = y < 0 ? 0 : y > h - 1 ? h - 1 : y
  const i = x | 0, j = y | 0, I = i < w - 1 ? i + 1 : i, J = j < h - 1 ? j + 1 : j, f = x - i, g = y - j
  return (a[j * w + i] * (1 - f) + a[j * w + I] * f) * (1 - g) + (a[J * w + i] * (1 - f) + a[J * w + I] * f) * g
}

/** Movement from picture a to picture b (Lucas-Kanade, coarse to fine), as two pictures u and v in points. */
export function flow(a, b, w, h, { levels = 4, rounds = 3, window = 3, steady = 2e-4 } = {}) {
  let small = null
  if (levels > 1) small = flow(shrink(a, w, h, 2), shrink(b, w, h, 2), w >> 1, h >> 1, { levels: levels - 1, rounds, window, steady })
  const u = new Float32Array(w * h), v = new Float32Array(w * h)
  if (small) for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    u[i] = 2 * sample(small.u, w >> 1, h >> 1, (x - .5) / 2, (y - .5) / 2)
    v[i] = 2 * sample(small.v, w >> 1, h >> 1, (x - .5) / 2, (y - .5) / 2)
  }
  const smooth = f => blur(f, w, h, window)
  for (let round = 0; round < rounds; round++) {
    const xx = new Float32Array(w * h), xy = new Float32Array(w * h), yy = new Float32Array(w * h), xt = new Float32Array(w * h), yt = new Float32Array(w * h)
    const moved = new Float32Array(w * h)
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) moved[i] = sample(b, w, h, x + u[i], y + v[i])
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const l = x ? i - 1 : i, r = x < w - 1 ? i + 1 : i, t = y ? i - w : i, d = y < h - 1 ? i + w : i
      const gx = (a[r] - a[l] + moved[r] - moved[l]) / 4, gy = (a[d] - a[t] + moved[d] - moved[t]) / 4, e = moved[i] - a[i]
      xx[i] = gx * gx; xy[i] = gx * gy; yy[i] = gy * gy; xt[i] = gx * e; yt[i] = gy * e
    }
    const [A, B, C, D, E] = [xx, xy, yy, xt, yt].map(smooth)
    for (let i = 0; i < u.length; i++) {
      const p = A[i] + steady, q = C[i] + steady, det = p * q - B[i] * B[i]
      const du = -(q * D[i] - B[i] * E[i]) / det, dv = -(p * E[i] - B[i] * D[i]) / det, big = Math.max(1, Math.hypot(du, dv) / 2)
      u[i] += du / big; v[i] += dv / big
    }
  }
  return { u, v }
}
