# Dark sky map

A worldwide map of how dark the night sky is. Search for a place, or pick any point, to read its sky brightness.
It is a static page with no build step and no keys. GitHub Pages serves it from the top level of the `main` branch.

Live at https://ericgaydos.github.io/dark-sky-map/

| Path | What it is |
|---|---|
| `index.html`, `style.css`, `*.js` | The site. `sky.js` reads and colours the data, `basemap.js` is the map style, `search.js` is the search box, `app.js` joins them. |
| `data/sky.pmtiles` | Sky brightness tiles, made from `skybright.bin` by `tools/make_tiles.py`. |
| `data/places.txt` | About 135,000 towns for instant search, made by `tools/make_places.cjs`. |
| `vendor/` | MapLibre GL JS 6.23.1 and PMTiles 4.5.0, unchanged apart from removed source map links. |

## Run it locally

Any static server that supports range requests works, such as `npx http-server .`. Python's `http.server` does not.

## What it sends to other services

- OpenFreeMap serves the OpenStreetMap roads and names, so it sees which part of the map is on screen.
- OpenStreetMap's Nominatim gets the search text, only when you ask it to search everywhere.
- Town suggestions and brightness readings come from the site's own files.

## Limits

- The model covers the sky straight overhead on a clear night with no moon. A city can still glow on the horizon.
- It covers 75 N to 65 S in steps of about 0.9 km, using satellite data from July 2024 to June 2025.
- In towns it reads about 0.2 to 0.9 mag too dark. White LED light is underestimated.

## Credits

Light data: Earth Observation Group, Colorado School of Mines (VIIRS). Base map: OpenFreeMap, OpenMapTiles and
OpenStreetMap contributors (ODbL). Towns: GeoNames (CC BY 4.0). Elevation in the model: AWS Terrain Tiles.
