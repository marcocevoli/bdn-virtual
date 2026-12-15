import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STR } from './i18n.js';
import { makeBuildingMaterial, buildBuildings } from './buildings.js';
import { Trees } from './trees.js';
import { Traffic, Rail, polyline, sampleAt } from './transit.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { sunPosition, madridHour, msAtMadridHour, fmtHour, weatherParams, fetchLiveWeather, Weather, KINDS, ICON } from './sky.js';

// ------------------------------------------------------------------ state
const params = new URLSearchParams(location.hash.slice(1));
const state = {
  lang: params.get('l') || (navigator.language || 'ca').slice(0, 2),
  season: params.get('s') || seasonFromDate(),
  night: false,
  // time: 'live' follows the clock in Badalona; otherwise a fixed hour. weather: 'live' (Open-Meteo) or a kind
  timeMode: params.get('t') && params.get('t') !== 'live' ? 'manual' : (params.get('n') === '1' ? 'manual' : 'live'),
  hour: params.get('t') && params.get('t') !== 'live' ? +params.get('t') : (params.get('n') === '1' ? 22 : 12),
  wxMode: KINDS.includes(params.get('w')) ? params.get('w') : 'live',
};
if (!STR[state.lang]) state.lang = (navigator.language || '').startsWith('es') ? 'es' : 'ca';
const isTouch = matchMedia('(pointer: coarse)').matches;
// quality: 'high' = AO + shadows, 'mid' = shadows, 'low' = neither. ?q= in the hash overrides; otherwise adapts to frame rate
let quality = params.get('q') || (isTouch ? 'low' : 'high');
const T = () => STR[state.lang];

function seasonFromDate() {
  const m = new Date().getMonth();
  return m < 2 || m === 11 ? 'winter' : m < 5 ? 'spring' : m < 8 ? 'summer' : 'autumn';
}

// ------------------------------------------------------------------ renderer / scene
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', logarithmicDepthBuffer: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.75 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = quality !== 'low';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 2, 60000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.09;
controls.screenSpacePanning = false;
controls.minDistance = 12;
controls.maxDistance = 14000;
controls.maxPolarAngle = 1.45;
controls.zoomToCursor = true;
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };

const hemi = new THREE.HemisphereLight(0xdfeaf5, 0x8b8170, 1.25);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
sun.castShadow = renderer.shadowMap.enabled;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);
const SUN_DIR = new THREE.Vector3(-0.45, 0.78, 0.45).normalize();
scene.fog = new THREE.Fog(0xc9dbe7, 3000, 20000);

const nightU = { value: state.night ? 1 : 0 };

// sky gradient
const skyCv = document.createElement('canvas'); skyCv.width = 2; skyCv.height = 256;
const SKY = new THREE.CanvasTexture(skyCv); SKY.colorSpace = THREE.SRGBColorSpace; scene.background = SKY;
function paintSky([top, mid, bottom]) {
  const x = skyCv.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#' + top.getHexString()); g.addColorStop(0.55, '#' + mid.getHexString()); g.addColorStop(1, '#' + bottom.getHexString());
  x.fillStyle = g; x.fillRect(0, 0, 2, 256); SKY.needsUpdate = true;
}

