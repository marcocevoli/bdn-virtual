import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------- helpers
export function polyline(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, len: cum[cum.length - 1] };
}
const flatToPts = (p) => { const o = []; for (let i = 0; i < p.length; i += 2) o.push([p[i], p[i + 1]]); return o; };
export function sampleAt(pl, s, out) {
  s = Math.max(0, Math.min(pl.len, s));
  let lo = 0, hi = pl.cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pl.cum[m] <= s) lo = m; else hi = m; }
  const a = pl.pts[lo], b = pl.pts[hi]; const seg = pl.cum[hi] - pl.cum[lo] || 1; const t = (s - pl.cum[lo]) / seg;
  out.x = a[0] + (b[0] - a[0]) * t; out.y = a[1] + (b[1] - a[1]) * t; out.dx = (b[0] - a[0]) / seg; out.dy = (b[1] - a[1]) / seg;
  return out;
}
function colored(geo, hex) { const c = new THREE.Color(hex); const n = geo.attributes.position.count; const a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); return geo; }
const box = (w, h, l, x, y, z, hex) => colored(new THREE.BoxGeometry(w, h, l).translate(x, y, z), hex);

// chain line ways into long continuous lines
function chains(ways) {
  const segs = ways.map(w => flatToPts(w.p)).filter(p => p.length > 1);
  const used = new Set(), out = [];
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 3;
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used.has(s0)) continue;
    let chain = segs[s0].slice(); used.add(s0); let grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < segs.length; i++) {
        if (used.has(i)) continue; const s = segs[i]; const h = chain[0], t = chain[chain.length - 1];
        // only continue smoothly (avoid turning back at switches)
        if (near(t, s[0])) chain = chain.concat(s.slice(1)); else if (near(t, s[s.length - 1])) chain = chain.concat(s.slice().reverse().slice(1));
        else if (near(h, s[s.length - 1])) chain = s.slice(0, -1).concat(chain); else if (near(h, s[0])) chain = s.slice().reverse().slice(0, -1).concat(chain);
        else continue;
        used.add(i); grew = true;
      }
    }
    out.push(polyline(chain));
  }
  return out.sort((a, b) => b.len - a.len);
}

// ---------------------------------------------------------------- road traffic
const DENS = { motorway: 20, trunk: 28, motorway_link: 55, trunk_link: 55, primary: 38, primary_link: 70, secondary: 50, secondary_link: 70, tertiary: 85, tertiary_link: 90, residential: 170, unclassified: 200 };
const SPEED = { motorway: 26, trunk: 21, motorway_link: 15, trunk_link: 15, primary: 12, secondary: 11, tertiary: 10, residential: 7, unclassified: 8 };
const TIER = (k) => /^(motorway|trunk)/.test(k) ? 0 : /^(primary|secondary)/.test(k) ? 1 : 2;
const BUS_K = new Set(['primary', 'secondary', 'tertiary', 'trunk']);
const nodeKey = (x, y) => Math.round(x / 2) + ',' + Math.round(y / 2);
const CAR_COLORS = [0xf2f2f2, 0x1d1f22, 0x9aa1a8, 0x3a4a6b, 0xb33a2e, 0xd9d9d9, 0x5b5f63, 0x2f5c46, 0xe0c25a, 0x6f88a8, 0xf4f4f4, 0x2b2d30];

