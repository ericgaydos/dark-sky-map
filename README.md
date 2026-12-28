# Dark sky map

A worldwide map of how dark the night sky is. Search for a place, or pick any point, to read its sky brightness.
The colours and the main value are the average over the whole visible sky. The value straight overhead is shown under it.
It is a static page with no build step and no keys. GitHub Pages serves it from the top level of the `main` branch.

Live at https://ericgaydos.github.io/dark-sky-map/

| Path | What it is |
|---|---|
| `index.html`, `style.css`, `*.js` | The site. `sky.js` reads and colours the data, `basemap.js` is the map style, `search.js` is the search box, `towns.js` and `match.js` find towns for it, `app.js` joins them. |
| `weather.js`, `weather.css` | Tonight's clouds with a time scrubber, and the overlay of places that may cloud over tonight. See below. |
| `spot.js` | The line about tonight's clear hours for a picked spot. See below. |
| `weather-service/` | The Netlify service that keeps the forecast pictures current. |
| `navigator/` | The [navigator](https://ericgaydos.github.io/dark-sky-map/navigator/): an arrow and distance to the nearest dark sky. See below. |
| `data/navigator.bin` | Where the arrow may point, made by `tools/make_navigator.py`. |
| `data/sky.pmtiles` | Brightness straight overhead, read only for a picked spot. Made from `skybright.bin` by `tools/make_tiles.py`. |
| `data/allsky.pmtiles` | Whole-sky average, made the same way from `allsky.bin`. |
| `data/places.txt` | About 135,000 towns for instant search, made by `tools/make_places.cjs`. |
| `vendor/` | MapLibre GL JS 6.23.1 and PMTiles 4.5.0, unchanged apart from removed source map links. |

## Run it locally

Any static server that supports range requests works, such as `npx http-server .`. Python's `http.server` does not.

## Tonight's weather

The small service in `weather-service/` runs on Netlify. Every ten minutes it looks for newer cloud forecasts, turns them into pictures for the
next 24 hours, stores those in Netlify Blobs and serves them under `/weather/`. Making pictures does not need a new deploy. Without them, or
once the forecast has run out, the page simply shows no weather controls. There are two sets, and the page loads only what is in view:

- **The world:** the average of two global models, the American GFS and the European ECMWF, on a grid of about 28 km. New runs come out four
  times a day. The ECMWF forecast has a step of three hours, and its clouds are moved along in between.
- **The continental US:** NOAA's National Blend of Models, about 2.5 km and new every hour. It is drawn in place of the world forecast and
  fades into it over a few degrees at its edges.

Against the cloud masks of the GOES-19 and Himawari-9 satellites (12 nights through 2026, night hours, land only) the average of the two global
models was right about 79% of the time on whether a place was cloudy, GFS alone 76% and ECMWF alone 79%, and the average had the smallest error.

While somebody has the clouds open, the service also makes pictures from satellites. The slider starts with those and hands over to the forecast.

- **US:** the newest GOES-19 scan, one every five minutes. It gives way between a quarter of an hour and two hours after the scan. On 12
  December nights it beat the forecast only for about that long. The satellite can mistake a shoreline for thin cloud.
- **The world:** NOAA's hourly mosaic of cloud temperatures (GMGSI), which comes out about 40 minutes late. Cloud shows by being colder than the
  ground. Low cloud is nearly as warm as the ground, so it is filled in from the forecast. Towards the poles, past about 60 to 72 degrees, the
  picture is forecast only.

The forecast has one picture an hour. Between hours, `weather.js` moves the clouds along an estimated drift, so the positions in between
are a smooth guess, not extra forecast detail.

"Cloudy tonight" shades the places that may cloud over and leaves unmarked those with at least a 70% chance of staying clear for 90% or more of
the dark hours, sun at least 18 degrees below the horizon. Each place uses its own night: the one going on there now, or the next one when
less than one to three hours are left. Where it never gets fully dark, the darkest hours count. The chance comes from the average and the highest
cloud forecast of the night. On nights left out of the fits:

- **US** (28 nights, forecast made at 22 UTC): 88% of the unmarked area did stay clear, and under 2% was cloudy for more than half the night.
- **Elsewhere** (12 nights, land in the Americas, eastern Asia and Australia, forecasts 4 to 22 hours ahead): 82% to 86% stayed clear, and 2% to 5%
  was cloudy for more than half the night. Europe, Africa and western Asia have not been checked.

The edge of the shading fades out between a 60% and an 80% chance, and the shading is denser where more cloud is forecast through the night. Only
one of the two pictures is on at a time, because both are drawn as cloud.

## The navigator

A place counts as a dark sky when its whole-sky score is 21.7 or darker, both at the spot and averaged over the circle of
3 km radius around it. The model already spreads light smoothly, so single-cell dark spots hardly occur. The average
mostly keeps the arrow off slivers and off the very edge of a dark area. In a trial on 120 large towns in each of five regions,
3 km moved the answer 1 to 3 km further on average. A 10 km radius started to drop real dark areas, moving some answers by over 200 km.

The arrow only points at land within about 1 km of a public road and on the same road network as the start, unless there is
no such place. It starts by itself. An iPhone allows the compass only after a tap, and asks again once Safari has been closed, so there the
first tap anywhere asks for the compass and then the location. If location is already allowed, the arrow shows before the tap, with north at the top.

Distance and direction are along a straight line. Phones give magnetic headings, which `north.js` corrects
to true north. If the map changes, run `tools/make_navigator.py` again.

## What it sends to other services

- OpenFreeMap serves the OpenStreetMap roads and names, so it sees which part of the map is on screen.
- OpenStreetMap's Nominatim gets the search text, only when you ask it to search everywhere.
- Town suggestions, brightness readings and the navigator's search come from the site's own files. The navigator fetches only the parts near you, so
  GitHub could tell roughly which area you are in, but your position itself is not sent.

## The whole-sky score

Light at each point is summed over every source within 300 km, weighted by a published curve of how sky glow falls with
distance ([Duriscoe et al. 2018](https://repository.library.noaa.gov/view/noaa/21007)). One constant is fitted to the 24
all-sky measurements in that paper. Leaving out each site in turn, the typical miss is 0.09 mag on the map's scale,
using satellite data from the month of each measurement (2013 to 2017). The map itself uses 2024-25 data, in which
the same regions are about 20% brighter, so it reads about 0.2 mag brighter than those older measurements.

Both maps use the scale 22 minus 2.5 log10(1 + artificial / natural), so 22 is a natural sky in each. For the whole sky
this is a score for comparison, not a reading that a meter would give.

## Limits

- Both maps are for a clear night with no moon. The whole-sky score does not say which direction the glow is in.
- The whole-sky score ignores elevation, and hills that hide a town's glow. Its 24 test sites are all in the western US.
- It covers 75 N to 65 S in steps of about 0.9 km, using satellite data from July 2024 to June 2025.
- In towns it reads about 0.2 to 0.9 mag too dark. White LED light is underestimated.

## Credits

Clouds: NOAA, and ECMWF open data (CC BY 4.0, changed by averaging and redrawing). Light data: Earth Observation Group, Colorado School of Mines (VIIRS). Base map: OpenFreeMap, OpenMapTiles and
OpenStreetMap contributors (ODbL). Towns: GeoNames (CC BY 4.0). Elevation in the model: AWS Terrain Tiles.

## Links

The part of the address after `#` holds what is on screen, so a copied link opens the same view: `map` (zoom, latitude, longitude), `p` and
`name` (the picked spot), `sky=clouds` or `sky=tonight`, `time` (UTC, once someone has moved the slider) and `menu=open`. A
time that the current forecast does not cover opens at the present.

## Tonight's clear hours for a spot

When a spot is picked, the panel asks the service for `spot.json`, which reads the hourly cloud forecast there for the night going on or, by day
and in the last hour of a night, for the next one. Times are the spot's own, to the nearest half hour. It says "all night" by the same rule
that leaves a place unmarked in "Cloudy
tonight". Otherwise it gives the spells of an hour or more with at most 25% cloud forecast within about 40 km. On 12 nights through 2026 (land
only) the satellites found such hours clear 86% of the time in the US and 81% elsewhere. The spot is sent rounded to about 5 km.

## Publishing a change

Browsers keep the page's files for ten minutes. Raise the `?v=` number of a changed file wherever it is mentioned, in `index.html` and in `app.js`, so
that a reload gets the new one at once. The numbers for one file must be the same in both, or the browser fetches it twice.

After replacing `data/sky.pmtiles` or `data/allsky.pmtiles`, raise that file's number in `MAPS` at the top of `sky.js`, so that saved parts of the old file
are not mixed with the new one, and then raise the `?v=` number of `sky.js` as above.

## How it loads quickly

- `index.html` asks for every script and the first brightness tiles at once, before the map program has arrived. If MapLibre is updated,
  change the version in the address of its worker there too.
- Files from OpenFreeMap are not asked for ahead of time. Its Cloudflare guard refused most such requests in a test, and the map then had no
  names or roads.
- Each brightness tile is fetched under its own address (`allsky.pmtiles?`, the data number and the position), because browsers that cache fetch the parts of one
  address one after another. GitHub ignores what follows the question mark.
- The town list is read in a worker (`towns.js`, `match.js`), so opening the search box does not freeze a phone.
- The cloud controls appear without waiting for the map to finish. The cloud pictures are only fetched when they are turned on.
- Browsers that read AVIF first get a rough picture of every hour, all in one small file (`day.avif`, with the movements in `drift.avif`), so the
  slider and the play button work at once. The sharp pictures replace it as they arrive. Other browsers, or a forecast without these files,
  get the sharp WebP pictures only.