// post-processing: multisampled target (no aliasing) + ground-truth ambient occlusion
let composer = null, gtao = null;
function setupComposer() {
  const rt = new THREE.WebGLRenderTarget(innerWidth * renderer.getPixelRatio(), innerHeight * renderer.getPixelRatio(), { samples: 4, type: THREE.HalfFloatType });
  composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.blendIntensity = 0.85;
  gtao.updateGtaoMaterial({ radius: 6, distanceExponent: 1.6, thickness: 4, scale: 1.1, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
  composer.addPass(gtao);
  composer.addPass(new OutputPass());
}
function setQuality(q) {
  quality = q;
  if (q === 'high' && !composer) { try { setupComposer(); } catch (e) { console.warn('AO unavailable', e); quality = 'mid'; } }
  renderer.shadowMap.enabled = quality !== 'low'; sun.castShadow = quality !== 'low';
  if (quality === 'low') renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  if (trees) trees.setShadows(quality === 'high'); // tree shadows double the tree cost: high quality only
  if (weather) weather.setShadows(quality !== 'low');
  scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
}

// ------------------------------------------------------------------ loading UI
const ldBar = document.getElementById('ld-bar'), ldText = document.getElementById('ld-text');
function progress(step, frac) {
  ldText.textContent = T().loading[Math.min(step, T().loading.length - 1)];
  ldBar.style.width = Math.round(frac * 100) + '%';
}
const tick = () => new Promise(r => requestAnimationFrame(() => r()));

// ------------------------------------------------------------------ data
const get = (u) => fetch('data/' + u).then(r => { if (!r.ok) throw new Error(u); return r.json(); });

let meta, H, TG, BX0, BY0, BX1, BY1;
function hAt(x, y) {
  const fx = (x - TG.x0) / TG.res, fy = (y - TG.y0) / TG.res;
  const i = Math.min(Math.max(Math.floor(fx), 0), TG.w - 2), j = Math.min(Math.max(Math.floor(fy), 0), TG.h - 2);
  const ax = Math.min(Math.max(fx - i, 0), 1), ay = Math.min(Math.max(fy - j, 0), 1);
  const w = TG.w;
  return (H[j * w + i] * (1 - ax) * (1 - ay) + H[j * w + i + 1] * ax * (1 - ay) + H[(j + 1) * w + i] * (1 - ax) * ay + H[(j + 1) * w + i + 1] * ax * ay) * 0.1;
}
const groundAt = (x, y) => Math.max(hAt(x, y), 0);

// ------------------------------------------------------------------ ground texture
const PAL = {
  day: {
    land: '#e4dfd3', residential: '#e2dccf', industrial: '#d8d5cf', school: '#e7dac8', beach: '#efdfb3', pitch: '#9fc487',
    parking: '#d2d0cb', square: '#efe9dd', water: '#86b6d1', sea: '#7eaecb', pier: '#cfcac0',
    road: '#fbfaf6', roadCase: '#c9c2b5', major: '#fff4d6', majorCase: '#d2bf98', motor: '#b3b5b8', motorCase: '#86898e', foot: '#f4efe4', rail: '#8d8a86', waterway: '#86b6d1',
    green: {
      spring: { park: '#b4d88a', forest: '#7cad5c', scrub: '#bacb8c' },
      summer: { park: '#a5c87d', forest: '#6c9752', scrub: '#bdb983' },
      autumn: { park: '#bcc27e', forest: '#768c4c', scrub: '#c6b27c' },
      winter: { park: '#b3be98', forest: '#698858', scrub: '#b9b598' },
    },
  },
  night: {
    land: '#3a3d45', residential: '#3b3e46', industrial: '#36383e', school: '#3e3f48', beach: '#5e5746', pitch: '#2f4434',
    parking: '#404148', square: '#5a503f', water: '#1b3352', sea: '#18304f', pier: '#6a645b',
    road: '#9a7d4e', roadCase: '#4a4234', major: '#c49a58', majorCase: '#5a4a33', motor: '#6b6c70', motorCase: '#2c2d31', foot: '#5e5242', rail: '#55525a', waterway: '#1f3a5c',
    green: { spring: { park: '#223325', forest: '#1b291e', scrub: '#2a3127' }, summer: { park: '#223325', forest: '#1b291e', scrub: '#2a3127' },
      autumn: { park: '#2b3123', forest: '#202a1c', scrub: '#2e3026' }, winter: { park: '#2a3029', forest: '#1d2820', scrub: '#2e3029' } },
  },
};
const MAJOR = new Set(['primary', 'secondary', 'primary_link', 'secondary_link']);
const MOTOR = new Set(['motorway', 'trunk', 'motorway_link', 'trunk_link']); // autopista / autovia: grey asphalt
const FOOT = new Set(['footway', 'path', 'cycleway', 'steps', 'track']);

let groundCanvas, groundTex, mapData;
function drawGround() {
  const P = state.night ? PAL.night : PAL.day;
  const G = P.green[state.season];
  const cv = groundCanvas, ctx = cv.getContext('2d');
  const s = cv.width / (BX1 - BX0);
  const X = (x) => (x - BX0) * s, Y = (y) => (BY1 - y) * s;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = P.land; ctx.fillRect(0, 0, cv.width, cv.height);
  const poly = (rings) => {
    ctx.beginPath();
    for (const r of rings) { ctx.moveTo(X(r[0]), Y(r[1])); for (let i = 2; i < r.length; i += 2) ctx.lineTo(X(r[i]), Y(r[i + 1])); ctx.closePath(); }
  };
  const colorOf = (c) => G[c] || P[c] || P.land;
  for (const a of mapData.areas) { ctx.fillStyle = colorOf(a.c); poly(a.r); ctx.fill('evenodd'); }
  for (const r of mapData.sea) { ctx.fillStyle = P.sea; poly([r]); ctx.fill(); }
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const line = (p) => { ctx.beginPath(); ctx.moveTo(X(p[0]), Y(p[1])); for (let i = 2; i < p.length; i += 2) ctx.lineTo(X(p[i]), Y(p[i + 1])); };
  for (const w of mapData.waterways) { ctx.strokeStyle = P.waterway; ctx.lineWidth = Math.max(1, (w.k === 'river' ? 14 : 4) * s); line(w.p); ctx.stroke(); }
  // footways
  for (const r of mapData.roads) if (FOOT.has(r.k)) { ctx.strokeStyle = P.foot; ctx.lineWidth = Math.max(1, r.w * s); line(r.p); ctx.stroke(); }
  // casings then fills
  const rank = (r) => MOTOR.has(r.k) ? 2 : MAJOR.has(r.k) ? 1 : 0;
  const car = mapData.roads.filter(r => !FOOT.has(r.k)).sort((a, b) => rank(a) - rank(b));
  const cs = ['roadCase', 'majorCase', 'motorCase'], fs = ['road', 'major', 'motor'];
  for (const r of car) { ctx.strokeStyle = P[cs[rank(r)]]; ctx.lineWidth = Math.max(1.5, (r.w + 1.6) * s); line(r.p); ctx.stroke(); }
  for (const r of car) { ctx.strokeStyle = P[fs[rank(r)]]; ctx.lineWidth = Math.max(1, r.w * s); line(r.p); ctx.stroke(); }
  // rails
  for (const r of mapData.rails) {
    ctx.strokeStyle = P.rail; ctx.lineWidth = Math.max(1, 4 * s); line(r.p); ctx.stroke();
    ctx.strokeStyle = state.night ? '#5d5a60' : '#b9b4ab'; ctx.lineWidth = Math.max(0.5, 1.2 * s); line(r.p); ctx.stroke();
  }
  if (groundTex) groundTex.needsUpdate = true;
}

// ------------------------------------------------------------------ terrain + base + sea
let terrain;
function buildTerrain() {
  const { w, h, res, x0, y0 } = TG;
  const pos = new Float32Array(w * h * 3), uv = new Float32Array(w * h * 2);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const k = j * w + i, x = x0 + i * res, y = y0 + j * res;
    pos[k * 3] = x; pos[k * 3 + 1] = H[k] * 0.1; pos[k * 3 + 2] = -y;
    uv[k * 2] = (x - BX0) / (BX1 - BX0); uv[k * 2 + 1] = (y - BY0) / (BY1 - BY0);
  }
  const idx = new Uint32Array((w - 1) * (h - 1) * 6); let n = 0;
  for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    idx[n++] = a; idx[n++] = b; idx[n++] = c; idx[n++] = b; idx[n++] = d; idx[n++] = c;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  const maxT = renderer.capabilities.maxTextureSize;
  const H_PX = Math.min(isTouch ? 4096 : 8192, maxT);
  const aspect = (BX1 - BX0) / (BY1 - BY0);
  groundCanvas = document.createElement('canvas');
  groundCanvas.height = H_PX; groundCanvas.width = Math.round(H_PX * aspect);
  drawGround();
  groundTex = new THREE.CanvasTexture(groundCanvas);
  groundTex.colorSpace = THREE.SRGBColorSpace;
  groundTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  groundTex.generateMipmaps = true;
  groundTex.minFilter = THREE.LinearMipmapLinearFilter;
  terrain = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: groundTex }));
  terrain.receiveShadow = true;
  scene.add(terrain);

  // sea: rectangle over the model
  const seaG = new THREE.PlaneGeometry(BX1 - BX0, BY1 - BY0).rotateX(-Math.PI / 2).translate((BX0 + BX1) / 2, 0, -(BY0 + BY1) / 2);
  // sea plane masked with the OSM coastline (crisp shore instead of the 10 m terrain grid)
  const mc = document.createElement('canvas'); mc.height = 4096; mc.width = Math.round(4096 * aspect);
  { const x = mc.getContext('2d'), s = mc.width / (BX1 - BX0); x.fillStyle = '#000'; x.fillRect(0, 0, mc.width, mc.height); x.fillStyle = '#fff';
    for (const r of mapData.sea) { x.beginPath(); x.moveTo((r[0] - BX0) * s, (BY1 - r[1]) * s); for (let i = 2; i < r.length; i += 2) x.lineTo((r[i] - BX0) * s, (BY1 - r[i + 1]) * s); x.closePath(); x.fill(); } }
  const mask = new THREE.CanvasTexture(mc);
  sea = new THREE.Mesh(seaG.translate(0, 1.6, 0), new THREE.MeshPhongMaterial({ color: 0x6fa6c6, shininess: 90, specular: 0x556677, transparent: true, opacity: 0.95, alphaMap: mask, alphaTest: 0.5 }));
  sea.receiveShadow = true;
  scene.add(sea);

  // base / skirt (physical model look)
  const skirt = [], BOT = -60;
  const edge = (pts) => { for (let i = 0; i < pts.length - 1; i++) { const [ax, ay] = pts[i], [bx, by] = pts[i + 1]; const ha = Math.max(hAt(ax, ay), 0), hb = Math.max(hAt(bx, by), 0); skirt.push(ax, BOT, -ay, bx, BOT, -by, bx, hb, -by, ax, BOT, -ay, bx, hb, -by, ax, ha, -ay); } };
  const N = 200; const side = (x0_, y0_, x1_, y1_) => Array.from({ length: N + 1 }, (_, k) => [x0_ + (x1_ - x0_) * k / N, y0_ + (y1_ - y0_) * k / N]);
  const ex0 = x0, ey0 = y0, ex1 = x0 + (w - 1) * res, ey1 = y0 + (h - 1) * res;
  edge(side(ex0, ey0, ex1, ey0)); edge(side(ex1, ey0, ex1, ey1)); edge(side(ex1, ey1, ex0, ey1)); edge(side(ex0, ey1, ex0, ey0));
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(skirt, 3)); sg.computeVertexNormals();
  const skirtMesh = new THREE.Mesh(sg, new THREE.MeshLambertMaterial({ color: 0x9a8670, side: THREE.DoubleSide }));
  scene.add(skirtMesh);
  // table
  const table = new THREE.Mesh(new THREE.PlaneGeometry(200000, 200000).rotateX(-Math.PI / 2).translate(0, BOT, 0), new THREE.MeshLambertMaterial({ color: 0xcfd9df }));
  scene.add(table); tableMesh = table;
}
let sea, tableMesh;