export class Traffic {
  constructor(scene, mapData, groundAt, opts) {
    this.groundAt = groundAt; this.roads = []; this.nodes = new Map(); this.cars = [];
    for (const r of mapData.roads) {
      if (!(r.k in DENS)) continue;
      const pl = polyline(flatToPts(r.p)); if (pl.len < 8) continue;
      const lanes = Math.max(1, Math.round((r.w - (r.o ? 1 : 2)) / 3.3));
      const s = pl.pts[0], e = pl.pts[pl.pts.length - 1];
      const R = { ...pl, k: r.k, w: r.w, o: r.o, b: r.b, lanes, tier: TIER(r.k), z0: groundAt(s[0], s[1]), z1: groundAt(e[0], e[1]) };
      const id = this.roads.length; this.roads.push(R);
      for (const [pt, end] of [[s, 0], [e, 1]]) { const key = nodeKey(pt[0], pt[1]); if (!this.nodes.has(key)) this.nodes.set(key, []); this.nodes.get(key).push([id, end]); }
    }
    // quotas per road class
    let want = this.roads.map(R => R.len / DENS[R.k]);
    const total = want.reduce((a, b) => a + b, 0), cap = opts.maxCars;
    const f = total > cap ? cap / total : 1;
    const carGeo = mergeGeometries([box(1.8, 0.78, 4.3, 0, 0.62, 0, '#ffffff'), box(1.62, 0.62, 2.25, 0, 1.3, -0.15, '#3a3f46'), box(1.9, 0.3, 4.35, 0, 0.3, 0, '#2a2a2a')]);
    const busGeo = mergeGeometries([box(2.5, 2.2, 12, 0, 1.4, 0, '#d23b33'), box(2.54, 1.0, 11.2, 0, 2.15, 0.1, '#2d3238'), box(2.5, 0.25, 12, 0, 3.0, 0, '#eeeeee')]);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const busRoads = [];
    this.roads.forEach((R, i) => { if (BUS_K.has(R.k)) busRoads.push(i); });
    const spawn = [];
    this.roads.forEach((R, i) => { let n = want[i] * f; n = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0); for (let j = 0; j < n; j++) spawn.push(i); });
    const NB = Math.min(opts.maxBuses, busRoads.length ? opts.maxBuses : 0);
    this.carMesh = new THREE.InstancedMesh(carGeo, mat, Math.max(1, spawn.length));
    this.busMesh = new THREE.InstancedMesh(busGeo, mat, Math.max(1, NB));
    const c = new THREE.Color();
    spawn.forEach((road, i) => {
      const R = this.roads[road];
      this.cars.push(this.newCar(road, Math.random() * R.len, false, i));
      c.setHex(CAR_COLORS[(Math.random() * CAR_COLORS.length) | 0]); this.carMesh.setColorAt(i, c);
    });
    const busLen = busRoads.reduce((a, i) => a + this.roads[i].len, 0);
    for (let j = 0; j < NB; j++) {
      let r = Math.random() * busLen, road = busRoads[0];
      for (const i of busRoads) { r -= this.roads[i].len; if (r <= 0) { road = i; break; } }
      this.cars.push(this.newCar(road, Math.random() * this.roads[road].len, true, j));
    }
    this.carMesh.count = spawn.length; this.busMesh.count = NB;
    for (const m of [this.carMesh, this.busMesh]) { m.castShadow = opts.shadows; m.frustumCulled = false; scene.add(m); }
    // head / tail lights
    const n = this.cars.length * 2, lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const lc = new Float32Array(n * 3); for (let i = 0; i < this.cars.length; i++) { lc.set([1, 0.93, 0.75], i * 6); lc.set([1, 0.15, 0.1], i * 6 + 3); }
    lg.setAttribute('color', new THREE.BufferAttribute(lc, 3));
    this.lights = new THREE.Points(lg, new THREE.PointsMaterial({ size: 7, vertexColors: true, map: opts.glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.lights.frustumCulled = false; scene.add(this.lights);
    this.o = {}; this.d = new THREE.Object3D();
  }
  newCar(road, s, bus, mi) {
    const R = this.roads[road];
    const dir = R.o ? 1 : (Math.random() < 0.5 ? 1 : -1);
    const perDir = R.o ? R.lanes : Math.max(1, Math.floor(R.lanes / 2));
    return { road, s, dir, bus, mi, lane: (Math.random() * perDir) | 0, v: (bus ? 8 : (SPEED[R.k] || 9)) * (0.85 + Math.random() * 0.3) };
  }
  update(dt) {
    const lp = this.lights.geometry.attributes.position.array, o = this.o, d = this.d;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i]; let R = this.roads[c.road];
      c.s += c.v * dt * c.dir;
      if (c.s < 0 || c.s > R.len) {
        const end = c.s > R.len ? 1 : 0, pt = end ? R.pts[R.pts.length - 1] : R.pts[0];
        let opts = (this.nodes.get(nodeKey(pt[0], pt[1])) || []).filter(([id, e]) => id !== c.road && (!this.roads[id].o || e === 0) && (!c.bus || BUS_K.has(this.roads[id].k)));
        const same = opts.filter(([id]) => this.roads[id].tier === R.tier);
        if (same.length && Math.random() < 0.8) opts = same;
        if (opts.length) {
          const [id, e] = opts[(Math.random() * opts.length) | 0]; c.road = id; R = this.roads[id]; c.dir = e === 0 ? 1 : -1; c.s = e === 0 ? 0 : R.len;
          const perDir = R.o ? R.lanes : Math.max(1, Math.floor(R.lanes / 2)); c.lane = Math.min(c.lane, perDir - 1);
          c.v = (c.bus ? 8 : (SPEED[R.k] || 9)) * (0.85 + Math.random() * 0.3);
        } else if (!R.o) { c.dir *= -1; c.s = Math.max(0, Math.min(R.len, c.s)); }
        else { c.s = 0; }
      }
      sampleAt(R, c.s, o);
      const fx = o.dx * c.dir, fy = o.dy * c.dir;
      const perDir = R.o ? R.lanes : Math.max(1, Math.floor(R.lanes / 2));
      const off = R.o ? (c.lane - (perDir - 1) / 2) * 3.2 : (c.lane + 0.5) * Math.min(3.2, R.w / (2 * perDir));
      const x = o.x + fy * off, y = o.y - fx * off;
      const z = R.b ? R.z0 + (R.z1 - R.z0) * (c.s / R.len) + 0.3 : this.groundAt(x, y) + 0.05;
      d.position.set(x, z, -y); d.rotation.set(0, Math.atan2(fx, -fy), 0); d.updateMatrix();
      (c.bus ? this.busMesh : this.carMesh).setMatrixAt(c.mi, d.matrix);
      const half = c.bus ? 6 : 2.15;
      lp[i * 6] = x + fx * half; lp[i * 6 + 1] = z + 0.7; lp[i * 6 + 2] = -(y + fy * half);
      lp[i * 6 + 3] = x - fx * half; lp[i * 6 + 4] = z + 0.8; lp[i * 6 + 5] = -(y - fy * half);
    }
    this.carMesh.instanceMatrix.needsUpdate = true; this.busMesh.instanceMatrix.needsUpdate = true; this.lights.geometry.attributes.position.needsUpdate = true;
  }
  setNight(n) { this.lights.visible = n; }
}

