"""
Build the data files for Badalona Maqueta Virtual.

Sources (cached in data-raw/):
  - OpenStreetMap via Overpass API (ODbL): streets, rail, parks, water, coastline, piers, trees, names
  - Spanish Cadastre INSPIRE WFS (BuildingPart): footprints + floors above ground
  - Terrain: AWS Terrain Tiles (Terrarium encoding; Mapzen/Linux Foundation, various open sources)

Output (public/data/):
  meta.json, terrain.json (decimetres, row-major), buildings.json, map.json, trees.json

All output coordinates are local metres: x = easting - ORIGIN_E, y = northing - ORIGIN_N (UTM 31N / EPSG:25831).
Run:  python scripts/build_data.py
"""
import json, math, os, re, sys, time, io, random
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import requests
from pyproj import Transformer
from PIL import Image
from shapely.geometry import Polygon, LineString, Point, box, MultiPolygon, shape
from shapely.ops import linemerge, split, unary_union
from shapely.strtree import STRtree
from shapely.prepared import prep
from shapely.geometry.polygon import orient
import shapely
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lidar

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "data-raw")
OUT = os.path.join(ROOT, "public", "data")
os.makedirs(RAW, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

# Badalona municipality (OSM rel 347954) bounds, extended south to include the Tres Xemeneies
S, W, N, E = 41.4165, 2.2040, 41.4945, 2.2725
UA = {"User-Agent": "bdn-virtual-maqueta/1.0"}

to_utm = Transformer.from_crs("EPSG:4326", "EPSG:25831", always_xy=True)
to_ll = Transformer.from_crs("EPSG:25831", "EPSG:4326", always_xy=True)

cx, cy = to_utm.transform([W, E, W, E], [S, S, N, N])
MINX, MAXX, MINY, MAXY = min(cx), max(cx), min(cy), max(cy)
# origin: roughly Badalona centre (Plaça de la Vila)
OX, OY = [round(v) for v in to_utm.transform(2.2470, 41.4500)]
print("UTM bbox", MINX, MINY, MAXX, MAXY, "origin", OX, OY)


def cached(name, fetch):
    p = os.path.join(RAW, name)
    if os.path.exists(p) and os.path.getsize(p) > 0:
        with open(p, "rb") as f:
            return f.read()
    data = fetch()
    with open(p, "wb") as f:
        f.write(data)
    return data


# ---------------------------------------------------------------- OSM
def overpass(query, name):
    def fetch():
        for url in ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter",
                    "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]:
            for attempt in range(3):
                try:
                    r = requests.post(url, data={"data": query}, headers=UA, timeout=300)
                    if r.status_code == 200 and r.content.startswith(b"{"):
                        return r.content
                    print("overpass", url, r.status_code, r.text[:200])
                except Exception as e:
                    print("overpass error", url, e)
                time.sleep(5)
        raise RuntimeError("overpass failed")
    return json.loads(cached(name, fetch))


bb = f"({S},{W},{N},{E})"
osm = overpass(f"""[out:json][timeout:300];
(
 way["highway"]{bb};
 way["railway"~"^(rail|light_rail|subway|tram)$"]{bb};
 way["natural"~"^(water|beach|wood|scrub|grassland|heath|sand|bare_rock|coastline)$"]{bb};
 relation["natural"~"^(water|beach|wood|scrub)$"]{bb};
 way["waterway"]{bb};
 way["landuse"]{bb};
 relation["landuse"]{bb};
 way["leisure"~"^(park|garden|pitch|playground|stadium|track|sports_centre|marina|golf_course|nature_reserve)$"]{bb};
 relation["leisure"~"^(park|garden|nature_reserve)$"]{bb};
 way["man_made"~"^(pier|breakwater|groyne)$"]{bb};
 way["amenity"~"^(parking|school|hospital)$"]{bb};
 node["natural"="tree"]{bb};
 way["place"="square"]{bb};
 way["area:highway"]{bb};
);
out geom;""", "osm.json")
print("OSM elements", len(osm["elements"]))


def proj(coords):
    """list of (lon,lat) -> list of (x,y) local metres"""
    lons = [c[0] for c in coords]
    lats = [c[1] for c in coords]
    xs, ys = to_utm.transform(lons, lats)
    return [(x - OX, y - OY) for x, y in zip(xs, ys)]


def way_xy(el):
    return proj([(p["lon"], p["lat"]) for p in el["geometry"] if p])


def rel_polys(el):
    outers, inners = [], []
    for m in el.get("members", []):
        if m.get("type") != "way" or not m.get("geometry"):
            continue
        ls = LineString(proj([(p["lon"], p["lat"]) for p in m["geometry"]]))
        (outers if m.get("role") != "inner" else inners).append(ls)
    polys = []
    try:
        merged = linemerge(outers)
        lines = [merged] if merged.geom_type == "LineString" else list(merged.geoms)
        for l in lines:
            if l.is_ring:
                polys.append(Polygon(l.coords))
        if inners:
            im = linemerge(inners)
            ilines = [im] if im.geom_type == "LineString" else list(im.geoms)
            holes = [Polygon(l.coords) for l in ilines if l.is_ring]
            polys = [p.difference(unary_union(holes)) if holes else p for p in polys]
    except Exception:
        pass
    return polys


def r1(v):
    return round(v, 1)


AREA_CLASS = [
    ("water", lambda t: t.get("natural") == "water" or t.get("waterway") == "riverbank" or t.get("landuse") in ("reservoir", "basin")),
    ("beach", lambda t: t.get("natural") in ("beach", "sand")),
    ("forest", lambda t: t.get("natural") == "wood" or t.get("landuse") == "forest"),
    ("scrub", lambda t: t.get("natural") in ("scrub", "heath", "grassland", "bare_rock") or t.get("landuse") in ("meadow", "vineyard", "orchard", "farmland", "allotments", "greenfield")),
    ("park", lambda t: t.get("leisure") in ("park", "garden", "nature_reserve", "golf_course") or t.get("landuse") in ("grass", "village_green", "recreation_ground", "cemetery")),
    ("pitch", lambda t: t.get("leisure") in ("pitch", "stadium", "track", "sports_centre", "playground")),
    ("pier", lambda t: t.get("man_made") in ("pier", "breakwater", "groyne")),
    ("parking", lambda t: t.get("amenity") == "parking"),
    ("square", lambda t: t.get("place") == "square" or "area:highway" in t or (t.get("highway") == "pedestrian" and t.get("area") == "yes")),
    ("industrial", lambda t: t.get("landuse") in ("industrial", "railway", "construction", "brownfield", "port")),
    ("school", lambda t: t.get("amenity") in ("school", "hospital")),
    ("residential", lambda t: t.get("landuse") in ("residential", "commercial", "retail")),
]
AREA_ORDER = [c for c, _ in AREA_CLASS]

ROAD_W = {"motorway": 22, "trunk": 18, "primary": 16, "secondary": 13, "tertiary": 11, "unclassified": 8,
          "residential": 8, "living_street": 7, "service": 5, "pedestrian": 8, "footway": 2.5, "path": 2,
          "cycleway": 2.5, "track": 3.5, "steps": 2.5, "motorway_link": 8, "trunk_link": 8, "primary_link": 8,
          "secondary_link": 7, "tertiary_link": 7}
CAR_ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified",
             "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"}