// ------------------------------------------------------------------ piers / breakwaters
function buildPiers() {
  const pos = [];
  for (const a of mapData.areas) {
    if (a.c !== 'pier') continue;
    const pts = []; const r = a.r[0];
    for (let i = 0; i < r.length - 2; i += 2) pts.push(new THREE.Vector2(r[i], r[i + 1]));
    if (pts.length < 3) continue;
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const top = Math.max(hAt(cx, cy), 0) + 2.2, bot = -4;
    for (let i = 0; i < pts.length; i++) { const A = pts[i], B = pts[(i + 1) % pts.length]; pos.push(A.x, bot, -A.y, B.x, bot, -B.y, A.x, top, -A.y, B.x, bot, -B.y, B.x, top, -B.y, A.x, top, -A.y); }
    let tris = []; try { tris = THREE.ShapeUtils.triangulateShape(pts, []); } catch (e) { }
    for (const t of tris) { const [A, B, C] = t.map(i => pts[i]); const cr = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x); const o = cr > 0 ? [A, B, C] : [A, C, B]; for (const p of o) pos.push(p.x, top, -p.y); }
  }
  if (!pos.length) return;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xd3cdc2 })); m.castShadow = m.receiveShadow = true; scene.add(m);
}

let _glow;
function glowTex() {
  if (_glow) return _glow;
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); return (_glow = new THREE.CanvasTexture(c));
}
// ------------------------------------------------------------------ trees, traffic, rail, street lamps
let trees, traffic, rail, lampPts, chunks = [], bMat;
const CAR_K = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);
function buildLamps() {
  const lamps = [], o = {};
  for (const r of mapData.roads) {
    if (!CAR_K.has(r.k) && r.k !== 'pedestrian' && r.k !== 'living_street') continue;
    const pts = []; for (let i = 0; i < r.p.length; i += 2) pts.push([r.p[i], r.p[i + 1]]);
    const pl = polyline(pts);
    for (let s = 12; s < pl.len; s += 28) { sampleAt(pl, s, o); const side = (s / 28 | 0) % 2 ? 1 : -1; const off = r.w / 2 + 0.5; const x = o.x - o.dy * off * side, y = o.y + o.dx * off * side; lamps.push(x, groundAt(x, y) + 7.5, -y); }
  }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(lamps, 3));
  lampPts = new THREE.Points(pg, new THREE.PointsMaterial({ size: 14, color: 0xffb35c, map: glowTex(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(lampPts);
}

// ------------------------------------------------------------------ landmarks
let landmarks = [];
const labelsEl = document.getElementById('labels');
function buildLandmarks(list) {
  landmarks = list;
  const ul = document.getElementById('lm-list');
  ul.innerHTML = '';
  for (const lm of list) {
    lm.z = groundAt(lm.x, lm.y);
    const li = document.createElement('li');
    li.innerHTML = `<button><b></b><span></span></button>`;
    li.querySelector('b').textContent = lm.name; li.querySelector('span').textContent = lm.school ? `${T().by} ${lm.school}` : '';
    li.querySelector('button').onclick = () => { flyTo(lm.x, lm.y, lm.view || 320); showLandmark(lm); if (innerWidth < 700) togglePanel(false); };
    ul.appendChild(li);
    const el = document.createElement('div'); el.className = 'lbl'; el.textContent = lm.name; el.onclick = () => { flyTo(lm.x, lm.y, lm.view || 320); showLandmark(lm); };
    labelsEl.appendChild(el); lm.el = el;
    if (lm.model === 'xemeneies') buildChimneys(lm);
  }
}
function buildChimneys(lm) {
  // Les Tres Xemeneies (former Sant Adrià power station), ~200 m tall
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0xd8d2c8 }), band = new THREE.MeshLambertMaterial({ color: 0xb8432f });
  const ch = (meta.chimneys || []).filter(c => Math.hypot(c[0] - lm.x, c[1] - lm.y) < 600);
  const offs = ch.length ? ch.map(c => [c[0] - lm.x, c[1] - lm.y, c[2]]) : [[-55, 0, 200], [0, 0, 200], [55, 0, 200]];
  for (const [ox, oy] of offs) {
    const x = lm.x + ox, y = lm.y + oy, z = groundAt(x, y);
    const c = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 8.5, 200, 16).translate(0, 100, 0), mat); c.position.set(x, z, -y); c.castShadow = true; g.add(c);
    const b = new THREE.Mesh(new THREE.CylinderGeometry(4.35, 4.9, 14, 16).translate(0, 190, 0), band); b.position.copy(c.position); g.add(b);
  }
  lm.y3 = 210; scene.add(g);
}
const card = document.getElementById('card');
function showCard(html) { card.innerHTML = `<button class="close">×</button>` + html; card.classList.remove('hidden'); card.querySelector('.close').onclick = () => card.classList.add('hidden'); }
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function showLandmark(lm) {
  const desc = lm.desc && (lm.desc[state.lang] || lm.desc.ca);
  showCard(`<h3>${esc(lm.name)}</h3>${lm.school ? `<div class="meta">${esc(T().by)} ${esc(lm.school)} · Menuda Badalona</div>` : ''}${desc ? `<p>${esc(desc)}</p>` : ''}${lm.url ? `<p><a href="${encodeURI(lm.url)}" target="_blank" rel="noopener">⬇ ${esc(T().kit)}</a></p>` : ''}`);
}

