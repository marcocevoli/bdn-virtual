"""Low-poly pass over the building tiles written by build_data.py.

Cadastre outlines carry survey detail (bay windows, 20 cm jogs) that costs triangles
and reads as noise at maquette scale. shapely.coverage_simplify simplifies all the
footprints of a tile together, so a wall shared by two neighbours is simplified the
same way on both sides: no gaps, no overlaps, and the viewer can still find and drop
hidden party walls. Buildings with a LiDAR roof mesh keep their outline (roof vertices
are keyed on the outline vertices).

Reads the full-detail tiles from data-raw/tiles_full/ (saved there on first run), so it
can be re-run with another tolerance.
"""
import glob, json, os, shutil, sys
import shapely
from shapely.geometry import Polygon
from shapely.geometry.polygon import orient

TOL = float(sys.argv[1]) if len(sys.argv) > 1 else 0.6   # metres
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public', 'data')
FULL = os.path.join(ROOT, 'data-raw', 'tiles_full')
os.makedirs(FULL, exist_ok=True)

n0 = n1 = 0
for path in sorted(glob.glob(os.path.join(OUT, 'b_*.json'))):
    name = os.path.basename(path)
    src = os.path.join(FULL, name)
    if not os.path.exists(src):
        shutil.copy(path, src)
    d = json.load(open(src))
    polys, idx = [], []
    for k, r in enumerate(d['b']):
        if r[7]:
            continue
        rings = [[(ring[i] / 10, ring[i + 1] / 10) for i in range(0, len(ring), 2)] for ring in r[6]]
        try:
            p = Polygon(rings[0], rings[1:])
        except Exception:
            continue
        if p.is_valid and p.area > 0:
            polys.append(p); idx.append(k)
    out = shapely.coverage_simplify(polys, TOL) if polys else []
    for k, p0, p in zip(idx, polys, out):
        if p.is_empty or not p.is_valid or p.geom_type != 'Polygon' or p.area < p0.area * 0.7:
            continue
        p = orient(p, 1.0)
        rings = [p.exterior] + list(p.interiors)
        flat = []
        for ring in rings:
            c = list(ring.coords)[:-1]
            if len(c) < 3:
                continue
            flat.append([int(round(v * 10)) for xy in c for v in xy])
        if flat:
            d['b'][k][6] = flat
    for r in d['b']:
        n1 += sum(len(x) // 2 for x in r[6])
    n0 += sum(len(x) // 2 for r in json.load(open(src))['b'] for x in r[6])
    json.dump(d, open(path, 'w'), separators=(',', ':'))
print(f'outline vertices {n0} -> {n1} ({1 - n1 / n0:.0%} fewer) at {TOL} m')
