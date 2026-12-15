import * as THREE from 'three';

// Tree classes: 0 deciduous broadleaf, 1 evergreen broadleaf, 2 umbrella pine, 3 cypress/conifer cone, 4 palm
const DECID = /^(Platanus|Celtis|Pyrus|Tilia|Ulmus|Robinia|Melia|Styphnolobium|Sophora|Prunus|Morus|Populus|Fraxinus|Acer|Jacaranda|Koelreuteria|Gleditsia|Lagerstroemia|Ginkgo|Catalpa|Cercis|Salix|Betula|Aesculus|Liquidambar|Malus|Albizia|Paulownia|Ailanthus|Firmiana|Tipuana|Brachychiton)/i;
const EVER = /^(Ligustrum|Quercus ilex|Olea|Ceratonia|Laurus|Magnolia|Citrus|Schinus|Pittosporum|Ficus|Eucalyptus|Arbutus|Nerium|Photinia|Grevillea|Casuarina|Callistemon|Acacia|Melaleuca|Eriobotrya|Myoporum|Quercus suber)/i;
const PINE = /^(Pinus)/i;
const CONE = /^(Cupressus|Cedrus|Thuja|Juniperus|Abies|Picea|Taxus|Sequoia|Araucaria|×?\s?Cupressocyparis|Platycladus)/i;
const PALM = /^(Phoenix|Washingtonia|Chamaerops|Trachycarpus|Syagrus|Butia|Livistona|Archontophoenix|Brahea|Cycas)/i;

const C = (h) => new THREE.Color(h);
const SEASON = {
  spring: { decid: ['#8cc35a', '#a3cf6a', '#7bb84e'], ever: ['#4f7e3c', '#5a8a44'], pine: ['#4e7a3a', '#557f3f'], cone: '#3e6332', palm: '#6f9a3f' },
  summer: { decid: ['#5e9a3f', '#6aa548', '#4f8a38'], ever: ['#4b7a38', '#557f3f'], pine: ['#4b7638', '#4f7a3c'], cone: '#3b5f30', palm: '#6a943c' },
  autumn: { decid: ['#d18a2f', '#c1612c', '#d8b23b', '#8e9a3b', '#c9a23a'], ever: ['#4a7637', '#567a3d'], pine: ['#4a7536', '#4e7839'], cone: '#3a5d2f', palm: '#6c933d' },
  winter: { decid: ['#8d7d6c', '#9a8a78', '#7f7264'], ever: ['#466f37', '#4f753c'], pine: ['#466f36', '#4a7239'], cone: '#385a2e', palm: '#678f3b' },
};
const BLOSSOM = { Prunus: '#f3c1d2', Pyrus: '#f4f1ea', Malus: '#f5cfdb', Cercis: '#d98bc0', Jacaranda: '#9b7fd6', Lagerstroemia: '#e48fb6', Koelreuteria: '#d9c247', Tipuana: '#e3c23a' };
const rnd = (i, k) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };

