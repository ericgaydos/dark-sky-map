"""Turn skybright.bin into web map tiles: python make_tiles.py skybright.bin ../docs/data/sky.pmtiles

Each tile is 512 x 512 bytes, one brightness value per pixel in the same scale as the .bin file
(0 is no data, otherwise 16.00 + (v - 1) * 0.025 mag/arcsec2), stored as the difference from the pixel
to its left and gzipped. Zoom 7 is finer than the map itself, so nothing is lost. Lower zooms are averages.
"""
import gzip, struct, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer

Z, T = 7, 512

def main(src, dst):
    magic, version, B, per_deg, H, W, north, west, year = struct.unpack('<4sHHIIIiiI', open(src, 'rb').read(32))
    assert magic == b'DSKY' and version == 1
    north, west = north / 1e6, west / 1e6
    blocks = np.memmap(src, np.uint8, 'r', 64 + (H // B) * (W // B), (H // B, W // B, B, B))
    n = T << Z
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (np.arange(n) + .5) / n))))
    lon = (np.arange(n) + .5) / n * 360 - 180
    row = np.floor((north - lat) * per_deg).astype(int)
    col = np.floor((lon - west) * per_deg).astype(int) % W
    level = np.zeros((n, n), np.uint8)
    for b in range(H // B):                       # one band of map blocks at a time
        out = np.nonzero(row // B == b)[0]
        if len(out):
            band = blocks[b].transpose(1, 0, 2).reshape(B, W)
            level[out] = band[row[out] - b * B][:, col]
    tiles = {}
    def encode(a):
        d = a.copy(); d[:, 1:] -= a[:, :-1]
        return gzip.compress(d.tobytes(), 9, mtime=0)
    with ThreadPoolExecutor() as pool:
        for z in range(Z, -1, -1):
            jobs = {}
            for y in range(1 << z):
                for x in range(1 << z):
                    a = level[y * T:y * T + T, x * T:x * T + T]
                    if a.any(): jobs[zxy_to_tileid(z, x, y)] = pool.submit(encode, a)
            tiles.update({k: j.result() for k, j in jobs.items()})
            print('zoom', z, len(jobs), 'tiles', flush=True)
            if z:                                 # average 2 x 2, leaving out cells with no data
                m = n >> (Z - z); half = np.zeros((m // 2, m // 2), np.uint8)
                for r in range(0, m, T):
                    a = level[r:r + T].reshape(T // 2, 2, m // 2, 2)
                    s = a.sum((1, 3), dtype=np.uint16); c = (a > 0).sum((1, 3), dtype=np.uint16)
                    half[r // 2:(r + T) // 2] = np.where(c, (s + c // 2) // np.maximum(c, 1), 0)
                level = half
    with open(dst, 'wb') as f:
        w = Writer(f)
        for k in sorted(tiles): w.write_tile(k, tiles[k])
        w.finalize({'tile_type': TileType.UNKNOWN, 'tile_compression': Compression.GZIP, 'min_zoom': 0, 'max_zoom': Z,
                    'min_lon_e7': -1800000000, 'max_lon_e7': 1800000000, 'min_lat_e7': -650000000, 'max_lat_e7': 750000000,
                    'center_zoom': 2, 'center_lon_e7': 0, 'center_lat_e7': 200000000}, {'name': 'Night sky brightness', 'year': year})

if __name__ == '__main__':
    main(*sys.argv[1:])
