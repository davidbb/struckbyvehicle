# Vendored libraries

Copied unchanged from npm so the site has no build step and no third-party CDN.

| Folder | Package | Version | Files | Licence |
|---|---|---|---|---|
| `maplibre-gl/` | [maplibre-gl](https://www.npmjs.com/package/maplibre-gl) | 6.22.0 | `dist/maplibre-gl.mjs`, `dist/maplibre-gl-worker.mjs`, `dist/maplibre-gl.css` | BSD-3-Clause (`LICENSE.txt`) |
| `pmtiles/` | [pmtiles](https://www.npmjs.com/package/pmtiles) | 4.5.0 | `dist/pmtiles.js` | BSD-3-Clause |
| `protomaps-basemaps/` | [@protomaps/basemaps](https://www.npmjs.com/package/@protomaps/basemaps) | 5.7.2 | `dist/esm/index.js`, renamed `basemaps.mjs` | BSD-3-Clause |

To update one, run `npm pack <package>@<version>`, unpack it, copy the same files over, and check `/ottawa/map/` still loads. The basemaps package must match the tile format of the Protomaps build (v4 tiles for basemaps 5.x).
