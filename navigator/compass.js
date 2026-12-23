// The phone's compass: which way the top of the screen points, in degrees from magnetic north.
const RAD = Math.PI / 180, turn = d => (d % 360 + 360) % 360
const screenAngle = () => screen.orientation?.angle ?? window.orientation ?? 0

/** Heading from the angles Android reports. Uses the top edge and the back of the phone together, so it works flat or held up. */
export function headingFrom(alpha, beta, gamma, angle = 0) {
  const [ca, sa, cb, sb, cg, sg] = [alpha, beta, gamma].flatMap(d => [Math.cos(d * RAD), Math.sin(d * RAD)])
  const s = Math.sin(angle * RAD), c = Math.cos(angle * RAD)
  const right = [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg], top = [-cb * sa, ca * cb], back = [-ca * sg - cg * sa * sb, -sa * sg + ca * cg * sb]
  const [east, north] = [0, 1].map(i => top[i] * c + right[i] * s + back[i])
  return turn(Math.atan2(east, north) / RAD)
}

/**
 * Starts the compass and calls back with (heading, accuracy in degrees or null). Must be called from a tap: iPhones only ask then.
 * Resolves to false when the person refused.
 */
export async function startCompass(onHeading) {
  const E = window.DeviceOrientationEvent
  if (!E) return true
  if (E.requestPermission && await E.requestPermission().catch(() => 'denied') !== 'granted') return false
  const listen = e => {
    if (typeof e.webkitCompassHeading === 'number') {
      if (e.webkitCompassAccuracy >= 0) onHeading(turn(e.webkitCompassHeading + screenAngle()), e.webkitCompassAccuracy)
    } else if (e.absolute && e.alpha !== null) onHeading(headingFrom(e.alpha, e.beta, e.gamma, screenAngle()), null)
  }
  addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', listen)
  return true
}
