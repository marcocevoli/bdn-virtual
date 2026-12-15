# Badalona Maqueta Virtual

Interactive 3D scale model of Badalona (three.js, static site), inspired by the Helsinki low-poly viewer and Girona Maqueta Virtual.

**Live site: https://marcocevoli.github.io/bdn-virtual/** (deployed from `public/` by `.github/workflows/pages.yml` on every push to `main`).

- `public/` is the whole site: serve it with any static host (`python -m http.server -d public 8765`).
- `scripts/build_data.py` rebuilds `public/data/` from open data (raw downloads are cached in `data-raw/`):
  OSM via Overpass (ODbL); Catastro INSPIRE BuildingPart (footprints, floors) and Building (year, use);
  ICGC LiDAR DSM/DTM 1 m 2021-2023 (CC BY 4.0, windowed reads from the cloud-optimised GeoTIFFs, see `scripts/lidar.py`);
  ICGC orthophoto WMS (roof colours); AWS Terrain Tiles only for the seabed.
  Buildings are written as 1 km tiles (`b_<i>_<j>.json`, integer decimetres) that the viewer streams nearest-first.
- `scripts/simplify_tiles.py [tolerance_m]` (run after `build_data.py`) is the low-poly pass: it simplifies the footprints of each tile together with `shapely.coverage_simplify` (default 0.6 m), so neighbours stay glued. Full-detail tiles are kept in `data-raw/tiles_full/`.
- `scripts/build_landmarks.py` geocodes the Menuda Badalona (BDNLab, CC BY-NC-SA 4.0) buildings into `public/data/landmarks.json`.

Height = LiDAR surface (85th percentile) minus terrain; Cadastre floors × 3.1 m where LiDAR is missing. Buildings ≥ 600 m² with non-flat roofs get a LiDAR roof mesh. Facade colours come from year of construction and use (no open facade-colour data exists); windows are procedural, laid out in whole bays per wall with the Cadastre storey height; buildings whose storeys would be taller than 4.8 m (arenas, churches, markets, warehouses) and industrial buildings get blank walls. Add `#q=low|mid|high` to force a quality level. Traffic, buses, Rodalies and the tram are simulated.

Time and weather (`js/sky.js`): the light follows the clock in Badalona (sun position computed in the browser) and the current weather from Open-Meteo (CC BY 4.0), refreshed every 10 minutes. The clock button sets either by hand; `#t=18.5&w=rain` fixes them in a link (`w` = clear, cloudy, rain, storm, fog, snow). Hosts that block outside requests (the claude.ai artifact viewer) fall back to manual weather. Park and forest trees are scattered procedurally; street trees come from OSM.


## Low-poly, and why

Like the Girona and Helsinki models, this is a maquette, not a photo-mesh: flat-coloured extruded volumes read clearly at city scale, hide the noise of the source data, need no textures and stay light enough for a phone. To keep it fast while moving:

- Footprints are simplified (see above) and party walls are not drawn: Cadastre parts share exact edges, so a wall is drawn only above the neighbour on the other side (62% of wall segments are shared).
- Terrain uses every second sample of the 10 m LiDAR grid (20 m), a quarter of the triangles; ground heights for cars, trees and lamps read the same grid.
- Trees are split into 800 m cells, culled when out of view; trunks are 3-sided prisms drawn only within 2.6 km of the camera. Procedural forest and scrub are thinned (wider crowns keep the canopy). Tree shadows only at `q=high`.
- LiDAR roof meshes are dropped on structures under 7 m (they catch the tree crowns above them).

## Licence

The code is released under the [MIT licence](LICENSE). The data in `public/data/` keeps the licences of its sources: OpenStreetMap-derived layers are © OpenStreetMap contributors under the ODbL; ICGC LiDAR and orthophoto derivatives are CC BY 4.0; Cadastre data is reused under the Dirección General del Catastro terms (attribution required). The Menuda Badalona model kits (CC BY-NC-SA 4.0) are linked, not included.
