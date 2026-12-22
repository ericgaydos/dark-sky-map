# Dark sky map

A worldwide map of how dark the night sky is. Search for a place, or pick any point, to read its sky brightness,
both straight overhead and averaged over the whole visible sky.
It is a static page with no build step and no keys. GitHub Pages serves it from the top level of the `main` branch.

Live at https://ericgaydos.github.io/dark-sky-map/

| Path | What it is |
|---|---|
| `index.html`, `style.css`, `*.js` | The site. `sky.js` reads and colours the data, `basemap.js` is the map style, `search.js` is the search box, `app.js` joins them. |
| `data/sky.pmtiles` | Brightness straight overhead, made from `skybright.bin` by `tools/make_tiles.py`. |
| `data/allsky.pmtiles` | Whole-sky average, made the same way from `allsky.bin`. |
| `data/places.txt` | About 135,000 towns for instant search, made by `tools/make_places.cjs`. |
| `vendor/` | MapLibre GL JS 6.23.1 and PMTiles 4.5.0, unchanged apart from removed source map links. |

## Run it locally

Any static server that supports range requests works, such as `npx http-server .`. Python's `http.server` does not.

## What it sends to other services

- OpenFreeMap serves the OpenStreetMap roads and names, so it sees which part of the map is on screen.
- OpenStreetMap's Nominatim gets the search text, only when you ask it to search everywhere.
- Town suggestions and brightness readings come from the site's own files.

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

Light data: Earth Observation Group, Colorado School of Mines (VIIRS). Base map: OpenFreeMap, OpenMapTiles and
OpenStreetMap contributors (ODbL). Towns: GeoNames (CC BY 4.0). Elevation in the model: AWS Terrain Tiles.
