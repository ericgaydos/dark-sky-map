"""Fetch tonight's cloud forecast and write what weather.js shows: python make_weather.py ../weather

Source: sky cover from NOAA's National Blend of Models, hourly on a 2.5 km grid over the continental US, read from
the public bucket noaa-nbm-grib2-pds. Only the sky cover field is fetched, about 1.4 MB per forecast hour.
Needs numpy, scipy, rasterio, pyproj, pillow and opencv-python-headless.

Pictures are in the Web Mercator projection, so the map can draw them without reshaping:
  <run>/cloud-<hour>.webp  grey level = cloud cover, 0 to 100 percent
  <run>/drift-<hour>.png   how far cloud moves from this hour to the next: red = east, green = south, 128 = none,
                           in steps of a quarter picture point. The page uses it to move clouds between hours.
  <run>/tonight.webp       grey level = how strongly to shade a place, 0 where the night is likely to stay clear
  latest.json              names the current run; written last, so a page never sees half a run
"""
import datetime as dt, json, re, shutil, sys, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import cv2, numpy as np, pyproj
from PIL import Image
from rasterio.io import MemoryFile
from scipy.ndimage import gaussian_filter, map_coordinates

BUCKET = 'https://noaa-nbm-grib2-pds.s3.amazonaws.com'
WEST, EAST, SOUTH, NORTH = -125.5, -66, 24, 50
STEP = .03                                                     # degrees of longitude per picture point
DARK = -18                                                     # an hour is dark with the sun at or below this height
DRIFT = 16                                                     # picture points per point of the drift pictures
GRID = '+proj=lcc +lat_0=25 +lon_0=-95 +lat_1=25 +lat_2=25 +R=6371200 +units=m'
LEFT, TOP, CELL = -3272421.46, 3790842.11, 2539.7              # corner and cell size of the forecast grid, metres
UTC = dt.timezone.utc

def get(url, span=None):
    req = urllib.request.Request(url, headers={'Range': 'bytes=%s-%s' % span} if span else {})
    for attempt in range(4):
        try: return urllib.request.urlopen(req, timeout=60).read()
        except urllib.error.HTTPError as e:
            if e.code == 404 or attempt == 3: raise
        except OSError:
            if attempt == 3: raise

def file_url(run, hour): return f'{BUCKET}/blend.{run:%Y%m%d}/{run:%H}/core/blend.t{run:%H}z.core.f{hour:03d}.co.grib2'

def sky_cover(run, hour):
    """Percent cloud on the forecast grid, `hour` hours after the run."""
    url = file_url(run, hour)
    lines = get(url + '.idx').decode().strip().split('\n')
    i = next(i for i, l in enumerate(lines) if re.search(r':TCDC:surface:[^:]*fcst:$', l))
    end = int(lines[i + 1].split(':')[1]) - 1 if i + 1 < len(lines) else ''
    with MemoryFile(get(url, (int(lines[i].split(':')[1]), end)), ext='.grib2') as m, m.open() as d:
        assert d.shape == (1597, 2345), d.shape
        return d.read(1).astype(np.float32)

