"""Geocode the Menuda Badalona landmarks (BDNLab) and write public/data/landmarks.json.
Coordinates come from Nominatim/OpenStreetMap; entries with a fixed 'll' skip geocoding."""
import json, os, time, requests
from pyproj import Transformer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
meta = json.load(open(os.path.join(ROOT, "public", "data", "meta.json")))
OX, OY = meta["origin"]
to_utm = Transformer.from_crs("EPSG:4326", "EPSG:25831", always_xy=True)
CACHE = os.path.join(ROOT, "data-raw", "geocode.json")
cache = json.load(open(CACHE, encoding="utf-8")) if os.path.exists(CACHE) else {}

B = "http://bdnlab.org/files/Menuda_Badalona/"
L = [
    dict(name="Pont del Petroli", school="IES Badalona VII", url=B + "2018-2019/PONT_DEL_PETROLI.zip", q="Pont del Petroli, Badalona", view=420,
         desc=dict(ca="Antic pantalà on descarregaven els petroliers, obert com a passeig sobre el mar el 2009.",
                   es="Antiguo pantalán donde descargaban los petroleros, abierto como paseo sobre el mar en 2009.",
                   en="A former oil-tanker jetty, reopened in 2009 as a walkway over the sea.")),
    dict(name="Fàbrica de l'Anís del Mono", school="Maristes Champagnat", url=B + "2018-2019/ANÍS_DEL_MONO.zip", q="Anís del Mono, Badalona",
         desc=dict(ca="La fàbrica d'on surt, des del segle XIX, l'anís més conegut de Badalona.",
                   es="La fábrica de la que sale, desde el siglo XIX, el anís más conocido de Badalona.",
                   en="The factory that has made Badalona's best-known anise liqueur since the 19th century.")),
    dict(name="Termes romanes de Baetulo", school="IES Pau Casals", url=B + "2018-2019/TERMES_ROMANES.zip", q="Museu de Badalona",
         desc=dict(ca="Les termes de la ciutat romana de Baetulo, que es visiten al Museu de Badalona.",
                   es="Las termas de la ciudad romana de Baetulo, que se visitan en el Museu de Badalona.",
                   en="The baths of the Roman town of Baetulo, now part of the Museu de Badalona.")),
    dict(name="Palau Olímpic", school="IES Júlia Minguell", url=B + "2022-2023/MB - INS Júlia Minguell_Pavelló Olímpic Badalona.zip", q="Palau Olímpic de Badalona", view=450,
         desc=dict(ca="Pavelló de bàsquet dels Jocs Olímpics de 1992 i casa del Joventut.",
                   es="Pabellón de baloncesto de los Juegos Olímpicos de 1992 y casa del Joventut.",
                   en="The basketball arena of the 1992 Olympics and home of Joventut Badalona.")),
    dict(name="Monestir de Sant Jeroni de la Murtra", school="IES Pompeu Fabra", url=B + "2022-2023/MB - INS Pompeu Fabra_Sant Jeroni de la Murtra.rar", q="Sant Jeroni de la Murtra", view=420,
         desc=dict(ca="Monestir jerònim del segle XV a la serralada de Marina.",
                   es="Monasterio jerónimo del siglo XV en la sierra de Marina.",
                   en="A 15th-century Hieronymite monastery in the Serralada de Marina hills.")),
    dict(name="La Llauna", school="IES La Llauna", url=B + "2018-2019/LA_LLAUNA.zip", q="Institut La Llauna, Badalona",
         desc=dict(ca="Antiga fàbrica de llaunes convertida en institut per Enric Miralles i Carme Pinós.",
                   es="Antigua fábrica de latas convertida en instituto por Enric Miralles y Carme Pinós.",
                   en="A former tin-can factory turned into a secondary school by Enric Miralles and Carme Pinós.")),
    dict(name="Ca l'Arnús", school="CES Joan Maragall", url=B + "2022-2023/MB - CES Joan Maragall_Ca l'Arnús.zip", q="Parc de Ca l'Arnús, Badalona"),
    dict(name="Can Miravitges", school="IE Llibertat", url=B + "2022-2023/MB - IE Llibertat_Can Miravitges.zip", q="Can Miravitges, Badalona"),
    dict(name="Torre Vella", school="Col·legi Cultural", url=B + "2018-2019/TORRE_VELLA.zip", q="Torre Vella, Badalona"),
    dict(name="Torre Mena", school="IE Turó d'en Caritg", url=B + "2022-2023/MB - IE Turó d'en Caritg_Torre Mena.rar", q="Torre Mena, Badalona"),
    dict(name="Can Cabanyes", school="IES Enric Borràs", url=B + "2022-2023/MB - INS Enric Borràs_Can Cabanyes.rar", q="Can Cabanyes, Badalona"),
    dict(name="Casa Agustí", school="Escoles Minguella", url=B + "2022-2023/MB - Escoles Minguella_Casa Agustí.zip", q="Casa Agustí, Badalona"),
    dict(name="Auditori Can Roig i Torres", school="IES Ramon Berenguer IV", url=B + "2022-2023/MSC - Institut Ramon Berenguer IV_Auditori Can Roig i Torres.rar", q="Can Roig i Torres, Santa Coloma de Gramenet"),
    dict(name="Estació de Badalona", school="Col·legi Sant Andreu", url=B + "2018-2019/ESTACIÓ_DE_TREN.zip", q="Badalona railway station|Estació de Badalona|Badalona, estació"),
    dict(name="BCIN", school="Col·legi Badalonès", url=B + "2018-2019/BCIN.zip", q="BCIN Badalona"),
    dict(name="Màgic Badalona", school="Escola Betúlia", url=B + "2018-2019/CENTRE_MÀGIC.zip", q="Màgic Badalona", view=450),
    dict(name="El Viver", school="IES Eugeni d'Ors", url=B + "2018-2019/EL_VIVER.zip", q="El Viver, Badalona|Torre del Viver, Badalona"),
    dict(name="Les Tres Xemeneies", school="", url="", q="Tres Xemeneies, Sant Adrià de Besòs", model="xemeneies", view=900,
         desc=dict(ca="Les xemeneies de l'antiga central tèrmica del Besòs, de 200 metres, a tocar de Badalona.",
                   es="Las chimeneas de la antigua central térmica del Besòs, de 200 metros, junto a Badalona.",
                   en="The 200-metre chimneys of the former Besòs power station, just across the city boundary.")),
]

