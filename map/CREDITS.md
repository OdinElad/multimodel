# Map under the rain radar

`base.webp` and `lines.json` are made by the scripts in `tools/radar_map/` from public data:

- **Relief of land and sea floor** (`base.webp`): [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS (Mapzen, Tilezen). In this area they are based on SRTM and GMTED2010 terrain data, courtesy of the U.S. Geological Survey, and on ETOPO1, U.S. National Oceanic and Atmospheric Administration.
- **Coastline and lakes** (`coast` and `lakes` in `lines.json`, and the shape of the sea in `base.webp`): GSHHG, Wessel, P., and W. H. F. Smith (1996), A Global Self-consistent, Hierarchical, High-resolution Shoreline Database, J. Geophys. Res., 101, 8741-8743. GSHHG is under the [GNU Lesser General Public License](https://www.gnu.org/licenses/lgpl-3.0.html). These two parts are cut to this area and simplified (0.0009 degrees), and stay under the same license. Original data: https://www.soest.hawaii.edu/pwessel/gshhg/
- **Where there is land** (`land.webp`, cuts the colours of the layers at the coast): the same GSHHG coastline and lakes, same license.
- **Roads and built-up areas** (`major`, `minor` and `urban`): [Natural Earth](https://www.naturalearthdata.com/), public domain. One short hole in route 6 is closed by hand.

The map has no borders on purpose. Town names are written in `src/radar.js`.

## `mow/`: Moscow and its region

Made by `tools/radar_map/area.py` from the same sources: relief from SRTM and GMTED2010 (USGS) through Terrain Tiles, lakes and rivers from GSHHG and the WDBII rivers that come with it (same license, simplified to 0.0012 and 0.0015 degrees), roads and built-up areas from Natural Earth. Town names are written in `src/radar.js`.
