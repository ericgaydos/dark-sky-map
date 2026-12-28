// Map style. The base map is OpenStreetMap data served by OpenFreeMap. Roads and names are drawn over the sky colours.
const HOST = 'https://tiles.openfreemap.org'
const name = ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']]
const by = (...stops) => ['interpolate', ['linear'], ['zoom'], ...stops]
const is = (...classes) => ['match', ['get', 'class'], classes, true, false]

const fill = (id, layer, color, extra = {}) => ({ id, type: 'fill', source: 'osm', 'source-layer': layer, paint: { 'fill-color': color, 'fill-antialias': false }, ...extra })
const line = (id, layer, color, width, extra = {}, paint = {}) => ({ id, type: 'line', source: 'osm', 'source-layer': layer,
  layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...paint }, ...extra })
const label = (id, layer, size, color, extra = {}, layout = {}) => ({ id, type: 'symbol', source: 'osm', 'source-layer': layer,
  layout: { 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': size, 'text-max-width': 8, ...layout },
  paint: { 'text-color': color, 'text-halo-color': 'rgba(8,10,16,.85)', 'text-halo-width': 1.3 }, ...extra })

const sky = { type: 'raster', tiles: ['sky://whole/{z}/{x}/{y}'], tileSize: 512, maxzoom: 7,
  attribution: 'Light: <a href="https://eogdata.mines.edu/products/vnl/">EOG VIIRS</a> 2024-25 | Towns: <a href="https://www.geonames.org/">GeoNames</a>' }

/** Where the map opens: the place in the address, or the United States. */
export function opening() {
  const [zoom, lat, lng] = location.hash.match(/[#&]map=([\d.]+)\/(-?[\d.]+)\/(-?[\d.]+)/)?.slice(1).map(Number) ?? [innerWidth < 640 ? 2.6 : 3.7, 39, -96]
  return { center: [lng, lat], zoom }
}

export const style = {
  version: 8,
  glyphs: `${HOST}/fonts/{fontstack}/{range}.pbf`,
  sources: {
    osm: { type: 'vector', url: `${HOST}/planet` },
    whole: sky
  },
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': '#151922' } },
    fill('water', 'water', '#07090e'),
    { id: 'whole', type: 'raster', source: 'whole', paint: { 'raster-opacity': by(5, .9, 10, .72, 14, .5), 'raster-fade-duration': 150 } },
    line('river', 'waterway', '#07090e', by(8, .5, 14, 2), { minzoom: 8 }, { 'line-opacity': .6 }),
    line('shore', 'water', '#07090e', by(3, .5, 10, 1.2), {}, { 'line-opacity': .7 }),
    line('park', 'park', '#c6e6c0', by(6, .5, 12, 1.4), { minzoom: 6 }, { 'line-opacity': .35, 'line-dasharray': [3, 2] }),
    line('path', 'transportation', '#fff', .8, { minzoom: 13, filter: is('path', 'track') }, { 'line-opacity': .35, 'line-dasharray': [2, 2] }),
    line('road-minor', 'transportation', '#fff', by(11, .4, 16, 3), { minzoom: 11, filter: is('minor', 'service') }, { 'line-opacity': .3 }),
    line('road', 'transportation', '#fff', by(8, .5, 16, 5), { minzoom: 8, filter: is('primary', 'secondary', 'tertiary', 'trunk') }, { 'line-opacity': .42 }),
    line('motorway', 'transportation', '#fff', by(5, .5, 10, 1.6, 16, 7), { minzoom: 5, filter: is('motorway') }, { 'line-opacity': .6 }),
    line('state', 'boundary', '#fff', .8, { minzoom: 3, filter: ['==', ['get', 'admin_level'], 4] }, { 'line-opacity': .35, 'line-dasharray': [3, 3] }),
    line('country', 'boundary', '#fff', by(2, .6, 8, 1.6), { filter: ['==', ['get', 'admin_level'], 2] }, { 'line-opacity': .6 }),
    label('road-name', 'transportation_name', 11, '#dfe3ea', { minzoom: 12 }, { 'symbol-placement': 'line' }),
    label('park-name', 'park', 11.5, '#cfe8ca', { minzoom: 7, filter: ['==', ['geometry-type'], 'Point'] }),
    label('village-name', 'place', by(10, 11, 14, 14), '#e3e6ed', { minzoom: 9, filter: is('village', 'hamlet', 'suburb') }),
    label('town-name', 'place', by(7, 11, 13, 16), '#eceff5', { minzoom: 7, filter: is('town') }),
    label('state-name', 'place', by(4, 10, 7, 13), '#b9c0ce', { minzoom: 4, maxzoom: 8, filter: is('state') }, { 'text-letter-spacing': .08 }),
    label('city-name', 'place', by(3, 10.5, 12, 19), '#fff', { minzoom: 3, filter: is('city') }, { 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] }),
    label('country-name', 'place', by(1, 10, 6, 17), '#fff', { maxzoom: 7, filter: is('country') }, { 'symbol-sort-key': ['coalesce', ['get', 'rank'], 99] })
  ]
}
