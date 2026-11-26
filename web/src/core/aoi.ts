import aoi from '../../../contracts/aoi.geojson?raw';

const ring: [number, number][] = JSON.parse(aoi).features[0].geometry.coordinates[0];
const lons = ring.map((p) => p[0]);
const lats = ring.map((p) => p[1]);
export const AOI = { west: Math.min(...lons), east: Math.max(...lons), south: Math.min(...lats), north: Math.max(...lats) };