def newest_run(now, last_hour):
    """The newest run whose forecast for last_hour is already published."""
    for back in range(12):
        run = (now - dt.timedelta(hours=back)).replace(minute=0, second=0, microsecond=0)
        need = int((last_hour - run).total_seconds() // 3600)
        if need > 36: break                                    # past 36 hours the forecast is not hourly in every run
        try: get(file_url(run, need) + '.idx'); return run
        except urllib.error.HTTPError: pass
    raise SystemExit('no complete forecast run found')

def sun_height(t, lat, lon):
    n = (t - dt.datetime(2000, 1, 1, 12, tzinfo=UTC)).total_seconds() / 86400
    g, l = np.radians(357.528 + .9856003 * n), 280.46 + .9856474 * n
    l = np.radians(l + 1.915 * np.sin(g) + .02 * np.sin(2 * g))
    e = np.radians(23.439)
    ra, dec = np.arctan2(np.cos(e) * np.sin(l), np.cos(l)), np.arcsin(np.sin(e) * np.sin(l))
    h = np.radians((18.697374558 + 24.06570982441908 * n) % 24 * 15 + lon) - ra
    p = np.radians(lat)
    return np.degrees(np.arcsin(np.sin(p) * np.sin(dec) + np.cos(p) * np.cos(dec) * np.cos(h)))

def sampler(lat, lon):
    x, y = pyproj.Transformer.from_crs(4326, GRID, always_xy=True).transform(lon, lat)
    at = [(TOP - y) / CELL - .5, (x - LEFT) / CELL - .5]
    # The forecast grid is curved, so the picture's corners reach past it. Fade to nothing there.
    rim = np.minimum(np.minimum(at[0], 1596 - at[0]), np.minimum(at[1], 2344 - at[1]))
    inside = np.clip(rim / 20, 0, 1)
    return lambda field: map_coordinates(field, at, order=1, mode='nearest'), inside

def drift(a, b):
    """Movement of the cloud pattern between two hours, in picture points, smoothed to the scale of weather systems."""
    f = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM).calc(a, b, None)
    busy = gaussian_filter(np.hypot(*np.gradient(gaussian_filter(a.astype(np.float32), 2))), 12) + .02
    f = np.stack([gaussian_filter(f[..., k] * busy, 20) / gaussian_filter(busy, 20) for k in (0, 1)], -1)
    h, w = a.shape
    return cv2.resize(f, (w // DRIFT, h // DRIFT), interpolation=cv2.INTER_AREA)

def main(out):
    out = Path(out)
    now = dt.datetime.now(UTC)
    first = now.replace(minute=0, second=0, microsecond=0)
    last = first.replace(hour=16)                              # 16 UTC is after sunrise everywhere on the map
    if last - first < dt.timedelta(hours=3): last += dt.timedelta(days=1)
    run = newest_run(now, last)
    first = max(first, run + dt.timedelta(hours=1))
    hours = [first + dt.timedelta(hours=k) for k in range(int((last - first).total_seconds() // 3600) + 1)]
    with ThreadPoolExecutor(12) as pool:
        fields = list(pool.map(lambda t: sky_cover(run, int((t - run).total_seconds() // 3600)), hours))

    w = round((EAST - WEST) / STEP)
    merc = lambda lat: np.arcsinh(np.tan(np.radians(lat)))
    h = round((merc(NORTH) - merc(SOUTH)) / np.radians(STEP))
    lat = np.degrees(np.arctan(np.sinh(merc(NORTH) - (np.arange(h) + .5) / h * (merc(NORTH) - merc(SOUTH)))))
    lon = WEST + (np.arange(w) + .5) * STEP
    LON, LAT = np.meshgrid(lon, lat)
    here, inside = sampler(LAT, LON)
    raw = np.stack([np.clip(here(f), 0, 100) for f in fields])
    cover = raw * inside

    name = f'{run:%Y%m%d%H}'
    folder = out / name
    folder.mkdir(parents=True, exist_ok=True)
    grey = np.rint(cover * 2.55).astype(np.uint8)
    for t, g in zip(hours, grey): Image.fromarray(g).convert('RGB').save(folder / f'cloud-{t:%Y%m%d%H}.webp', quality=72, method=6)
    for t, a, b in zip(hours, grey, grey[1:]):
        f = np.clip(np.rint(drift(a, b) * 4 + 128), 0, 255).astype(np.uint8)
        Image.fromarray(np.dstack([f, np.zeros(f.shape[:2], np.uint8)])).save(folder / f'drift-{t:%Y%m%d%H}.png')

    # Chance that at least 90% of the dark hours stay clear. See weather-service/lib/forecast.js, which does the same.
    dark = np.stack([sun_height(t, LAT, LON) <= DARK for t in hours])
    near = np.stack([gaussian_filter(c, 8.8) for c in raw])
    mean, most = (near * dark).sum(0) / np.maximum(dark.sum(0), 1), (near * dark).max(0)
    risk = 1 - dark.any(0) / (1 + np.exp(1.674 * np.log1p(mean) + 1.094 * np.log1p(most) - 8.061))
    s = np.clip((risk - .2) / .2, 0, 1)
    usual = (raw * dark).sum(0) / np.maximum(dark.sum(0), 1)    # the average cloud of the night gives the shading its shape
    shade = s * s * (3 - 2 * s) * (.4 + .6 * usual / 100)
    Image.fromarray(np.rint(shade * inside * 255).astype(np.uint8)).convert('RGB').save(folder / 'tonight.webp', quality=80, method=6)

    stamp = lambda t: f'{t:%Y-%m-%dT%H:%MZ}'
    text = json.dumps({'version': 3, 'run': stamp(run), 'made': stamp(now), 'folder': name, 'hours': [stamp(t) for t in hours],
        'bounds': [WEST, SOUTH, EAST, NORTH], 'size': [w, h],
        'sun_below': DARK}, indent=1)
    (out / 'latest.tmp').write_text(text)
    (out / 'latest.tmp').replace(out / 'latest.json')
    for old in out.iterdir():                                  # keep the previous runs for pages that are still open
        if re.fullmatch(r'\d{10}', old.name) and old.name < f'{run - dt.timedelta(hours=6):%Y%m%d%H}': shutil.rmtree(old)
    print(name, len(hours), 'hours,', round(sum(p.stat().st_size for p in folder.iterdir()) / 1e3), 'KB')

if __name__ == '__main__': main(sys.argv[1])