areas, roads, rails, waterways, coast, osm_trees = [], [], [], [], [], []
for el in osm["elements"]:
    t = el.get("tags", {})
    if el["type"] == "node":
        if t.get("natural") == "tree":
            (x, y), = proj([(el["lon"], el["lat"])])
            osm_trees.append((x, y, t.get("species") or t.get("taxon") or t.get("genus") or "", t.get("species:ca") or "", t.get("leaf_type", ""), t.get("leaf_cycle", "")))
        continue
    if el["type"] == "way" and t.get("natural") == "coastline":
        coast.append(LineString(way_xy(el)))
        continue
    cls = None
    for c, f in AREA_CLASS:
        if f(t):
            cls = c
            break
    closed = el["type"] == "way" and len(el.get("geometry", [])) > 3 and el["geometry"][0] == el["geometry"][-1]
    if cls == "pier" and not closed and el["type"] == "way":
        try:
            wd = float(t.get("width", "5").split()[0])
        except ValueError:
            wd = 5
        g = LineString(way_xy(el)).buffer(max(wd, 3) / 2, cap_style=2, join_style=2).simplify(0.3)
        if g.geom_type == "Polygon":
            areas.append({"c": "pier", "r": [[c for xy in g.exterior.coords for c in (r1(xy[0]), r1(xy[1]))]]})
        continue
    if cls and (el["type"] == "relation" or closed):
        polys = rel_polys(el) if el["type"] == "relation" else [Polygon(way_xy(el))]
        for p in polys:
            if not p.is_valid:
                p = p.buffer(0)
            for g in (p.geoms if hasattr(p, "geoms") else [p]):
                if g.geom_type != "Polygon" or g.area < 4:
                    continue
                g = g.simplify(0.4)
                rings = [[c for xy in g.exterior.coords for c in (r1(xy[0]), r1(xy[1]))]]
                rings += [[c for xy in i.coords for c in (r1(xy[0]), r1(xy[1]))] for i in g.interiors]
                areas.append({"c": cls, "r": rings})
        continue
    if el["type"] != "way":
        continue
    hw = t.get("highway")
    if hw and hw in ROAD_W and t.get("area") != "yes":
        pts = LineString(way_xy(el)).simplify(0.5).coords
        lyr = int(t.get("layer", "0")) if re.fullmatch(r"-?\d+", t.get("layer", "0")) else 0
        if t.get("tunnel") in ("yes", "building_passage") or lyr < 0:
            continue
        w = ROAD_W[hw]
        if "lanes" in t and re.fullmatch(r"\d+", t["lanes"]) and hw in CAR_ROADS:
            w = max(w, int(t["lanes"]) * 3.3 + 2)
        roads.append({"k": hw, "w": w, "b": 1 if t.get("bridge") == "yes" else 0,
                      "o": 1 if t.get("oneway") == "yes" else 0,
                      "n": t.get("name", ""), "p": [c for xy in pts for c in (r1(xy[0]), r1(xy[1]))]})
        continue
    rw = t.get("railway")
    if rw in ("rail", "light_rail", "tram", "subway"):
        if t.get("tunnel") == "yes" or rw == "subway":
            continue
        pts = way_xy(el)
        rails.append({"k": rw, "p": [c for xy in pts for c in (r1(xy[0]), r1(xy[1]))]})
        continue
    ww = t.get("waterway")
    if ww in ("river", "stream", "canal", "drain", "ditch"):
        if t.get("tunnel"):
            continue
        pts = way_xy(el)
        waterways.append({"k": ww, "p": [c for xy in pts for c in (r1(xy[0]), r1(xy[1]))]})