export class Trees {
  constructor(scene, data, groundAt) {
    this.sp = data.species || []; const S0 = data.stride || 4;
    // low-poly pass: procedural forest (kind 2) and scrub (kind 3) trees are thinned; the survivors get wider crowns
    const src = data.t, t = [];
    for (let i = 0, j = 0; i < src.length; i += S0, j++) {
      const kind = src[i + 3], r = rnd(j, 11);
      if ((kind === 3 && r > 0.5) || (kind === 2 && r > 0.7)) continue;
      for (let k = 0; k < S0; k++) t.push(src[i + k]);
    }
    this.d = { ...data, t }; this.stride = S0; const S = S0, n = t.length / S;
    this.n = n; this.cls = new Uint8Array(n); this.H = new Float32Array(n); this.W = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const kind = t[i * S + 3], h = S > 4 ? t[i * S + 4] : 0, spi = S > 5 ? t[i * S + 5] : -1;
      const sp = spi >= 0 ? this.sp[spi] : null; const name = sp ? (sp[0] || '') : '';
      let c;
      if (sp && sp[2] === 'needleleaved') c = CONE.test(name) ? 3 : 2;
      else if (PALM.test(name)) c = 4; else if (PINE.test(name)) c = 2; else if (CONE.test(name)) c = 3;
      else if (EVER.test(name) || (sp && sp[3] === 'evergreen')) c = 1; else if (DECID.test(name)) c = 0;
      else { const r = rnd(i, 1); c = kind === 3 ? (r < 0.75 ? 2 : 1) : kind === 2 ? (r < 0.35 ? 2 : r < 0.65 ? 0 : 1) : (r < 0.65 ? 0 : 1); }
      this.cls[i] = c;
      const def = [9, 7, 12, 10, 9][c] * (0.75 + rnd(i, 2) * 0.5);
      this.H[i] = h > 0 ? h : def;
      this.W[i] = kind === 3 ? 1.3 : kind === 2 ? 1.15 : 1;
    }
    // ground under each tree from the rendered terrain, so trunks never float
    this.Z = new Float32Array(n);
    for (let i = 0; i < n; i++) this.Z[i] = Math.min(Math.max(t[i * S + 2], 0), groundAt(t[i * S], t[i * S + 1])) - 0.4;
    const ico = new THREE.IcosahedronGeometry(1, 0), cone = new THREE.ConeGeometry(1, 1, 6).translate(0, 0.5, 0);
    const trunk = new THREE.CylinderGeometry(0.6, 1, 1, 3, 1, true).translate(0, 0.5, 0); // 3-sided open prism: 6 triangles
    const mats = [0x5e4a3a, 0xffffff, 0xffffff].map(color => new THREE.MeshLambertMaterial({ color, flatShading: true }));
    // spatial cells: each is culled on its own when outside the view, and drops its trunks when far away
    const CELL = 800, cells = new Map();
    for (let i = 0; i < n; i++) {
      const k = Math.floor(t[i * S] / CELL) + ':' + Math.floor(t[i * S + 1] / CELL);
      if (!cells.has(k)) cells.set(k, { all: [], round: [], cones: [], cx: (Math.floor(t[i * S] / CELL) + 0.5) * CELL, cy: (Math.floor(t[i * S + 1] / CELL) + 0.5) * CELL });
      const c = cells.get(k); c.all.push(i); (this.cls[i] === 3 ? c.cones : c.round).push(i);
    }
    const mk = (g, list, mat) => { const m = new THREE.InstancedMesh(g, mat, Math.max(list.length, 1)); m.count = list.length; m.castShadow = true; scene.add(m); return m; };
    this.cells = [...cells.values()];
    const o = new THREE.Object3D();
    for (const c of this.cells) {
      c.trunks = mk(trunk, c.all, mats[0]); c.trunks.castShadow = false;
      c.crowns = mk(ico, c.round, mats[1]); c.coneM = mk(cone, c.cones, mats[2]);
      c.crowns.userData.trees = c.round; c.coneM.userData.trees = c.cones;
      c.all.forEach((i, k) => {
        const x = t[i * S], y = t[i * S + 1], z = this.Z[i], H = this.H[i], cl = this.cls[i];
        // trunk reaches into the crown; crowns (applySeason) start at ~55% of the height so the trunk shows below
        const th = cl === 4 ? H * 0.88 : cl === 2 ? H * 0.66 : cl === 3 ? H * 0.18 : H * 0.62;
        const tw = cl === 4 ? 0.32 : cl === 3 ? 0.25 : 0.22 + H * 0.017;
        o.position.set(x, z, -y); o.rotation.set(0, rnd(i, 3) * 6.28, cl === 4 ? (rnd(i, 7) - 0.5) * 0.12 : 0); o.scale.set(tw, th + 0.4, tw); o.updateMatrix();
        c.trunks.setMatrixAt(k, o.matrix);
      });
      c.trunks.computeBoundingSphere();
    }
    this.pos = (i) => [t[i * S], t[i * S + 1], this.Z[i]];
  }
  applySeason(season) {
    const P = SEASON[season], o = new THREE.Object3D(), col = new THREE.Color();
    for (const cell of this.cells) {
      cell.round.forEach((i, k) => {
        const [x, y, z] = this.pos(i), H = this.H[i], c = this.cls[i], W = this.W[i];
        const name = this.name(i);
        const bare = season === 'winter' && c === 0;
        let rc, sy, cy;
        if (c === 4) { rc = 2.4 + rnd(i, 2); sy = 0.75; cy = H - 0.4; }
        else if (c === 2) { rc = Math.min(Math.max(H * 0.36, 2.2), 8) * W; sy = 0.42; cy = H - rc * 0.42; }
        else { rc = Math.min(Math.max(H * 0.27, 1.3), 7) * W * (bare ? 0.8 : 1); sy = 0.85; cy = H - rc * sy; }
        o.position.set(x, z + 0.4 + cy, -y); o.rotation.set(rnd(i, 6) * 0.5, rnd(i, 3) * 6.28, 0); o.scale.set(rc, rc * sy, rc); o.updateMatrix();
        cell.crowns.setMatrixAt(k, o.matrix);
        let hex;
        if (c === 4) hex = P.palm;
        else if (c === 2) hex = P.pine[(rnd(i, 4) * P.pine.length) | 0];
        else if (c === 1) hex = P.ever[(rnd(i, 4) * P.ever.length) | 0];
        else {
          const g = name.split(' ')[0];
          if (/Pissardii|cerasifera/.test(name) && season !== 'winter') hex = '#6e3247';
          else if (season === 'spring' && BLOSSOM[g] && g !== 'Tipuana' && g !== 'Koelreuteria' && g !== 'Lagerstroemia') hex = BLOSSOM[g];
          else if (season === 'summer' && (g === 'Tipuana' || g === 'Koelreuteria' || g === 'Lagerstroemia')) hex = BLOSSOM[g];
          else if (season === 'autumn' && g === 'Platanus') hex = ['#c49a3c', '#b5823a', '#a8893f'][(rnd(i, 4) * 3) | 0];
          else if (season === 'autumn' && (g === 'Celtis' || g === 'Ginkgo' || g === 'Tilia')) hex = '#d9b23b';
          else hex = P.decid[(rnd(i, 4) * P.decid.length) | 0];
        }
        col.set(hex).offsetHSL(0, 0, (rnd(i, 8) - 0.5) * 0.06);
        cell.crowns.setColorAt(k, col);
      });
      cell.cones.forEach((i, k) => {
        const [x, y, z] = this.pos(i), H = this.H[i];
        o.position.set(x, z + H * 0.1, -y); o.rotation.set(0, rnd(i, 3) * 6.28, 0); o.scale.set(Math.max(0.9, H * 0.13), H * 0.9, Math.max(0.9, H * 0.13)); o.updateMatrix();
        cell.coneM.setMatrixAt(k, o.matrix); col.set(P.cone).offsetHSL(0, 0, (rnd(i, 4) - 0.5) * 0.06); cell.coneM.setColorAt(k, col);
      });
      for (const m of [cell.crowns, cell.coneM]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; m.computeBoundingSphere(); }
    }
  }
  // per frame: trunks only in cells near the camera (they are sub-pixel further away)
  update(camPos) {
    for (const c of this.cells) c.trunks.visible = Math.hypot(camPos.x - c.cx, -camPos.z - c.cy) < 2600;
  }
  name(i) { const S = this.stride; const spi = S > 5 ? this.d.t[i * S + 5] : -1; return spi >= 0 ? (this.sp[spi][0] || '') : ''; }
  info(i) { const S = this.stride; const spi = S > 5 ? this.d.t[i * S + 5] : -1; const sp = spi >= 0 ? this.sp[spi] : null; return { species: sp ? sp[0] : '', ca: sp ? sp[1] : '', h: this.H[i], lidar: S > 4 && this.d.t[i * S + 4] > 0, cls: this.cls[i], kind: this.d.t[i * S + 3] }; }
  meshes() { return this.cells.flatMap(c => [c.crowns, c.coneM]); }
  setShadows(on) { for (const c of this.cells) c.crowns.castShadow = c.coneM.castShadow = on; }
  lowQuality() { this.setShadows(false); }
}