// ------------------------------------------------------------------ camera helpers
const sph = new THREE.Spherical();
function getView() { const off = camera.position.clone().sub(controls.target); sph.setFromVector3(off); return { x: controls.target.x, y: -controls.target.z, d: sph.radius, p: sph.phi, a: sph.theta }; }
function setView(v) {
  const z = groundAt(v.x, v.y);
  controls.target.set(v.x, z, -v.y);
  sph.set(v.d, Math.max(0.0001, Math.min(controls.maxPolarAngle, v.p)), v.a);
  camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph));
  controls.update();
}
let anim = null;
function animateTo(to, ms = 1300) {
  const from = getView();
  let da = to.a - from.a; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
  anim = { from, to: { ...to, a: from.a + da }, t0: performance.now(), ms };
}
function flyTo(x, y, d, p, a) { const v = getView(); animateTo({ x, y, d: d ?? v.d, p: p ?? Math.min(v.p, 1.0), a: a ?? v.a }); }
function stepAnim(now) {
  if (!anim) return;
  let t = Math.min(1, (now - anim.t0) / anim.ms); const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const f = anim.from, to = anim.to; const L = (a, b) => a + (b - a) * e;
  // arc: zoom out a bit in the middle of long flights
  const dist = Math.hypot(to.x - f.x, to.y - f.y); const lift = Math.sin(Math.PI * e) * Math.min(dist * 0.6, 3000) * (dist > 400 ? 1 : 0);
  setView({ x: L(f.x, to.x), y: L(f.y, to.y), d: Math.exp(L(Math.log(f.d), Math.log(to.d))) + lift, p: L(f.p, to.p), a: L(f.a, to.a) });
  if (t >= 1) anim = null;
}

// ------------------------------------------------------------------ picking
const ray = new THREE.Raycaster(); const ndc = new THREE.Vector2();
function pickAt(cx, cy, withTerrain) {
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1); ray.setFromCamera(ndc, camera);
  const objs = withTerrain ? [...chunks, terrain, sea] : [...chunks, ...(trees ? trees.meshes() : [])];
  return ray.intersectObjects(objs, false)[0];
}
function onClick(cx, cy) {
  const hit = pickAt(cx, cy, false);
  if (hit && hit.object.userData.trees) { showTree(hit.object.userData.trees[hit.instanceId]); return; }
  if (!hit || !hit.object.userData.info) { card.classList.add('hidden'); return; }
  const info = hit.object.userData.info; const fi = hit.faceIndex;
  let lo = 0, hi = info.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (info[m].startTri <= fi) lo = m; else hi = m - 1; }
  const b = info[lo];
  const yr = b.year > 1000 ? `<p>${esc(T().built)} ${b.year}</p>` : '';
  showCard(`<h3>${esc(T().uses[b.use] || T().building)}</h3><p>${esc(T().floors(b.floors))} · ${esc(T().height)} ${Math.round(b.h)} m</p>${yr}<div class="meta">${esc(T().fromCadastre)}</div>`);
}
function showTree(i) {
  const t = trees.info(i);
  const name = t.ca || t.species;
  const title = name ? name : T().treeKinds[t.cls];
  const sub = t.ca && t.species ? `<p><i>${esc(t.species)}</i></p>` : '';
  const src = t.kind === 0 ? T().treeOSM : T().treeApprox;
  showCard(`<h3>${esc(title)}</h3>${sub}<p>${esc(T().height)} ${Math.round(t.h)} m${t.lidar ? ' (LiDAR)' : ''}</p><div class="meta">${esc(src)}</div>`);
}
function zoomAtScreen(cx, cy, factor) {
  const hit = pickAt(cx, cy, true); const v = getView();
  if (hit) flyTo(hit.point.x, -hit.point.z, Math.max(controls.minDistance, v.d * factor), v.p, v.a);
  else animateTo({ ...v, d: v.d * factor }, 500);
}