S, W, N, E = [meta["lonlat"][k] for k in ("S", "W", "N", "E")]
out = []
for lm in L:
    q = lm.pop("q")
    res = []
    for qq in q.split("|"):
        if not cache.get(qq):
            try:
                r = requests.get("https://nominatim.openstreetmap.org/search", params=dict(q=qq, format="json", limit=3,
                                 viewbox=f"{W},{N},{E},{S}", bounded=1), headers={"User-Agent": "bdn-virtual-maqueta/1.0"}, timeout=30)
                cache[qq] = r.json()
            except Exception as e:
                print("geocode error", qq, e); cache[qq] = []
            time.sleep(2)
        res = cache[qq]
        if res:
            break
    if not res:
        print("NOT FOUND", q)
        continue
    lat, lon = float(res[0]["lat"]), float(res[0]["lon"])
    print(f"{lm['name']:40s} {lat:.5f} {lon:.5f}  {res[0].get('display_name','')[:80]}")
    x, y = to_utm.transform(lon, lat)
    lm["x"], lm["y"] = round(x - OX, 1), round(y - OY, 1)
    out.append(lm)
json.dump(cache, open(CACHE, "w", encoding="utf-8"), ensure_ascii=False)
json.dump(out, open(os.path.join(ROOT, "public", "data", "landmarks.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(len(out), "landmarks")
