// How far magnetic north is from true north: the World Magnetic Model 2025 (NOAA and BGS, public domain), good to 2030.
// Phones report magnetic headings, and the difference is over 10 degrees in much of North America.
// Coefficients in nT, then their yearly change, in the order (n, m) = 00, 10, 11, 20, 21, 22 ...
const G = [0,-29351.8,-1410.8,-2556.6,2951.1,1649.3,1361,-2404.1,1243.8,453.6,895,799.5,55.7,-281.1,12.1,-233.2,368.9,187.2,-138.7,-142,20.9,64.4,63.8,76.9,-115.7,-40.9,14.9,-60.7,79.5,-77,-8.8,59.3,15.8,2.5,-11.1,14.2,23.2,10.8,-17.5,2,-21.7,16.9,15,-16.8,.9,4.6,7.8,3,-.2,-2.5,-13.1,2.4,8.6,-8.7,-12.9,-1.3,-6.4,.2,2,-1,-.6,-.9,1.5,.9,-2.7,-3.9,2.9,-1.5,-2.5,2.4,-.6,-.1,-.6,-.1,1.1,-1,-.2,2.6,-2,-.2,.3,1.2,-1.3,.6,.6,.5,-.1,-.4,-.2,-1.3,-.7]
const H = [0,0,4545.4,0,-3133.6,-815.1,0,-56.6,237.5,-549.5,0,278.6,-133.9,212,-375.6,0,45.4,220.2,-122.9,43,106.1,0,-18.4,16.8,48.8,-59.8,10.9,72.7,0,-48.9,-14.4,-1,23.4,-7.4,-25.1,-2.3,0,7.1,-12.6,11.4,-9.7,12.7,.7,-5.2,3.9,0,-24.8,12.2,8.3,-3.3,-5.2,7.2,-.6,.8,10,0,3.3,0,2.4,5.3,-9.1,.4,-4.2,-3.8,.9,-9.1,0,0,2.9,-.6,.2,.5,-.3,-1.2,-1.7,-2.9,-1.8,-2.3,0,-1.3,.7,1,-1.4,0,.6,-.1,.8,.1,-1,.1,.2]
const DG = [0,12,9.7,-11.6,-5.2,-8,-1.3,-4.2,.4,-15.6,-1.6,-2.4,-6,5.6,-7,.6,1.4,0,.6,2.2,.9,-.2,-.4,.9,1.2,-.9,.3,.9,0,-.1,-.1,.5,-.1,-.8,-.8,.8,-.1,.2,0,.5,-.1,.3,.2,0,.2,0,-.1,.1,.3,-.3,0,.3,-.1,.1,-.1,.1,0,.1,.1,0,-.3,0,-.1,-.1,0,0,0,0,0,0,0,-.1,0,0,-.1,-.1,-.1,-.1,0,0,0,0,0,0,.1,0,0,0,-.1,0,-.1]
const DH = [0,0,-21.5,0,-27.7,-12.1,0,4,-.3,-4.1,0,-1.1,4.1,1.6,-4.4,0,-.5,2.2,.4,1.7,1.9,0,.3,-1.6,-.4,.9,.7,.9,0,.6,.5,-.8,0,-1,.6,-.2,0,-.2,.5,-.4,.4,-.5,-.6,.3,.2,0,-.3,.3,-.3,.3,.2,-.1,-.2,.4,.1,0,0,0,-.2,.1,-.1,.1,0,-.1,.2,0,0,0,.1,0,.1,0,0,.1,0,0,0,0,0,0,0,-.1,.1,0,0,0,0,0,0,0,-.1]

/** Degrees to add to a magnetic heading to get a true one, at sea level. */
export function declination(lat, lng, date = new Date()) {
  const years = Math.min(5, (date - Date.UTC(2025, 0, 1)) / 31557600000)
  const rad = Math.PI / 180, phi = lat * rad, lon = lng * rad
  // From the map's latitude to the angle and distance from the Earth's centre
  const e2 = .00669437999, N = 6378.137 / Math.sqrt(1 - e2 * Math.sin(phi) ** 2)
  const x = N * Math.cos(phi), z = N * (1 - e2) * Math.sin(phi), r = Math.hypot(x, z)
  const c = z / r, s = Math.max(x / r, 1e-9)
  const P = [[1]], D = [[0]]
  let north = 0, east = 0, down = 0
  for (let n = 1; n <= 12; n++) {
    P[n] = []; D[n] = []
    const k = (6371.2 / r) ** (n + 2)
    for (let m = 0; m <= n; m++) {
      if (m === n) {
        const f = n === 1 ? 1 : Math.sqrt((2 * n - 1) / (2 * n))
        P[n][n] = f * s * P[n - 1][n - 1]
        D[n][n] = f * (s * D[n - 1][n - 1] + c * P[n - 1][n - 1])
      } else {
        const a = 2 * n - 1, b = Math.sqrt((n - 1) ** 2 - m * m), q = Math.sqrt(n * n - m * m)
        P[n][m] = (a * c * P[n - 1][m] - (b && b * P[n - 2][m])) / q
        D[n][m] = (a * (c * D[n - 1][m] - s * P[n - 1][m]) - (b && b * D[n - 2][m])) / q
      }
      const i = n * (n + 1) / 2 + m, g = G[i] + years * DG[i], h = H[i] + years * DH[i]
      const cos = Math.cos(m * lon), sin = Math.sin(m * lon)
      north += k * (g * cos + h * sin) * D[n][m]
      east += k * m * (g * sin - h * cos) * P[n][m] / s
      down -= k * (n + 1) * (g * cos + h * sin) * P[n][m]
    }
  }
  const tilt = Math.asin(c) - phi
  return Math.atan2(east, north * Math.cos(tilt) - down * Math.sin(tilt)) / rad
}