const cvs = renderer.domElement;
let down = null;
cvs.addEventListener('pointerdown', (e) => { anim = null; down = { x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType }; });
cvs.addEventListener('pointerup', (e) => {
  if (!down) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); const dt = performance.now() - down.t;
  if (moved < 6 && dt < 350 && e.button === 0 && touchCount <= 1) {
    if (down.type === 'touch') {
      const now = performance.now();
      if (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) { zoomAtScreen(e.clientX, e.clientY, 0.45); lastTap = null; return; }
      lastTap = { t: now, x: e.clientX, y: e.clientY };
    }
    onClick(e.clientX, e.clientY);
  }
  down = null;
});
let lastTap = null, touchCount = 0, twoTap = null;
cvs.addEventListener('touchstart', (e) => { touchCount = e.touches.length; if (e.touches.length === 2) twoTap = { t: performance.now(), x: (e.touches[0].clientX + e.touches[1].clientX) / 2, y: (e.touches[0].clientY + e.touches[1].clientY) / 2, moved: false }; }, { passive: true });
cvs.addEventListener('touchmove', (e) => { if (twoTap && e.touches.length === 2) { const x = (e.touches[0].clientX + e.touches[1].clientX) / 2, y = (e.touches[0].clientY + e.touches[1].clientY) / 2; if (Math.hypot(x - twoTap.x, y - twoTap.y) > 10) twoTap.moved = true; } }, { passive: true });
cvs.addEventListener('touchend', (e) => {
  if (twoTap && e.touches.length === 0 && !twoTap.moved && performance.now() - twoTap.t < 280) { const v = getView(); animateTo({ ...v, d: Math.min(controls.maxDistance, v.d * 2) }, 500); }
  if (e.touches.length === 0) { twoTap = null; setTimeout(() => touchCount = 0, 50); }
}, { passive: true });
cvs.addEventListener('dblclick', (e) => zoomAtScreen(e.clientX, e.clientY, 0.45));
cvs.addEventListener('contextmenu', (e) => e.preventDefault());

const keys = new Set();
addEventListener('keydown', (e) => { if (e.target.tagName === 'INPUT') return; keys.add(e.key.toLowerCase()); });
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
function stepKeys(dt) {
  if (!keys.size) return;
  const v = getView(); const sp = v.d * 0.9 * dt * (keys.has('shift') ? 2.5 : 1);
  let fx = 0, fy = 0; if (keys.has('w') || keys.has('arrowup')) fy += 1; if (keys.has('s') || keys.has('arrowdown')) fy -= 1; if (keys.has('d') || keys.has('arrowright')) fx += 1; if (keys.has('a') || keys.has('arrowleft')) fx -= 1;
  let rot = 0; if (keys.has('q')) rot -= 1; if (keys.has('e')) rot += 1;
  if (!fx && !fy && !rot) return; anim = null;
  // camera azimuth a: camera offset dir = (sin a, cos a) in (X,Z); forward (towards target) in local x,y = (-sin a, +cos a)
  const fwdX = -Math.sin(v.a), fwdY = Math.cos(v.a), rgtX = Math.cos(v.a), rgtY = Math.sin(v.a);
  setView({ ...v, x: v.x + (fwdX * fy + rgtX * fx) * sp, y: v.y + (fwdY * fy + rgtY * fx) * sp, a: v.a + rot * dt * 1.2 });
}