print("areas", len(areas), "roads", len(roads), "rails", len(rails), "waterways", len(waterways), "coast ways", len(coast), "osm trees", len(osm_trees))

# ---------------------------------------------------------------- sea polygon from coastline
bx = box(MINX - OX, MINY - OY, MAXX - OX, MAXY - OY)
sea = None
if coast:
    merged = linemerge(coast)
    lines = [merged] if merged.geom_type == "LineString" else sorted(merged.geoms, key=lambda l: -l.length)
    # extend the longest coastline chain beyond the bbox so that it splits it
    main = lines[0]
    c = list(main.coords)

    def extend(p0, p1, d=3000):
        dx, dy = p1[0] - p0[0], p1[1] - p0[1]
        L = math.hypot(dx, dy) or 1
        return (p1[0] + dx / L * d, p1[1] + dy / L * d)
    c = [extend(c[1], c[0])] + c + [extend(c[-2], c[-1])]
    parts = split(bx, LineString(c))
    # OSM coastline: land on the left, water on the right. Sea is to the south-east here.
    sea_pt = Point(*[v - o for v, o in zip(to_utm.transform(2.2700, 41.4180), (OX, OY))])
    for g in parts.geoms:
        if g.contains(sea_pt):
            sea = g
    # add closed coastline rings (islands / breakwaters drawn as coastline) as land: ignore
print("sea polygon", sea.area if sea else None)
sea_prep = prep(sea) if sea else None

# ---------------------------------------------------------------- Catastro buildings
TILE = 500
tiles = []
x0 = math.floor(MINX / TILE) * TILE
y0 = math.floor(MINY / TILE) * TILE
for tx in range(int(x0), int(MAXX), TILE):
    for ty in range(int(y0), int(MAXY), TILE):
        tiles.append((tx, ty))

