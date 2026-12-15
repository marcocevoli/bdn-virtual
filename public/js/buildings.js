import * as THREE from 'three';

// Facade colours: no open dataset of facade colours exists, so they follow the Cadastre year of construction and use.
const ERA = [
  [1900, ['#e2c9a2', '#d8b88e', '#e9d6b6', '#cfae86', '#e6cfae']],          // old town: stucco and stone
  [1940, ['#ead7b8', '#e2c2a0', '#f0e1c8', '#dcbfa0', '#e8cdb8', '#efd9c9']], // modernista / noucentista
  [1960, ['#ddc9ac', '#d3b896', '#e6d6c0', '#d9c2a5']],
  [1981, ['#b98a6e', '#a9775d', '#c49a7c', '#d2b494', '#bfa58a', '#e0d2bf', '#b48468']], // 60s-70s brick blocks
  [2001, ['#ddd3c4', '#cbbfae', '#e8e0d2', '#d6cbbb', '#e3d9c9']],
  [9999, ['#eeece7', '#dfe1e2', '#f2efe8', '#d5d3cf', '#c9cdd1', '#e9e4da']],
];
const USE_PAL = { 1: ['#c8c6c0', '#b9bdc1', '#d4d0c6', '#c2bdb3'], 2: ['#cfd6dc', '#dfe2e4', '#c9d0d6'], 4: ['#e5ddcf', '#d9d2c4', '#e8e2d8'] };
const ROOF_FLAT = ['#d8d4cd', '#cfcac2', '#dcd6cb'];
const rgb = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const ERA_RGB = ERA.map(([y, p]) => [y, p.map(rgb)]);
const USE_RGB = Object.fromEntries(Object.entries(USE_PAL).map(([k, p]) => [k, p.map(rgb)]));

export function wallColor(year, use, seed) {
  if (USE_RGB[use]) { const p = USE_RGB[use]; return p[(seed * p.length) | 0]; }
  const y = year || 1975;
  for (const [lim, p] of ERA_RGB) if (y < lim) return p[(seed * p.length) | 0];
  return ERA_RGB[ERA_RGB.length - 1][1][0];
}

