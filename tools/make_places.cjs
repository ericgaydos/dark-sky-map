// Town list for the search box: node make_places.cjs ../docs/data/places.txt   (needs: npm i all-the-cities)
// One line per town, largest first: name, US state, country code, latitude, longitude.
const fs = require('fs'), cities = require('all-the-cities')
cities.sort((a, b) => b.population - a.population)
fs.writeFileSync(process.argv[2], cities.map(c => {
  const [lon, lat] = c.loc.coordinates
  return [c.name, c.country === 'US' ? c.adminCode : '', c.country, lat.toFixed(3), lon.toFixed(3)].join('\t')
}).join('\n'))
