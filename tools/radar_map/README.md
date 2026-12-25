# Building the radar map

Run once, only when the map should change. Needs Python with numpy, Pillow and shapely, and about 200 MB of downloads that are not kept in the repository.

In one work folder:

1. `ter/9_{x}_{y}.png` for x 301 to 310 and y 203 to 214: `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/{x}/{y}.png`
2. `gs/`: the `basemap-data-hires` wheel from PyPI, unpacked (it holds GSHHG in full resolution)
3. `ne_10m_roads.geojson` and `ne_10m_urban_areas.geojson` from Natural Earth
4. The three scripts from here, in this order: `python3 build_map.py`, `python3 relief.py`, `python3 vec.py`
5. `python3 mask.py` makes `land.webp`: copy it to `map/`
6. Copy `base_2048.webp` to `map/base.webp` and `vec.json` to `map/lines.json`

The area is written at the top of each script and in `RD_BOX.map` in `src/radar.js`: they must be the same.

## Another area (Moscow, 2.10.0)

`python3 area.py mow <work folder>` does all of it at once, with the same `gs/` and Natural Earth files; it downloads the heights by itself and writes `map/mow/`. A new area needs a line in `AREAS` there and one in `RD_AREA` in `src/radar.js` (the box must be the same), with its towns, its clock and the layers whose sources cover it.
