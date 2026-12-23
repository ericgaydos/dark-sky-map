"""Make the navigator's search file: python make_navigator.py allsky.bin darksky.bin landmass.bin ../data/navigator.bin

A spot counts as a dark sky when the whole-sky score is 21.7 or darker both at the spot and averaged over the
circle of 3 km radius around it (about 28 km2, 33 map cells). Light is averaged, not magnitudes.

The world is cut into 56 x 144 tiles of 2.5 degrees, so a page fetches only the few it needs. Little-endian:
  char[4] 'DNAV', u32 size of the index, the index (gzip), then every tile (gzip) in index order, row by row
  index:  for each tile, u32 size in bytes, u8 count, then the ids of the road networks that have a place to go
  tile:   50 x 50 bytes, which road network each 0.05 degree square is on (0 is none), then
          300 x 300 cells of 2 bits, four to a byte, first cell in the low bits, stored as the XOR with the row above
          bit 0: dark sky. bit 1: dark sky, on land and near a public road, so the arrow may point here.
The north edge is 75.002083 and the west edge -180.002083, with 120 cells per degree.
"""
import gzip, struct, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from scipy.signal import fftconvolve

LIMIT, RADIUS, CELL = 21.7, 3.0, 111.195 / 120        # mag/arcsec2, km, km
T = 300                                               # cells along the side of a tile

def load(path):
    head = open(path, 'rb').read(32)
    magic, version, B, per_deg, H, W, north, west, year = struct.unpack('<4sHHIIIiiI', head)
    assert magic == b'DSKY' and version == 1
    cells = np.memmap(path, np.uint8, 'r', 64 + (H // B) * (W // B), (H // B, W // B, B, B))
    return cells, (B, per_deg, H, W, north / 1e6, west / 1e6)

def rows(cells, r0, r1):
    """Map rows r0 to r1 as a plain picture."""
    B = cells.shape[2]; b0, b1 = r0 // B, -(-r1 // B)
    return cells[b0:b1].transpose(0, 2, 1, 3).reshape((b1 - b0) * B, -1)[r0 - b0 * B:r1 - b0 * B]

def main(allsky, darksky, landmass, dst):
    whole, grid = load(allsky); road, g2 = load(darksky); land, g3 = load(landmass)
    B, per_deg, H, W, north, west = grid
    assert g2 == grid and g3[2] * 6 == H and (per_deg, north, west) == (120, 75.002083, -180.002083)
    limit = round((LIMIT - 16) / .025) + 1
    light = np.r_[0, 10 ** ((22 - (16 + (np.arange(1, 256) - 1) * .025)) / 2.5)].astype(np.float32)   # natural sky = 1
    band = 120                                        # one degree of latitude shares a circle shape
    def work(r):
        cos = np.cos(np.radians(north - (r + band / 2) / per_deg))
        k, kx = int(RADIUS / CELL), int(RADIUS / CELL / cos)
        y, x = np.mgrid[-k:k + 1, -kx:kx + 1]
        disc = ((y * CELL) ** 2 + (x * CELL * cos) ** 2 <= RADIUS ** 2).astype(np.float32)
        lo, hi = max(0, r - k), min(H, r + band + k)
        a = rows(whole, lo, hi)
        wide = np.pad(light[a], ((0, 0), (kx, kx)), 'wrap')      # columns wrap at the date line
        total = fftconvolve(wide, disc, 'same')[r - lo:r - lo + band, kx:-kx]
        count = fftconvolve(np.ones((hi - lo, 2 * kx + 1), np.float32), disc, 'same')[r - lo:r - lo + band, kx:kx + 1]
        a = a[r - lo:r - lo + band]
        dark = (a >= limit) & (total / count <= 10 ** ((22 - LIMIT) / 2.5) * 1.0001)
        return dark | (dark & (rows(road, r, r + band) > 0)) << 1
    with ThreadPoolExecutor(4) as pool: cells = np.concatenate(list(pool.map(work, range(0, H, band)))).astype(np.uint8)
    print(f'dark {np.mean(cells & 1):.1%} of cells, {np.count_nonzero(cells & 2)} near roads')
    network = rows(land, 0, H // 6)
    packed = cells[:, ::4] | cells[:, 1::4] << 2 | cells[:, 2::4] << 4 | cells[:, 3::4] << 6
    def tile(rc):
        r, c = rc
        ids = network[r * 50:r * 50 + 50, c * 50:c * 50 + 50]
        go = cells[r * T:r * T + T, c * T:c * T + T] & 2
        used = np.unique(ids[go.reshape(50, 6, 50, 6).any((1, 3))])
        p = packed[r * T:r * T + T, c * T // 4:c * T // 4 + T // 4].copy()
        p[1:] ^= p[:-1].copy()
        z = gzip.compress(ids.tobytes() + p.tobytes(), 9, mtime=0)
        return struct.pack('<IB', len(z), len(used)) + used.tobytes(), z
    with ThreadPoolExecutor(4) as pool: tiles = list(pool.map(tile, np.ndindex(H // T, W // T)))
    index = gzip.compress(b''.join(t[0] for t in tiles), 9, mtime=0)
    with open(dst, 'wb') as f:
        f.write(b'DNAV' + struct.pack('<I', len(index)) + index)
        f.writelines(t[1] for t in tiles)
        print('index', len(index), 'bytes, file', f.tell(), 'bytes')

if __name__ == '__main__':
    main(*sys.argv[1:])
