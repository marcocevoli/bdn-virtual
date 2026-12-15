"""ICGC LiDAR (DSM/DTM 1 m, CC BY 4.0), ICGC orthophoto and Cadastre Building attributes.

All rasters are read as windows from ICGC's cloud-optimised GeoTIFFs and cached in data-raw/ as .npy.
Raster grid: 1 m cells, top-left corner (RX0, RY1) in EPSG:25831, row 0 = north.
"""
import io, os, re, math, time
import numpy as np
import requests
from PIL import Image

DSM_URL = "/vsicurl/https://datacloud.icgc.cat/datacloud/model-superficies/tif_unzip/model-superficies-lidar-catalunya-1m-2021-2023.tif"
DTM_URL = "/vsicurl/https://datacloud.icgc.cat/datacloud/model-elevacions-terreny/tif_unzip/model-elevacions-terreny-lidar-catalunya-1m-2021-2023.tif"
ORTO_WMS = "https://geoserveis.icgc.cat/servei/catalunya/orto-territorial/wms"


class Grid:
    def __init__(self, minx, miny, maxx, maxy):
        self.x0 = math.floor(minx); self.y1 = math.ceil(maxy)
        self.x1 = math.ceil(maxx); self.y0 = math.floor(miny)
        self.w = self.x1 - self.x0; self.h = self.y1 - self.y0


def read_cog(url, g, cache):
    if os.path.exists(cache):
        return np.load(cache)
    import rasterio
    from rasterio.windows import from_bounds
    os.environ.setdefault("GDAL_HTTP_MULTIRANGE", "YES")
    os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
    os.environ.setdefault("VSI_CACHE", "TRUE")
    out = np.full((g.h, g.w), np.nan, np.float32)
    with rasterio.open(url) as d:
        STEP = 1024
        for r0 in range(0, g.h, STEP):
            for c0 in range(0, g.w, STEP):
                hh, ww = min(STEP, g.h - r0), min(STEP, g.w - c0)
                win = from_bounds(g.x0 + c0, g.y1 - r0 - hh, g.x0 + c0 + ww, g.y1 - r0, d.transform)
                for attempt in range(4):
                    try:
                        a = d.read(1, window=win, boundless=True, fill_value=-9999, out_shape=(hh, ww))
                        break
                    except Exception as e:
                        print("cog retry", e); time.sleep(3)
                a = a.astype(np.float32); a[a < -1000] = np.nan
                out[r0:r0 + hh, c0:c0 + ww] = a
            print("  read rows", r0, "/", g.h, flush=True)
    np.save(cache, out)
    return out


def read_ortho(g, cache_dir, layer="ortofoto_color_vigent", tile=2000, ua=None):
    p = os.path.join(cache_dir, "ortho_1m.npy")
    if os.path.exists(p):
        return np.load(p)
    out = np.zeros((g.h, g.w, 3), np.uint8)
    for r0 in range(0, g.h, tile):
        for c0 in range(0, g.w, tile):
            hh, ww = min(tile, g.h - r0), min(tile, g.w - c0)
            bx = (g.x0 + c0, g.y1 - r0 - hh, g.x0 + c0 + ww, g.y1 - r0)
            fn = os.path.join(cache_dir, f"orto_{bx[0]}_{bx[1]}_{ww}x{hh}.jpg")
            if not os.path.exists(fn):
                params = dict(SERVICE="WMS", VERSION="1.3.0", REQUEST="GetMap", LAYERS=layer, STYLES="", CRS="EPSG:25831",
                              BBOX=",".join(map(str, bx)), WIDTH=ww, HEIGHT=hh, FORMAT="image/jpeg")
                for attempt in range(4):
                    try:
                        r = requests.get(ORTO_WMS, params=params, timeout=180, headers=ua)
                        if r.headers.get("content-type", "").startswith("image"):
                            open(fn, "wb").write(r.content); break
                        print("ortho", r.status_code, r.text[:200])
                    except Exception as e:
                        print("ortho err", e)
                    time.sleep(4)
            out[r0:r0 + hh, c0:c0 + ww] = np.asarray(Image.open(fn).convert("RGB"))[:hh, :ww]
            print("  ortho tile", bx, flush=True)
    np.save(p, out)
    return out


USE_CODE = {"1_residential": 0, "3_industrial": 1, "4_1_office": 2, "4_2_retail": 3, "4_3_publicServices": 4, "2_agriculture": 5}
bld_re = re.compile(r'<bu-ext2d:Building gml:id="ES\.SDGC\.BU\.([^"]+)">(.*?)</bu-ext2d:Building>', re.S)
year_re = re.compile(r"<bu-core2d:end>(\d{4})")
use_re = re.compile(r"<bu-ext2d:currentUse>([^<]+)<")


def parse_buildings_attr(xml_blobs):
    attr = {}
    for data in xml_blobs:
        if data == b"EMPTY":
            continue
        s = data.decode("latin-1")
        for m in bld_re.finditer(s):
            ref, body = m.group(1), m.group(2)
            y = year_re.search(body); u = use_re.search(body)
            attr[ref] = (int(y.group(1)) if y else 0, USE_CODE.get(u.group(1), 0) if u else 0)
    return attr


def group_stats(labels, values, nlab, qs):
    """per-label quantiles of values (NaN ignored). returns dict q -> array[nlab+1] and counts"""
    lab = labels.ravel(); v = values.ravel()
    sel = (lab > 0) & ~np.isnan(v)
    L = lab[sel]; V = v[sel]
    order = np.lexsort((V, L))
    L = L[order]; V = V[order]
    counts = np.bincount(L, minlength=nlab + 1)
    starts = np.concatenate([[0], np.cumsum(counts)[:-1]])
    res = {}
    for q in qs:
        idx = starts + np.floor(q * np.maximum(counts - 1, 0)).astype(np.int64)
        idx = np.clip(idx, 0, max(len(V) - 1, 0))
        r = V[idx] if len(V) else np.zeros(nlab + 1)
        r = np.where(counts > 0, r, np.nan)
        res[q] = r
    s1 = np.bincount(L, weights=V, minlength=nlab + 1); s2 = np.bincount(L, weights=V * V, minlength=nlab + 1)
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = s1 / counts; std = np.sqrt(np.maximum(s2 / counts - mean ** 2, 0))
    return res, counts, std