# skip tiles fully in the sea
if sea:
    tiles = [t for t in tiles if not sea.contains(box(t[0] - OX, t[1] - OY, t[0] + TILE - OX, t[1] + TILE - OY))]
print("catastro tiles", len(tiles))


def fetch_tile(t):
    tx, ty = t
    name = f"cat_{tx}_{ty}.xml"

    def fetch():
        url = ("http://ovc.catastro.meh.es/INSPIRE/wfsBU.aspx?service=wfs&version=2&request=getfeature"
               f"&typenames=BU:BuildingPart&bbox={tx},{ty},{tx + TILE},{ty + TILE}&srsname=EPSG::25831")
        for attempt in range(5):
            try:
                r = requests.get(url, headers=UA, timeout=120)
                if r.status_code == 200 and b"FeatureCollection" in r.content[:3000]:
                    return r.content
                if b"ExceptionReport" in r.content[:3000] or r.status_code == 200:
                    # no features / error: store empty marker
                    if b"No se han encontrado" in r.content or b"numberMatched=\"0\"" in r.content:
                        return b"EMPTY"
                    print("tile", t, r.status_code, r.content[:300])
            except Exception as e:
                print("tile err", t, e)
            time.sleep(3 + attempt * 3)
        return b"EMPTY"
    return cached(name, fetch)


with ThreadPoolExecutor(6) as ex:
    raw_tiles = list(ex.map(fetch_tile, tiles))

def fetch_btile(t):
    tx, ty = t

    def fetch():
        url = ("http://ovc.catastro.meh.es/INSPIRE/wfsBU.aspx?service=wfs&version=2&request=getfeature"
               f"&typenames=BU:Building&bbox={tx},{ty},{tx + TILE},{ty + TILE}&srsname=EPSG::25831")
        for attempt in range(5):
            try:
                r = requests.get(url, headers=UA, timeout=120)
                if r.status_code == 200 and b"FeatureCollection" in r.content[:3000]:
                    return r.content
            except Exception as e:
                print("btile err", t, e)
            time.sleep(3 + attempt * 3)
        return b"EMPTY"
    return cached(f"catb_{tx}_{ty}.xml", fetch)


with ThreadPoolExecutor(6) as ex:
    battr = lidar.parse_buildings_attr(ex.map(fetch_btile, tiles))
print("cadastre building attributes", len(battr))

part_re = re.compile(r'<bu-ext2d:BuildingPart gml:id="([^"]+)">(.*?)</bu-ext2d:BuildingPart>', re.S)
ring_re = re.compile(r"<gml:(exterior|interior)>\s*<gml:LinearRing>\s*<gml:posList[^>]*>([^<]+)</gml:posList>", re.S)
floors_re = re.compile(r"numberOfFloorsAboveGround>(\d+)<")
parts = {}
for data in raw_tiles:
    if data == b"EMPTY":
        continue
    s = data.decode("latin-1")
    for m in part_re.finditer(s):
        gid, body = m.group(1), m.group(2)
        if gid in parts:
            continue
        fm = floors_re.search(body)
        fl = int(fm.group(1)) if fm else 0
        if fl <= 0:
            continue
        rings = []
        for rm in ring_re.finditer(body):
            v = [float(x) for x in rm.group(2).split()]
            rings.append((rm.group(1), [(v[i] - OX, v[i + 1] - OY) for i in range(0, len(v) - 1, 2)]))
        if not rings or rings[0][0] != "exterior":
            continue
        parts[gid] = (fl, rings)
print("building parts", len(parts))

# ---------------------------------------------------------------- terrain
TZ = 14