// ------------------------------------------------------------------ UI
const $ = (id) => document.getElementById(id);
function applyLang() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll('[data-i18n]').forEach(el => { const v = T()[el.dataset.i18n]; if (typeof v === 'string') el.textContent = v; });
  document.querySelectorAll('[data-i18n-title]').forEach(el => el.title = T()[el.dataset.i18nTitle]);
  document.querySelectorAll('#langs button').forEach(b => b.classList.toggle('on', b.dataset.lang === state.lang));
  $('about-body').innerHTML = T().aboutHtml;
  if (landmarks.length) buildLandmarksText();
  updateWxUI();
}
function buildLandmarksText() { const lis = document.querySelectorAll('#lm-list li'); landmarks.forEach((lm, i) => { const s = lis[i]?.querySelector('span'); if (s) s.textContent = lm.school ? `${T().by} ${lm.school}` : ''; }); }
document.querySelectorAll('#langs button').forEach(b => b.onclick = () => { state.lang = b.dataset.lang; applyLang(); });
document.querySelectorAll('#seasons button').forEach(b => b.onclick = () => setSeason(b.dataset.season));
function setSeason(s) { state.season = s; document.querySelectorAll('#seasons button').forEach(b => b.classList.toggle('on', b.dataset.season === s)); if (groundCanvas) { drawGround(); trees && trees.applySeason(s); } }
// ------------------------------------------------------------------ time of day + weather
// The model follows the clock in Badalona (sun position computed locally) and, where the host allows it,
// the current weather from Open-Meteo. Both can be set by hand in the clock panel.
$('btn-night').onclick = () => setNight(!state.night);
function setNight(n) { state.timeMode = 'manual'; state.hour = n ? 22 : 12; applyLighting(); }
const C = (h) => new THREE.Color(h);
const SKYC = {
  day: [C('#8fb8d8'), C('#c4d9e8'), C('#e4ecef')], grey: [C('#8e98a3'), C('#b2bac2'), C('#cdd2d6')],
  dusk: [C('#5a73a5'), C('#e3a47f'), C('#f6cf9e')], night: [C('#03060d'), C('#0b1324'), C('#1b2538')], nightGrey: [C('#0c0f15'), C('#161b25'), C('#232934')],
};
const env = { dayF: 1, warm: 0, hour: 12, hemiI: 1.25, sunDir: SUN_DIR.clone() };
let wx = weatherParams('clear'), liveWx = null, liveWxState = 'pending', weather = null;
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp3 = (A, B, t) => A.map((c, i) => c.clone().lerp(B[i], t));
function applyLighting(force) {
  const live = state.timeMode === 'live';
  env.hour = live ? madridHour() : state.hour;
  const sp = sunPosition(live ? Date.now() : msAtMadridHour(state.hour)), altD = sp.alt * 180 / Math.PI;
  const dayF = sstep(-7, 3, altD), warm = dayF * (1 - sstep(3, 20, altD));
  const ov = Math.min(1, wx.cloud * 0.75 + (wx.rain ? 0.2 : 0) + wx.fog * 0.3); // how overcast
  env.dayF = dayF; env.warm = warm;
  // real sun bearing; elevation kept above 7° so shadows stay inside the shadow camera. Below the horizon: moonlight
  if (altD > -3) { const e = Math.max(sp.alt, 7 * Math.PI / 180); env.sunDir.set(Math.cos(e) * Math.sin(sp.bearing), Math.sin(e), -Math.cos(e) * Math.cos(sp.bearing)); }
  else env.sunDir.copy(SUN_DIR);
  const n = dayF < 0.5;
  if (n !== state.night || force) {
    state.night = n; document.body.classList.toggle('night', n);
    if (groundCanvas) drawGround(); if (traffic) traffic.setNight(n);
  }
  $('btn-night').classList.toggle('on', n); $('btn-night').textContent = n ? '☀️' : '🌙';
  nightU.value = 1 - dayF;
  let d = lerp3(SKYC.day, SKYC.grey, ov); d = lerp3(d, SKYC.dusk, warm * (1 - ov * 0.7));
  const sky = lerp3(lerp3(SKYC.night, SKYC.nightGrey, ov), d, dayF);
  paintSky(sky); scene.fog.color.copy(sky[2]);
  hemi.color.copy(C('#4a5a80')).lerp(C('#dfeaf5').lerp(C('#ffdcbc'), warm * 0.5), dayF);
  hemi.groundColor.copy(C('#1a1a22')).lerp(C('#8b8170'), dayF);
  env.hemiI = hemi.intensity = 0.95 + dayF * (0.3 + ov * 0.45);
  sun.color.copy(C('#8fa6d9')).lerp(C('#fff1dc').lerp(C('#ff9f55'), warm * 0.85).lerp(C('#e6ebf0'), ov * 0.6), dayF);
  sun.intensity = Math.max(2.5 * sstep(-2, 10, altD) * (1 - 0.82 * Math.pow(ov, 1.3)), 0.35 * (1 - dayF));
  if (sea) sea.material.color.copy(C('#1a3354')).lerp(C('#6fa6c6').lerp(C('#687f8c'), ov), dayF);
  if (tableMesh) tableMesh.material.color.copy(C('#111827')).lerp(C('#cfd9df').lerp(C('#b7bec3'), ov), dayF);
  if (lampPts) { lampPts.visible = dayF < 0.7; lampPts.material.opacity = Math.min(1, (1 - dayF) * 1.6); }
  updateWxUI();
}
function applyWeather() {
  const kind = state.wxMode === 'live' ? (liveWx ? liveWx.kind : 'clear') : state.wxMode;
  wx = weatherParams(kind, state.wxMode === 'live' ? liveWx : null);
  if (weather) weather.set(wx);
  applyLighting();
}
let wxTries = 0;
async function refreshLiveWeather() {
  try { liveWx = await fetchLiveWeather(); liveWxState = 'ok'; wxTries = 0; }
  catch (e) { // blocked (artifact viewer), offline, or too slow while the city loads: retry twice
    if (liveWxState !== 'ok') liveWxState = 'off';
    if (++wxTries < 3) setTimeout(refreshLiveWeather, 30000);
  }
  if (state.wxMode === 'live') applyWeather(); else updateWxUI();
}
setInterval(refreshLiveWeather, 10 * 60 * 1000);
setInterval(() => { if (state.timeMode === 'live') applyLighting(); }, 20000);