export function makeBuildingMaterial(nightU) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = nightU;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aW; attribute vec2 aU; varying vec3 vWPos; varying vec3 vWN; varying vec4 vW; varying vec2 vU;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal); vW = aW; vU = aU;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos; varying vec3 vWN; varying vec4 vW; varying vec2 vU; uniform float uNight;
float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float winMask; vec2 winCell;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
winMask = 0.0;
// vW = (base, top, style, storey height); vU = (distance along the wall, wall length)
// styles: 1 flats with shops below, 2 offices (glass bands), 3 pre-1940 (tall balcony doors), 4 houses
if (vW.z > 0.5 && abs(vWN.y) < 0.35) {
  float st = vW.z;
  float office = step(1.5, st) * step(st, 2.5), hist = step(2.5, st) * step(st, 3.5);
  float shopS = (step(0.5, st) * step(st, 1.5) + hist);
  float bay = office > 0.5 ? 1.8 : (hist > 0.5 ? 3.5 : 3.2);
  float nb = max(1.0, floor(vU.y / bay + 0.5));          // whole bays per wall: windows never cut at a corner
  float along = vU.x / vU.y * nb;
  float fh = vW.w;
  float rel = vWPos.y - vW.x;
  float fl = rel / fh;
  float wallId = fract(vU.y * 0.1373) * 97.0 + vW.x * 3.1; // constant along one wall
  winCell = vec2(floor(along) + wallId, floor(fl));
  vec2 f = vec2(fract(along), fract(fl));
  float topOk = step(vWPos.y + 0.9, vW.y);
  float shop = step(fl, 1.0) * shopS;
  float wx = shop > 0.5 ? 0.08 : (office > 0.5 ? 0.06 : (hist > 0.5 ? 0.34 : 0.27));
  float wy0 = shop > 0.5 ? 0.06 : (office > 0.5 ? 0.12 : (hist > 0.5 ? 0.14 : 0.32));
  float wy1 = shop > 0.5 ? 0.78 : (office > 0.5 ? 0.9 : (hist > 0.5 ? 0.86 : 0.8));
  // a few blank bays break the regularity of residential facades
  float blank = (1.0 - office) * (1.0 - shop) * step(0.9, hash2(vec2(floor(along) + wallId, 3.0)));
  winMask = step(wx, f.x) * step(f.x, 1.0 - wx) * step(wy0, f.y) * step(f.y, wy1) * topOk * step(0.0, fl) * (1.0 - blank);
  vec3 glass = mix(vec3(0.3, 0.34, 0.4), vec3(0.42, 0.52, 0.6), office);
  diffuseColor.rgb = mix(diffuseColor.rgb, glass * (0.85 + 0.3 * hash2(winCell)), winMask * 0.82 * (1.0 - uNight * 0.6));
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (uNight > 0.0 && winMask > 0.0) {
  float r = hash2(winCell + 0.5);
  float lit = step(0.56, r);
  vec3 wc = mix(vec3(1.0, 0.78, 0.45), vec3(0.85, 0.9, 1.0), step(0.93, r));
  totalEmissiveRadiance += wc * winMask * lit * uNight * 0.95;
}`);
  };
  return m;
}

// Which facades get windows, and how tall a storey is.
// Cadastre gives storeys above ground; LiDAR gives the height. A storey over ~4.8 m means a hall, not floors:
// sports halls (Palau Olímpic), churches, markets, warehouses, theatres get blank walls.
export function windowStyle(h, year, use, floors, roof) {
  const fl = floors > 0 ? floors : Math.max(1, Math.round(h / 3.1));
  const per = h / fl;
  let style;
  if (use === 1 || use === 5) style = 0;                       // industrial, farm buildings
  else if (h < 2.6) style = 0;                                  // kiosks, sheds
  else if (per > 4.8 && !(fl === 1 && h < 5.5)) style = 0;      // one big volume: arena, church, market, warehouse
  else if (roof && use !== 0 && use !== 2) style = 0;           // large sculpted roofs on public / retail buildings
  else if (use === 2 || (use !== 0 && year >= 1995 && h > 25)) style = 2;
  else if (use === 0 && year > 0 && year < 1940) style = 3;
  else if (use === 0 && fl <= 2) style = 4;                     // houses: no shop front
  else style = 1;
  return { style, fh: Math.min(Math.max(per, 2.7), 4.2) };
}

export function buildBuildings(data, scene, mat) {
  const CH = 400, chunks = [], groups = new Map();
  // Party walls: Cadastre parts share exact edges (opposite directions, since outlines are CCW).
  // A wall is drawn only above the neighbour on the other side; fully hidden walls are skipped.
  const edgeTop = new Map();
  // a LiDAR "roof" on a structure under 7 m is usually tree crowns over it (e.g. palms over the seafront car park): keep it flat
  for (const rec of data.b) if (rec[7] && rec[0] < 7) rec[7] = 0;
  for (const rec of data.b) {
    const [h, base0, , , , , ringsFlat, roof] = rec;
    let zmap = null;
    if (roof) { zmap = new Map(); const v = roof[0]; for (let i = 0; i < v.length; i += 3) zmap.set(v[i] + ',' + v[i + 1], v[i + 2]); }
    rec._z = zmap; const top = base0 + h;
    for (const f of ringsFlat) {
      const n = f.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, ax = f[i * 2], ay = f[i * 2 + 1], bx = f[j * 2], by = f[j * 2 + 1];
        const t = zmap ? Math.min(zmap.get(ax + ',' + ay) ?? top, zmap.get(bx + ',' + by) ?? top) : top;
        const k = ax + ',' + ay + '>' + bx + ',' + by, o = edgeTop.get(k);
        if (!o || o[0] < t) edgeTop.set(k, [t, base0]);
      }
    }
  }
  for (const rec of data.b) {
    const r = rec[6][0]; const k = Math.floor(r[0] / CH) + ':' + Math.floor(r[1] / CH);
    if (!groups.has(k)) groups.set(k, []); groups.get(k).push(rec);
  }
  for (const recs of groups.values()) {
    const pos = [], nor = [], col = [], aw = [], au = [], idx = [], info = [];
    const pushV = (x, y, z, nx, ny, nz, c, base, top, style, fh = 3, u = 0, L = 1) => { pos.push(x, z, -y); nor.push(nx, ny, nz); col.push(c[0], c[1], c[2]); aw.push(base, top, style, fh); au.push(u, L); return pos.length / 3 - 1; };
    for (const rec of recs) {
      const [h, base0, rcol, year, use, floors, ringsFlat, roof] = rec;
      const base = base0 - 2, top = base0 + h; // sunk 2 m: the 20 m terrain can sit a little above the LiDAR ground
      const r0 = ringsFlat[0];
      const seed = Math.abs(Math.sin(r0[0] * 12.9898 + r0[1] * 78.233) * 43758.5453) % 1;
      const wc = wallColor(year, use, seed);
      let rc;
      if (rcol >= 0) {
        const c = [(rcol >> 16) / 255, ((rcol >> 8) & 255) / 255, (rcol & 255) / 255];
        const l = 0.06; rc = c.map(v => Math.min(1, v * 1.18 + l));
      } else rc = rgb(ROOF_FLAT[(seed * 3) | 0]);
      const { style, fh } = windowStyle(h, year, use, floors, roof);
      const startTri = idx.length / 3;
      const rings = ringsFlat.map(f => { const p = []; for (let i = 0; i < f.length; i += 2) p.push(new THREE.Vector2(f[i], f[i + 1])); return p; }).filter(p => p.length >= 3);
      if (!rings.length) continue;
      // ring vertex heights from the LiDAR roof mesh, if any
      const zmap = rec._z;
      const zOf = (p) => (zmap && zmap.get(p.x + ',' + p.y)) ?? top;
      for (const ring of rings) {
        const n = ring.length;
        for (let i = 0; i < n; i++) {
          const a = ring[i], b = ring[(i + 1) % n];
          const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy); if (L < 0.05) continue;
          const nx = dy / L, nz = dx / L, za = zOf(a), zb = zOf(b);
          const sh = 0.9 + 0.1 * Math.abs(nx), lo = 0.84;
          const cl = [wc[0] * lo, wc[1] * lo, wc[2] * lo], ch = [wc[0] * sh, wc[1] * sh, wc[2] * sh];
          const t = Math.max(za, zb);
          const nb = edgeTop.get(b.x + ',' + b.y + '>' + a.x + ',' + a.y);
          let bot = base;
          if (nb && nb[1] <= base0 + 0.5) { if (nb[0] >= Math.min(za, zb) - 0.05) continue; bot = nb[0]; } // hidden party wall
          const ws = L < 2.4 ? 0 : style; // too narrow for a window
          const v0 = pushV(a.x, a.y, bot, nx, 0, nz, cl, base0, t, ws, fh, 0, L), v1 = pushV(b.x, b.y, bot, nx, 0, nz, cl, base0, t, ws, fh, L, L);
          const v2 = pushV(b.x, b.y, zb, nx, 0, nz, ch, base0, t, ws, fh, L, L), v3 = pushV(a.x, a.y, za, nx, 0, nz, ch, base0, t, ws, fh, 0, L);
          idx.push(v0, v1, v3, v1, v2, v3);
        }
      }
      if (roof) {
        const v = roof[0], tri = roof[1];
        for (let i = 0; i < tri.length; i += 3) {
          const A = [v[tri[i] * 3], v[tri[i] * 3 + 1], v[tri[i] * 3 + 2]], B = [v[tri[i + 1] * 3], v[tri[i + 1] * 3 + 1], v[tri[i + 1] * 3 + 2]], C = [v[tri[i + 2] * 3], v[tri[i + 2] * 3 + 1], v[tri[i + 2] * 3 + 2]];
          // world: (x, z, -y)
          const e1 = [B[0] - A[0], B[2] - A[2], -(B[1] - A[1])], e2 = [C[0] - A[0], C[2] - A[2], -(C[1] - A[1])];
          let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
          let o = [A, B, C];
          if (n[1] < 0) { n = n.map(x => -x); o = [A, C, B]; }
          const l = Math.hypot(...n) || 1; n = n.map(x => x / l);
          const shade = 0.82 + 0.18 * n[1];
          const c = [rc[0] * shade, rc[1] * shade, rc[2] * shade];
          const s = pos.length / 3;
          for (const p of o) pushV(p[0], p[1], p[2], n[0], n[1], n[2], c, 0, 0, 0);
          idx.push(s, s + 1, s + 2);
        }
      } else {
        let tris; try { tris = THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1)); } catch (e) { tris = []; }
        const all = rings.flat(), v0 = pos.length / 3;
        for (const p of all) pushV(p.x, p.y, top, 0, 1, 0, rc, 0, 0, 0);
        for (const t of tris) {
          const A = all[t[0]], B = all[t[1]], C = all[t[2]];
          const cr = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
          if (cr > 0) idx.push(v0 + t[0], v0 + t[1], v0 + t[2]); else idx.push(v0 + t[0], v0 + t[2], v0 + t[1]);
        }
      }
      info.push({ startTri, h, floors, year, use, lidar: true });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    const cu = new Uint8Array(col.length); for (let i = 0; i < col.length; i++) cu[i] = Math.max(0, Math.min(255, col[i] * 255));
    g.setAttribute('color', new THREE.BufferAttribute(cu, 3, true));
    g.setAttribute('aW', new THREE.Float32BufferAttribute(aw, 4));
    g.setAttribute('aU', new THREE.Float32BufferAttribute(au, 2));
    g.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    const m = new THREE.Mesh(g, mat);
    m.castShadow = m.receiveShadow = true;
    m.userData.info = info;
    scene.add(m); chunks.push(m);
  }
  return chunks;
}