// ---------------------------------------------------------------- trains and trams
function railCarGeo(len, kind) {
  if (kind === 'tram') return mergeGeometries([ // TRAM (Trambesòs): white with green
    box(2.65, 2.0, len, 0, 1.35, 0, '#f2f2ef'), box(2.7, 1.0, len - 1.2, 0, 2.0, 0, '#2b3036'), box(2.7, 0.35, len, 0, 0.55, 0, '#1f9a4a'), box(2.4, 0.4, len * 0.6, 0, 3.55, 0, '#c9ccce')]);
  return mergeGeometries([ // Rodalies (Renfe): white body, dark window band, red stripe
    box(2.95, 3.2, len, 0, 2.15, 0, '#f1f1ee'), box(3.0, 0.95, len - 1.5, 0, 2.6, 0, '#2a2f35'), box(3.0, 0.32, len, 0, 1.25, 0, '#c8102e'), box(2.6, 0.35, len, 0, 3.9, 0, '#b9bcbf')]);
}

export class Rail {
  constructor(scene, mapData, stations, groundAt, opts) {
    this.groundAt = groundAt; this.vehicles = [];
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const setup = (kind, ways, minLen, perKm, cars, carLen, vmax, dwell, loop) => {
      const lines = chains(ways).filter(c => c.len > minLen);
      const stops = stations.filter(s => s[2] === (kind === 'tram' ? 'tram' : 'rail'));
      const veh = [];
      lines.forEach((pl, li) => {
        // project stops onto the line
        pl.stops = [];
        for (const st of stops) {
          let best = 1e9, bs = 0;
          for (let i = 0; i < pl.pts.length - 1; i++) {
            const a = pl.pts[i], b = pl.pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((st[0] - a[0]) * dx + (st[1] - a[1]) * dy) / L2));
            const d = Math.hypot(a[0] + dx * t - st[0], a[1] + dy * t - st[1]);
            if (d < best) { best = d; bs = pl.cum[i] + t * Math.sqrt(L2); }
          }
          if (best < (kind === 'tram' ? 30 : 60)) pl.stops.push(bs);
        }
        pl.stops.sort((a, b) => a - b);
        const n = Math.max(1, Math.round(pl.len / 1000 * perKm));
        for (let j = 0; j < n; j++) veh.push({ pl, s: (j + 0.5) / n * pl.len, dir: li % 2 ? -1 : 1, v: vmax * 0.6, vmax, wait: 0, cars, carLen, loop, dwell, lastStop: -1 });
      });
      if (!veh.length) return;
      const mesh = new THREE.InstancedMesh(railCarGeo(carLen - 0.6, kind), mat, veh.length * cars);
      mesh.castShadow = opts.shadows; mesh.frustumCulled = false; scene.add(mesh);
      for (const v of veh) v.mesh = mesh;
      veh.forEach((v, i) => v.base = i * cars);
      this.vehicles.push(...veh);
    };
    setup('rail', mapData.rails.filter(r => r.k === 'rail'), 1500, 0.45, 5, 20.5, 26, 25, true);
    setup('tram', mapData.rails.filter(r => r.k === 'tram'), 500, 0.8, 4, 8.2, 11, 18, false);
    this.o = {}; this.d = new THREE.Object3D();
  }
  update(dt) {
    const o = this.o, d = this.d, meshes = new Set();
    for (const v of this.vehicles) {
      const pl = v.pl;
      if (v.wait > 0) { v.wait -= dt; }
      else {
        // next stop ahead
        let next = null;
        for (const st of (v.dir > 0 ? pl.stops : [...pl.stops].reverse())) { const ds = (st - v.s) * v.dir; if (ds > 0.5 && st !== v.lastStop) { next = st; break; } }
        const dist = next === null ? 1e9 : (next - v.s) * v.dir;
        const target = Math.min(v.vmax, Math.sqrt(2 * 0.7 * Math.max(dist, 0)) + 0.3);
        v.v += Math.max(-1.5, Math.min(0.8, (target - v.v))) * dt * 2;
        v.s += v.v * dt * v.dir;
        if (next !== null && dist < 1.2 && v.v < 2) { v.wait = v.dwell; v.lastStop = next; v.v = 0; }
        const len = v.cars * v.carLen;
        if (v.loop) { if (v.dir > 0 && v.s > pl.len + len) { v.s = -10; v.lastStop = -1; } if (v.dir < 0 && v.s < -len) { v.s = pl.len + 10; v.lastStop = -1; } }
        else if ((v.dir > 0 && v.s > pl.len - 5) || (v.dir < 0 && v.s < 5 + len)) { v.dir *= -1; v.s = v.dir > 0 ? Math.max(v.s - len, 0) : Math.min(v.s + len, pl.len); v.wait = v.dwell; v.lastStop = -1; }
      }
      for (let k = 0; k < v.cars; k++) {
        const s = v.s - v.dir * (k + 0.5) * v.carLen;
        const vis = s > 0 && s < pl.len;
        sampleAt(pl, s, o);
        d.position.set(o.x, this.groundAt(o.x, o.y) + 0.35, -o.y);
        d.rotation.set(0, Math.atan2(o.dx, -o.dy), 0); d.scale.setScalar(vis ? 1 : 0); d.updateMatrix();
        v.mesh.setMatrixAt(v.base + k, d.matrix);
      }
      meshes.add(v.mesh);
    }
    for (const m of meshes) m.instanceMatrix.needsUpdate = true;
  }
}