const wxPanel = $('panel-wx');
$('btn-wx').onclick = () => wxPanel.classList.toggle('hidden');
wxPanel.querySelector('.close').onclick = () => wxPanel.classList.add('hidden');
$('wx-live').onclick = () => { state.timeMode = 'live'; state.wxMode = 'live'; if (liveWxState !== 'ok') refreshLiveWeather(); applyWeather(); };
$('wx-slider').oninput = (e) => { state.timeMode = 'manual'; state.hour = +e.target.value; applyLighting(); };
$('wx-kinds').innerHTML = KINDS.map(k => `<button data-wx="${k}">${ICON[k]}</button>`).join('');
$('wx-kinds').querySelectorAll('button').forEach(b => b.onclick = () => { state.wxMode = b.dataset.wx; applyWeather(); });
function updateWxUI() {
  const t = T(), live = state.timeMode === 'live' && state.wxMode === 'live';
  const temp = state.wxMode === 'live' && liveWx && liveWx.temp != null ? ` ${Math.round(liveWx.temp)}°` : '';
  const icon = wx.kind === 'clear' && env.dayF < 0.5 ? '🌙' : wx.kind === 'cloudy' && env.dayF < 0.5 ? '☁️' : ICON[wx.kind];
  $('btn-wx').textContent = `${fmtHour(env.hour)} ${icon}${temp}`;
  $('btn-wx').classList.toggle('live', live);
  $('wx-hour').textContent = fmtHour(env.hour) + (state.timeMode === 'live' ? ` · ${t.now}` : '');
  if (state.timeMode === 'live') $('wx-slider').value = env.hour;
  $('wx-live').classList.toggle('on', live);
  $('wx-kinds').querySelectorAll('button').forEach(b => { b.classList.toggle('on', b.dataset.wx === wx.kind); b.title = t.wx[b.dataset.wx]; });
  $('wx-kind').textContent = t.wx[wx.kind] + (state.wxMode === 'live' ? (liveWxState === 'ok' ? ` · ${t.now}` : '') : '');
  $('wx-status').textContent = liveWxState === 'ok' ? t.wxLive(liveWx) : liveWxState === 'off' ? t.wxOff : '…';
}
const panel = $('panel-landmarks');
function togglePanel(show) { panel.classList.toggle('hidden', !show); }
$('btn-landmarks').onclick = () => togglePanel(panel.classList.contains('hidden'));
panel.querySelector('.close').onclick = () => togglePanel(false);
$('btn-about').onclick = $('attrib-more').onclick = (e) => { e.preventDefault(); $('about').classList.remove('hidden'); };
$('about').onclick = (e) => { if (e.target.id === 'about' || e.target.classList.contains('close')) $('about').classList.add('hidden'); };
$('compass').onclick = () => { const v = getView(); animateTo({ ...v, a: 0 }, 700); };
$('btn-2d').onclick = () => { const v = getView(); const flat = v.p < 0.05; animateTo({ ...v, p: flat ? 0.9 : 0.0001, a: flat ? v.a : 0 }, 800); };
$('btn-zin').onclick = () => { const v = getView(); animateTo({ ...v, d: Math.max(controls.minDistance, v.d * 0.55) }, 450); };
$('btn-zout').onclick = () => { const v = getView(); animateTo({ ...v, d: Math.min(controls.maxDistance, v.d * 1.8) }, 450); };
let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 1800); }
function viewHash() { const v = getView(); return `v=${v.x.toFixed(0)},${v.y.toFixed(0)},${v.d.toFixed(0)},${(v.p * 180 / Math.PI).toFixed(1)},${(v.a * 180 / Math.PI).toFixed(1)}&s=${state.season}&t=${state.timeMode === 'live' ? 'live' : state.hour}&w=${state.wxMode}&l=${state.lang}`; }
$('btn-share').onclick = async () => {
  const url = location.origin + location.pathname + '#' + viewHash();
  try { history.replaceState(null, '', '#' + viewHash()); } catch (e) { }
  try { if (navigator.share && isTouch) { await navigator.share({ title: 'Badalona Maqueta Virtual', url }); return; } await navigator.clipboard.writeText(url); toast(T().copied); }
  catch (e) { toast(url); }
};
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); if (composer) composer.setSize(innerWidth, innerHeight); });

// ------------------------------------------------------------------ adaptive quality
let pf = { t: 0, n: 0, settle: 2 };
function perf(dt) {
  if (params.get('q') || quality === 'low') return;
  if (pf.settle > 0) { pf.settle -= dt; return; }
  pf.t += dt; pf.n++;
  if (pf.t > 3) {
    const fps = pf.n / pf.t; pf.t = 0; pf.n = 0;
    if (fps < 28) { setQuality(quality === 'high' ? 'mid' : 'low'); pf.settle = 2; console.info('quality ->', quality, fps.toFixed(1)); }
  }
}