def lonlat_to_tile(lon, lat, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


tx0, ty0 = [int(v) for v in lonlat_to_tile(W - 0.01, N + 0.01, TZ)]
tx1, ty1 = [int(v) for v in lonlat_to_tile(E + 0.01, S - 0.01, TZ)]


def fetch_terr(xy):
    x, y = xy
    return cached(f"terr_{TZ}_{x}_{y}.png", lambda: requests.get(
        f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{TZ}/{x}/{y}.png", headers=UA, timeout=60).content)


coords = [(x, y) for y in range(ty0, ty1 + 1) for x in range(tx0, tx1 + 1)]
with ThreadPoolExecutor(6) as ex:
    imgs = list(ex.map(fetch_terr, coords))
mw, mh = (tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256
mosaic = np.zeros((mh, mw), np.float32)
for (x, y), b in zip(coords, imgs):
    a = np.asarray(Image.open(io.BytesIO(b)).convert("RGB")).astype(np.float32)
    mosaic[(y - ty0) * 256:(y - ty0 + 1) * 256, (x - tx0) * 256:(x - tx0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

RG = lidar.Grid(MINX, MINY, MAXX, MAXY)
DTM = lidar.read_cog(lidar.DTM_URL, RG, os.path.join(RAW, "dtm_1m.npy"))
DSM = lidar.read_cog(lidar.DSM_URL, RG, os.path.join(RAW, "dsm_1m.npy"))
ORTHO = lidar.read_ortho(RG, RAW, ua=UA)
RES = 10.0
gx0, gy0 = RG.x0 + RES / 2 - OX, RG.y0 + RES / 2 - OY
GW = RG.w // int(RES)
GH = RG.h // int(RES)
xs = gx0 + np.arange(GW) * RES
ys = gy0 + np.arange(GH) * RES
XX, YY = np.meshgrid(xs, ys)
lon, lat = to_ll.transform((XX + OX).ravel(), (YY + OY).ravel())
lon = np.asarray(lon); lat = np.asarray(lat)
px = ((lon + 180) / 360 * 2 ** TZ - tx0) * 256 - 0.5
py = ((1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * 2 ** TZ - ty0) * 256 - 0.5
ix = np.clip(np.floor(px).astype(int), 0, mw - 2); iy = np.clip(np.floor(py).astype(int), 0, mh - 2)
fx = px - ix; fy = py - iy
Z = (mosaic[iy, ix] * (1 - fx) * (1 - fy) + mosaic[iy, ix + 1] * fx * (1 - fy) +
     mosaic[iy + 1, ix] * (1 - fx) * fy + mosaic[iy + 1, ix + 1] * fx * fy).reshape(GH, GW)
# replace with ICGC LiDAR DTM (block means of 10x10 m), terrarium where no data (sea)
k = int(RES)
blk = DTM[:GH * k, :GW * k].reshape(GH, k, GW, k)
with np.errstate(all="ignore"):
    dm = np.nanmean(blk, axis=(1, 3))[::-1]  # flip so row 0 = south
Z = np.where(np.isnan(dm), Z, dm)
# sea / land fix using coastline polygon
if sea is not None:
    from shapely import contains_xy
    in_sea = contains_xy(sea, XX.ravel(), YY.ravel()).reshape(GH, GW)
    Z = np.where(in_sea, np.minimum(Z, -3.0), np.maximum(Z, 1.0))
Z = np.maximum(Z, -30)
print("terrain grid", GW, GH, "z range", Z.min(), Z.max())
json.dump(np.round(Z * 10).astype(int).ravel().tolist(), open(os.path.join(OUT, "terrain.json"), "w"), separators=(",", ":"))


def zat(x, y):
    fx = (x - gx0) / RES; fy = (y - gy0) / RES
    i = min(max(int(fx), 0), GW - 2); j = min(max(int(fy), 0), GH - 2)
    ax = min(max(fx - i, 0), 1); ay = min(max(fy - j, 0), 1)
    return (Z[j, i] * (1 - ax) * (1 - ay) + Z[j, i + 1] * ax * (1 - ay) + Z[j + 1, i] * (1 - ax) * ay + Z[j + 1, i + 1] * ax * ay)


# ---------------------------------------------------------------- write buildings
FLOOR_H = 3.1
rng = random.Random(42)
from rasterio import features as rfeatures
from rasterio.transform import from_origin
from scipy import ndimage
LX0, LY1 = RG.x0 - OX, RG.y1 - OY  # raster top-left in local coords
plist = []
for gid, (fl, rings) in parts.items():
    ext = rings[0][1]
    if len(ext) < 4:
        continue
    try:
        p = Polygon(ext, [r for k_, r in rings[1:] if len(r) >= 4])
        if not p.is_valid:
            p = p.buffer(0)
        if p.geom_type == "MultiPolygon":
            p = max(p.geoms, key=lambda g: g.area)
    except Exception:
        continue
    if p.area < 3 or p.geom_type != "Polygon":
        continue
    plist.append((gid, fl, orient(p, 1.0)))
print("rasterising", len(plist), "footprints", flush=True)
LAB = rfeatures.rasterize(((pp, i + 1) for i, (_, _, pp) in enumerate(plist)), out_shape=(RG.h, RG.w),
                          transform=from_origin(LX0, LY1, 1, 1), fill=0, dtype="int32")
NL = len(plist)
dsm_q, cnt, dsm_std = lidar.group_stats(LAB, DSM, NL, [0.5, 0.85, 0.98])
dtm_q, _, _ = lidar.group_stats(LAB, DTM, NL, [0.05])
rgb = [lidar.group_stats(LAB, ORTHO[..., c].astype(np.float32), NL, [0.5])[0][0.5] for c in range(3)]
print("stats done", flush=True)
DSMF = ndimage.median_filter(np.nan_to_num(DSM, nan=0), size=5)


def rs(a, x, y):
    c = int(x - LX0); r = int(LY1 - y)
    if 0 <= r < RG.h and 0 <= c < RG.w:
        v = a[r, c]
        return None if np.isnan(v) else float(v)
    return None


def roof_mesh(poly, base, top, area):
    step = max(2.0, math.sqrt(area / 2500))
    inner = poly.buffer(-0.7)
    rings = [list(poly.exterior.coords)[:-1]] + [list(i.coords)[:-1] for i in poly.interiors]
    pts = []
    for ring in rings:
        for x, y in ring:
            q = Point(x, y)
            if not inner.is_empty:
                from shapely.ops import nearest_points
                q = nearest_points(inner, q)[0]
            pts.append((x, y, q.x, q.y))
    nring = len(pts)
    if not inner.is_empty:
        minx, miny, maxx, maxy = inner.bounds
        pin = prep(inner)
        for gx in np.arange(minx + step / 2, maxx, step):
            for gy in np.arange(miny + step / 2, maxy, step):
                if pin.contains(Point(gx, gy)):
                    pts.append((gx, gy, gx, gy))
    if len(pts) - nring < 3:
        return None
    lo = base + 0.45 * (top - base)
    verts = []
    for x, y, sx, sy in pts:
        z = rs(DSMF, sx, sy)
        z = top if z is None or z < 1 else min(max(z, lo), top + 4)
        verts.append((x, y, z))
    tris = shapely.delaunay_triangles(shapely.MultiPoint([(v[0], v[1]) for v in verts]))
    index = {(round(v[0], 2), round(v[1], 2)): i for i, v in enumerate(verts)}
    pp = prep(poly)
    tri = []
    for t in tris.geoms:
        c = list(t.exterior.coords)[:3]
        if not pp.contains(t.centroid):
            continue
        try:
            tri += [index[(round(a, 2), round(b, 2))] for a, b in c]
        except KeyError:
            continue
    if not tri:
        return None
    return [[v for x, y, z in verts for v in (r1(x), r1(y), r1(z))], tri]


bout = []
polys_for_index = []
n_roof = n_lidar = 0
for i, (gid, fl, p) in enumerate(plist):
    L = i + 1
    ref = gid.split("BU.")[1].split("_part")[0]
    year, use = battr.get(ref, (0, 0))
    base = dtm_q[0.05][L]
    if np.isnan(base):
        c = p.representative_point(); base = zat(c.x, c.y)
    base = float(base)
    h_cad = fl * FLOOR_H + (0.6 if fl > 1 else 0.3) + rng.random() * 0.4
    h = h_cad
    top_q = dsm_q[0.85][L]
    if cnt[L] >= 4 and not np.isnan(top_q):
        hl = float(top_q) - base
        if 2.0 <= hl <= max(h_cad * 2.2 + 12, 25):
            h = hl; n_lidar += 1
    roof = None
    if cnt[L] >= 300 and dsm_std[L] > 1.3 and h > 4 and p.area >= 600:
        roof = roof_mesh(p, base, base + float(dsm_q[0.98][L]) - base if not np.isnan(dsm_q[0.98][L]) else base + h, p.area)
        if roof:
            n_roof += 1
    col = -1
    if cnt[L] >= 3 and not np.isnan(rgb[0][L]):
        col = (int(rgb[0][L]) << 16) | (int(rgb[1][L]) << 8) | int(rgb[2][L])
    rings_out = [[c for xy in list(p.exterior.coords)[:-1] for c in (r1(xy[0]), r1(xy[1]))]]
    rings_out += [[c for xy in list(r.coords)[:-1] for c in (r1(xy[0]), r1(xy[1]))] for r in p.interiors]
    bout.append([round(h, 1), round(base, 1), col, year, use, fl, rings_out, roof or 0])
    polys_for_index.append(p)
print("lidar heights", n_lidar, "lidar roofs", n_roof)

# very tall non-building structures (Tres Xemeneies) from nDSM
ND = DSM - DTM
lab, nlab = ndimage.label(np.nan_to_num(ND) > 120)
chimneys = []
for sl in ndimage.find_objects(lab):
    r = (sl[0].start + sl[0].stop) / 2; c = (sl[1].start + sl[1].stop) / 2
    chimneys.append([r1(LX0 + c), r1(LY1 - r), r1(float(np.nanmax(ND[sl])))])
print("tall structures", chimneys)
# spatial tiles, integer decimetres relative to the tile origin (streamed nearest-first by the viewer)
BT = 1000
tiles_out = {}
for rec in bout:
    x0_, y0_ = rec[6][0][0], rec[6][0][1]
    key = (math.floor(x0_ / BT), math.floor(y0_ / BT))
    tiles_out.setdefault(key, []).append(rec)
for f in os.listdir(OUT):
    if f.startswith("b_") and f.endswith(".json"):
        os.remove(os.path.join(OUT, f))
btiles = []
for (ti, tj), recs in tiles_out.items():
    ox_, oy_ = ti * BT, tj * BT
    enc = []
    for h, base, col, year, use, fl, rings, roof in recs:
        er = [[round((v - (ox_ if k % 2 == 0 else oy_)) * 10) for k, v in enumerate(r)] for r in rings]
        eroof = 0
        if roof:
            vv = roof[0]
            eroof = [[round((vv[k] - (ox_ if k % 3 == 0 else oy_)) * 10) if k % 3 != 2 else round(vv[k] * 10) for k in range(len(vv))], roof[1]]
        enc.append([round(h * 10), round(base * 10), col, year, use, fl, er, eroof])
    fn = f"b_{ti}_{tj}.json"
    json.dump({"o": [ox_, oy_], "b": enc}, open(os.path.join(OUT, fn), "w"), separators=(",", ":"))
    btiles.append([fn, ox_ + BT / 2, oy_ + BT / 2, len(recs)])
json.dump({"floorH": FLOOR_H, "tiles": btiles}, open(os.path.join(OUT, "buildings.json"), "w"), separators=(",", ":"))
print("buildings written", len(bout))

# ---------------------------------------------------------------- trees
tree_idx = STRtree(polys_for_index)


def free(x, y, r=2.5):
    pt = Point(x, y).buffer(r, 4)
    for i in tree_idx.query(pt):
        if polys_for_index[i].intersects(pt):
            return False
    return True


trees = []
species = []
sp_index = {}
for x, y, sp, spca, lt, lc in osm_trees:
    key = (sp, spca, lt, lc)
    if any(key) and key not in sp_index:
        sp_index[key] = len(species); species.append(list(key))
    trees.append((x, y, 0, sp_index.get(key, -1) if any(key) else -1))
# street trees: Badalona's Eixample-like grid is lined with plane trees; place along residential/secondary streets
STREET_TREE_ROADS = {"residential", "secondary", "tertiary", "primary", "living_street", "pedestrian", "unclassified"}
for r in (roads if len(osm_trees) < 5000 else []):
    if r["k"] not in STREET_TREE_ROADS or r["b"]:
        continue
    pts = list(zip(r["p"][0::2], r["p"][1::2]))
    off = r["w"] / 2 + 1.2
    for (ax, ay), (bx_, by_) in zip(pts, pts[1:]):
        dx, dy = bx_ - ax, by_ - ay
        L = math.hypot(dx, dy)
        if L < 6:
            continue
        nx, ny = -dy / L, dx / L
        n = int(L // 9)
        for k in range(n):
            t = (k + 0.5) / n
            for side in (1, -1):
                if rng.random() < 0.25:
                    continue
                x = ax + dx * t + nx * off * side
                y = ay + dy * t + ny * off * side
                if sea_prep and sea_prep.contains(Point(x, y)):
                    continue
                if free(x, y, 1.8):
                    trees.append((x, y, 1, -1))
# parks / forest: random scatter
for a in areas:
    if a["c"] not in ("park", "forest", "scrub"):
        continue
    ring = list(zip(a["r"][0][0::2], a["r"][0][1::2]))
    try:
        poly = Polygon(ring, [list(zip(h[0::2], h[1::2])) for h in a["r"][1:]])
        if not poly.is_valid:
            poly = poly.buffer(0)
    except Exception:
        continue
    dens = {"park": 1 / 180, "forest": 1 / 150, "scrub": 1 / 700}[a["c"]]
    n = min(int(poly.area * dens), 4000)
    if n == 0:
        continue
    pp = prep(poly)
    minx, miny, maxx, maxy = poly.bounds
    got = tries = 0
    while got < n and tries < n * 6:
        tries += 1
        x = rng.uniform(minx, maxx); y = rng.uniform(miny, maxy)
        if pp.contains(Point(x, y)) and free(x, y, 2):
            trees.append((x, y, 2 if a["c"] == "park" else 3, -1))
            got += 1
tout = []
for x, y, k, sp in trees:
    c = int(x - LX0); r = int(LY1 - y)
    th = 0
    if 1 <= r < RG.h - 1 and 1 <= c < RG.w - 1:
        win = ND[r - 1:r + 2, c - 1:c + 2]
        if not np.all(np.isnan(win)):
            th = float(np.nanmax(win))
    th = th if 3 <= th <= 30 else 0
    g = rs(DTM, x, y)
    tout += [r1(x), r1(y), round(g if g is not None else float(zat(x, y)), 1), k, round(th, 1), sp]
json.dump({"stride": 6, "species": species, "t": tout}, open(os.path.join(OUT, "trees.json"), "w"), separators=(",", ":"))
print("trees", len(trees))

# ---------------------------------------------------------------- stations / stops
stations = []
try:
    st = overpass(f"""[out:json][timeout:120];(node["railway"~"^(station|halt|tram_stop)$"]{bb};node["public_transport"="stop_position"]["tram"="yes"]{bb};);out;""", "osm_stations.json")
    for el in st["elements"]:
        t = el.get("tags", {})
        if t.get("station") == "subway" or t.get("subway") == "yes":
            continue
        (x, y), = proj([(el["lon"], el["lat"])])
        stations.append([r1(x), r1(y), "tram" if (t.get("railway") == "tram_stop" or t.get("tram") == "yes") else "rail", t.get("name", "")])
except Exception as e:
    print("stations skipped", e)
print("stations", len(stations))

# ---------------------------------------------------------------- map
sea_rings = []
if sea is not None:
    for g in (sea.geoms if hasattr(sea, "geoms") else [sea]):
        sea_rings.append([c for xy in g.exterior.coords for c in (r1(xy[0]), r1(xy[1]))])
areas.sort(key=lambda a: AREA_ORDER.index(a["c"]) * -1)
json.dump({"areas": areas, "roads": roads, "rails": rails, "waterways": waterways, "sea": sea_rings},
          open(os.path.join(OUT, "map.json"), "w"), separators=(",", ":"))

meta = {"origin": [OX, OY], "crs": "EPSG:25831",
        "bbox": [round(MINX - OX, 1), round(MINY - OY, 1), round(MAXX - OX, 1), round(MAXY - OY, 1)],
        "terrain": {"w": GW, "h": GH, "res": RES, "x0": round(gx0, 2), "y0": round(gy0, 2), "scale": 0.1},
        "lonlat": {"S": S, "W": W, "N": N, "E": E}, "chimneys": chimneys, "stations": stations}
json.dump(meta, open(os.path.join(OUT, "meta.json"), "w"), indent=1)
print("done")