// ------------------------------------------------------------------ frame
const needle = document.getElementById('needle');
const tmpV = new THREE.Vector3();
let last = performance.now(), hashT = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  stepAnim(now); stepKeys(dt);
  controls.update();
  // keep pivot on the ground
  if (!anim && TG) {
    const gz = groundAt(controls.target.x, -controls.target.z); const dz = (gz - controls.target.y) * Math.min(1, dt * 6);
    controls.target.y += dz; camera.position.y += dz;
    const cz = groundAt(camera.position.x, -camera.position.z) + 4; if (camera.position.y < cz) camera.position.y = cz;
  }
  const v = getView();
  camera.near = Math.max(0.5, v.d / 400); camera.far = Math.max(30000, v.d * 12); camera.updateProjectionMatrix();
  if (wx.kind === 'fog') { scene.fog.near = v.d * 0.25; scene.fog.far = v.d * 2 + 700; }
  else { const k = 1 - Math.min(0.6, wx.fog * 0.6 + wx.rain * 0.2); scene.fog.near = (v.d * 2.2 + 1500) * k; scene.fog.far = (v.d * 7 + 12000) * k; }
  needle.setAttribute('transform', `rotate(${(-v.a * 180 / Math.PI).toFixed(1)} 20 20)`);
  document.getElementById('btn-2d').textContent = v.p < 0.05 ? '3D' : '2D';
  // sun & shadows follow the view
  const ext = Math.min(Math.max(v.d * 1.3, 200), 3000);
  sun.target.position.copy(controls.target); sun.position.copy(controls.target).addScaledVector(env.sunDir, 4000);
  const sc = sun.shadow.camera; if (sc.right !== ext) { sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 100; sc.far = 9000; sc.updateProjectionMatrix(); }
  if (traffic) traffic.update(dt);
  if (rail) rail.update(dt);
  if (trees) trees.update(camera.position);
  if (weather) { const fl = weather.update(dt, controls.target, v.d, env.dayF, v.d); hemi.intensity = env.hemiI + fl * 2.2; }
  if (gtao) { const r = Math.min(Math.max(v.d * 0.012, 2.5), 30); gtao.updateGtaoMaterial({ radius: r, thickness: r * 0.8 }); }
  perf(dt);
  // labels (closest first, hide overlapping ones)
  const placed = [];
  for (const lm of landmarks) lm._d = camera.position.distanceTo(tmpV.set(lm.x, lm.z, -lm.y));
  for (const lm of [...landmarks].sort((a, b) => a._d - b._d)) {
    tmpV.set(lm.x, lm.z + (lm.y3 || 30), -lm.y).project(camera);
    const dist = camera.position.distanceTo(tmpV.set(lm.x, lm.z, -lm.y));
    const vis = tmpV.set(lm.x, lm.z + (lm.y3 || 30), -lm.y).project(camera).z < 1 && Math.abs(tmpV.x) < 1.1 && Math.abs(tmpV.y) < 1.1 && dist < 7000;
    if (!vis) { lm.el.style.display = 'none'; continue; }
    const sx = (tmpV.x + 1) / 2 * innerWidth, sy = (1 - tmpV.y) / 2 * innerHeight; const s = Math.max(0.7, Math.min(1, 1600 / dist));
    lm.w = lm.w || lm.el.offsetWidth || 120;
    const bw = lm.w * s / 2 + 4, bh = 24 * s;
    if (placed.some(r => Math.abs(r[0] - sx) < r[2] + bw && Math.abs(r[1] - sy) < bh)) { lm.el.style.display = 'none'; continue; }
    placed.push([sx, sy, bw]);
    lm.el.style.display = '';
    lm.el.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -100%) scale(${s.toFixed(2)})`;
    lm.el.style.zIndex = String(10000 - Math.round(dist));
  }
  if (quality === 'high' && composer) composer.render(dt); else renderer.render(scene, camera);
  hashT += dt; if (hashT > 1.5 && !anim) { hashT = 0; try { history.replaceState(null, '', '#' + viewHash()); } catch (e) { } }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ boot
async function boot() {
  applyLighting(); applyLang(); setSeason(state.season);
  refreshLiveWeather(); // ask early, before the heavy loading starts
  progress(0, 0.05);
  const [m, hb] = await Promise.all([get('meta.json'), get('terrain.json')]);
  meta = m; [BX0, BY0, BX1, BY1] = meta.bbox;
  // low-poly terrain: every 2nd sample of the 10 m LiDAR grid (20 m, a quarter of the triangles).
  // hAt() reads the same grid, so cars, trees and lamps sit exactly on what is drawn.
  { const T0 = meta.terrain, src = Int16Array.from(hb), w = Math.floor((T0.w - 1) / 2) + 1, h = Math.floor((T0.h - 1) / 2) + 1;
    H = new Int16Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) H[j * w + i] = src[(j * 2) * T0.w + i * 2];
    TG = { ...T0, w, h, res: T0.res * 2 }; }
  const pB = get('buildings.json'), pM = get('map.json'), pT = get('trees.json'), pL = get('landmarks.json').catch(() => []);
  progress(2, 0.2); mapData = await pM; await tick();
  buildTerrain(); buildPiers();
  progress(1, 0.4); await tick();
  const inside = (x, y) => x > TG.x0 + 5 && y > TG.y0 + 5 && x < TG.x0 + (TG.w - 1) * TG.res - 5 && y < TG.y0 + (TG.h - 1) * TG.res - 5;
  const bIdx = await pB;
  bMat = makeBuildingMaterial(nightU);
  const hv0 = params.get('v'); const c0 = hv0 ? hv0.split(',').map(Number) : [150, 0];
  const queue = bIdx.tiles.slice().sort((A, B) => Math.hypot(A[1] - c0[0], A[2] - c0[1]) - Math.hypot(B[1] - c0[0], B[2] - c0[1]));
  const decode = (tile) => tile.b.map(([h, base, col, year, use, fl, rings, roof]) => [h / 10, base / 10, col, year, use, fl,
    rings.map(r => r.map((v, k) => (k % 2 ? tile.o[1] : tile.o[0]) + v / 10)),
    roof ? [roof[0].map((v, k) => k % 3 === 2 ? v / 10 : (k % 3 === 0 ? tile.o[0] : tile.o[1]) + v / 10), roof[1]] : 0])
    .filter(r => r[6][0].every((v, i) => i % 2 || inside(v, r[6][0][i + 1])));
  let loaded = 0; const total = queue.length; const streamEl = $('stream');
  const loadTile = async (t) => { const tile = await get(t[0]); chunks.push(...buildBuildings({ b: decode(tile) }, scene, bMat)); loaded++; streamEl.textContent = `${T().streaming} ${loaded}/${total}`; await tick(); };
  const first = queue.splice(0, 4);
  for (const t of first) await loadTile(t);
  const streamRest = async () => { streamEl.classList.remove('hidden'); const workers = [0, 1, 2].map(async () => { while (queue.length) await loadTile(queue.shift()); }); await Promise.all(workers); streamEl.classList.add('hidden'); };
  progress(3, 0.75); await tick();
  const td = await pT; { const S = td.stride || 4, t = td.t, f = []; for (let i = 0; i < t.length; i += S) if (inside(t[i], t[i + 1])) for (let k = 0; k < S; k++) f.push(t[i + k]); td.t = f; }
  trees = new Trees(scene, td, groundAt); trees.applySeason(state.season);
  progress(4, 0.9); await tick();
  const sh = quality !== 'low';
  traffic = new Traffic(scene, mapData, groundAt, { maxCars: isTouch ? 1500 : 4000, maxBuses: isTouch ? 40 : 80, shadows: sh, glow: glowTex() });
  rail = new Rail(scene, mapData, meta.stations || [], groundAt, { shadows: sh });
  buildLamps();
  setQuality(quality);
  window.__cam = camera; window.__bdn = { rail, traffic, trees, scene, renderer, get weather() { return weather; }, get chunks() { return chunks; }, terrain };
  buildLandmarks(await pL);
  weather = new Weather(scene, meta.bbox, { touch: isTouch }); weather.setShadows(quality !== 'low');
  applyWeather(); applyLighting(true); setSeason(state.season);
  const hv = params.get('v');
  if (hv) { const [x, y, d, p, a] = hv.split(',').map(Number); setView({ x, y, d, p: p * Math.PI / 180, a: a * Math.PI / 180 }); }
  else { setView({ x: 0, y: -400, d: 5200, p: 0.95, a: 0.35 }); animateTo({ x: 150, y: 0, d: 1500, p: 0.98, a: -0.25 }, 3500); }
  progress(4, 1);
  $('loading').classList.add('done');
  requestAnimationFrame(frame);
  streamRest();
}
boot().catch(e => { console.error(e); ldText.textContent = 'Error: ' + e.message; });
