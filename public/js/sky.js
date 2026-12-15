import * as THREE from 'three';

// ------------------------------------------------------------------ time: sun position for Badalona
const RAD = Math.PI / 180;
export const LAT = 41.45, LON = 2.247;

// solar altitude and bearing (radians; bearing from north, clockwise). Algorithm as in suncalc (Agafonkin), after Meeus.
export function sunPosition(ms, lat = LAT, lon = LON) {
  const d = (ms - 946728000000) / 86400000; // days since J2000.0
  const M = RAD * (357.5291 + 0.98560028 * d);
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + RAD * 102.9372 + Math.PI, e = RAD * 23.4397;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)), ra = Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L));
  const H = RAD * (280.16 + 360.9856235 * d) + lon * RAD - ra, phi = lat * RAD;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)); // from south, westward
  return { alt, bearing: az + Math.PI };
}

// Badalona local time (Europe/Madrid), whatever the viewer's own time zone
function madridOffsetMin(d) {
  try {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d);
    const g = (t) => +p.find(x => x.type === t).value;
    return Math.round((Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - Math.floor(d.getTime() / 60000) * 60000) / 60000);
  } catch (e) { return -d.getTimezoneOffset(); }
}
export function madridHour(d = new Date()) { const t = new Date(d.getTime() + madridOffsetMin(d) * 60000); return t.getUTCHours() + t.getUTCMinutes() / 60; }
export function msAtMadridHour(h) {
  const now = new Date(), off = madridOffsetMin(now), t = new Date(now.getTime() + off * 60000);
  return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) + h * 3600000 - off * 60000;
}
export const fmtHour = (h) => { const m = Math.round(h * 60) % 1440; return String((m / 60) | 0).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

// ------------------------------------------------------------------ weather
// WMO weather code (Open-Meteo) -> kind
export function wmoKind(c) {
  if (c >= 95) return 'storm';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow';
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return 'rain';
  if (c === 45 || c === 48) return 'fog';
  if (c >= 2) return 'cloudy';
  return 'clear';
}
export const KINDS = ['clear', 'cloudy', 'rain', 'storm', 'fog', 'snow'];
export const ICON = { clear: '☀️', cloudy: '⛅', rain: '🌧️', storm: '⛈️', fog: '🌫️', snow: '❄️' };
const PRESET = {
  clear: { cloud: 0.12, rain: 0, snow: 0, fog: 0 },
  cloudy: { cloud: 0.7, rain: 0, snow: 0, fog: 0 },
  rain: { cloud: 0.95, rain: 1, snow: 0, fog: 0.25 },
  storm: { cloud: 1, rain: 1.6, snow: 0, fog: 0.35 },
  fog: { cloud: 0.5, rain: 0, snow: 0, fog: 1 },
  snow: { cloud: 0.95, rain: 0, snow: 1, fog: 0.3 },
};
// live observation -> render parameters
export function weatherParams(kind, live) {
  const p = { ...PRESET[kind], kind, windDir: 200, wind: 10 };
  if (live) {
    p.cloud = Math.max(live.cloud, kind === 'clear' ? 0 : 0.35);
    if (p.rain) p.rain = Math.min(1.8, 0.45 + live.precip * 0.35) * (kind === 'storm' ? 1.3 : 1);
    if (p.snow) p.snow = Math.min(1.5, 0.5 + live.precip * 0.4);
    p.wind = live.wind; p.windDir = live.dir;
  }
  return p;
}

export async function fetchLiveWeather() {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&current=weather_code,cloud_cover,precipitation,wind_speed_10m,wind_direction_10m,temperature_2m&timezone=Europe%2FMadrid`;
  const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 20000);
  try {
    const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error(r.status);
    const c = (await r.json()).current;
    return { code: c.weather_code, kind: wmoKind(c.weather_code), cloud: (c.cloud_cover ?? 0) / 100, precip: c.precipitation ?? 0, wind: c.wind_speed_10m ?? 0, dir: c.wind_direction_10m ?? 0, temp: c.temperature_2m, time: c.time };
  } finally { clearTimeout(to); }
}

// ------------------------------------------------------------------ weather visuals: clouds, rain, snow, lightning
const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

export class Weather {
  constructor(scene, bbox, { touch = false } = {}) {
    const [x0, y0, x1, y1] = bbox, M = 2500;
    this.area = [x0 - M, y0 - M, x1 + M, y1 + M];
    // clouds: clusters of flat-shaded puffs drifting with the wind, fading out near the camera
    this.NC = 56; this.PER = 6;
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true, transparent: true, opacity: 0.94 });
    this.fadeU = { value: 1500 };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uFadeD = this.fadeU;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vCamD;').replace('#include <project_vertex>', '#include <project_vertex>\nvCamD = -mvPosition.z;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vCamD; uniform float uFadeD;').replace('#include <dithering_fragment>', '#include <dithering_fragment>\n// clouds between the camera and what it looks at fade out, so they never hide the city\ngl_FragColor.a *= smoothstep(uFadeD * 0.5, uFadeD * 0.95, vCamD) * smoothstep(100.0, 400.0, vCamD);');
    };
    this.cloudMat = mat;
    this.clouds = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), mat, this.NC * this.PER);
    this.clouds.frustumCulled = false; this.clouds.castShadow = true; this.clouds.count = 0; this.clouds.renderOrder = 2;
    this.cl = []; const [ax0, ay0, ax1, ay1] = this.area;
    for (let c = 0; c < this.NC; c++) {
      const s = 90 + rnd() * 170, alt = 560 + rnd() * 220;
      const puffs = [];
      for (let k = 0; k < this.PER; k++) {
        const a = rnd() * 6.28, r = rnd() * s * 0.85;
        puffs.push([Math.cos(a) * r, (rnd() - 0.3) * s * 0.18, Math.sin(a) * r * 0.7, s * (0.45 + rnd() * 0.4), s * (0.22 + rnd() * 0.16)]);
      }
      this.cl.push({ x: ax0 + rnd() * (ax1 - ax0), y: ay0 + rnd() * (ay1 - ay0), alt, rot: rnd() * 6.28, puffs });
    }
    scene.add(this.clouds);

    // rain (streaks) and snow (flakes): positions computed in the vertex shader around the view centre
    const N = touch ? 3500 : 9000;
    const mkMat = (snow) => new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uSize: { value: 300 }, uHeight: { value: 300 }, uLen: { value: 6 }, uSpeed: { value: snow ? 1.4 : 11 }, uWind: { value: new THREE.Vector2() }, uColor: { value: new THREE.Color(snow ? 0xffffff : 0xc4d0dd) }, uOpacity: { value: 0.5 }, uPx: { value: 3 } },
      vertexShader: `attribute vec3 aSeed; attribute float aEnd;
uniform float uTime, uSize, uHeight, uLen, uSpeed, uPx; uniform vec3 uCenter; uniform vec2 uWind;
void main(){
  float y = fract(aSeed.y - uTime * uSpeed / uHeight) * uHeight;
  vec3 p = vec3((aSeed.x - 0.5) * 2.0 * uSize, y, (aSeed.z - 0.5) * 2.0 * uSize);
  ${snow ? 'p.x += sin(uTime * 0.9 + aSeed.x * 40.0) * 2.5; p.z += cos(uTime * 0.7 + aSeed.z * 40.0) * 2.5;' : ''}
  vec3 dir = normalize(vec3(uWind.x, -uSpeed, uWind.y));
  p += dir * uLen * aEnd;
  vec4 mv = modelViewMatrix * vec4(uCenter + p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uPx * 300.0 / -mv.z, 1.0, 6.0);
}`,
      fragmentShader: `uniform vec3 uColor; uniform float uOpacity;
void main(){ ${snow ? 'vec2 c = gl_PointCoord - 0.5; if (dot(c, c) > 0.25) discard;' : ''} gl_FragColor = vec4(uColor, uOpacity); }`,
    });
    const seeds = (n, two) => {
      const s = new Float32Array(n * (two ? 2 : 1) * 3), e = new Float32Array(n * (two ? 2 : 1));
      for (let i = 0; i < n; i++) { const a = rnd(), b = rnd(), c = rnd(); for (let k = 0; k < (two ? 2 : 1); k++) { const j = two ? i * 2 + k : i; s[j * 3] = a; s[j * 3 + 1] = b; s[j * 3 + 2] = c; e[j] = k; } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(s.length), 3));
      g.setAttribute('aSeed', new THREE.BufferAttribute(s, 3)); g.setAttribute('aEnd', new THREE.BufferAttribute(e, 1)); return g;
    };
    this.rain = new THREE.LineSegments(seeds(N, true), mkMat(false)); this.rain.frustumCulled = false; this.rain.visible = false;
    this.snow = new THREE.Points(seeds(Math.round(N * 0.7), false), mkMat(true)); this.snow.frustumCulled = false; this.snow.visible = false;
    this.N = N;
    scene.add(this.rain, this.snow);
    this.t = 0; this.flash = 0; this.p = weatherParams('clear');
    this.o = new THREE.Object3D();
  }
  set(p) {
    this.p = p;
    const n = Math.round(Math.min(1, p.cloud) * this.NC);
    this.clouds.count = n * this.PER;
    this.clouds.visible = n > 0;
    this.rain.visible = p.rain > 0; this.snow.visible = p.snow > 0;
    this.rain.geometry.setDrawRange(0, Math.round(Math.min(1, p.rain / 1.6) * this.N) * 2);
    this.snow.geometry.setDrawRange(0, Math.round(Math.min(1, p.snow) * this.snow.geometry.attributes.aEnd.count));
  }
  setShadows(on) { this.clouds.castShadow = on; }
  // dayF 0 night .. 1 day; returns lightning flash 0..1
  update(dt, target, viewD, dayF, camDist) {
    this.t += dt; this.fadeU.value = camDist || viewD;
    const p = this.p, ws = Math.max(2, p.wind) / 3.6, b = (p.windDir + 180) * RAD; // blowing towards
    const vx = Math.sin(b) * ws, vy = Math.cos(b) * ws;
    // clouds drift (sped up so the movement is visible)
    if (this.clouds.count) {
      const [ax0, ay0, ax1, ay1] = this.area, W = ax1 - ax0, Hh = ay1 - ay0, o = this.o;
      const grey = Math.min(1, p.rain * 0.55 + (p.kind === 'storm' ? 0.3 : 0) + (p.cloud > 0.85 ? 0.15 : 0));
      this.cloudMat.color.setRGB(1 - grey * 0.42, 1 - grey * 0.4, 1 - grey * 0.36);
      this.cloudMat.opacity = 0.94 - (1 - dayF) * 0.25;
      this.cloudMat.emissive.setRGB(0.42, 0.44, 0.47).multiplyScalar(dayF * (1 - grey * 0.6)); // stay white at low sun
      let k = 0;
      for (let c = 0; c < this.clouds.count / this.PER; c++) {
        const C = this.cl[c];
        C.x += vx * dt * 6; C.y += vy * dt * 6;
        if (C.x < ax0) C.x += W; if (C.x > ax1) C.x -= W; if (C.y < ay0) C.y += Hh; if (C.y > ay1) C.y -= Hh;
        const alt = p.kind === 'fog' ? C.alt * 0.45 : C.alt * (p.rain ? 0.8 : 1);
        const cs = Math.cos(C.rot), sn = Math.sin(C.rot);
        for (const [px, pz, py, sxz, sy] of C.puffs) {
          o.position.set(C.x + px * cs - py * sn, alt + pz, -(C.y + px * sn + py * cs)); o.scale.set(sxz, sy, sxz * 0.85); o.rotation.set(0, C.rot, 0); o.updateMatrix();
          this.clouds.setMatrixAt(k++, o.matrix);
        }
      }
      this.clouds.instanceMatrix.needsUpdate = true;
    }
    // precipitation box around the view centre
    const size = Math.min(Math.max(viewD * 0.55, 60), 1100), height = Math.min(Math.max(viewD * 0.7, 90), 1000);
    for (const m of [this.rain, this.snow]) {
      if (!m.visible) continue;
      const u = m.material.uniforms; u.uTime.value = this.t; u.uCenter.value.set(target.x, target.y - 5, target.z); u.uSize.value = size; u.uHeight.value = height;
      u.uWind.value.set(vx * (m === this.snow ? 0.4 : 0.7), -vy * (m === this.snow ? 0.4 : 0.7));
      u.uLen.value = Math.max(2.5, size * 0.022); u.uPx.value = Math.max(2, size * 0.004);
      u.uOpacity.value = m === this.snow ? 0.9 : 0.32 + (1 - dayF) * 0.1;
      u.uColor.value.setHex(m === this.snow ? (dayF > 0.5 ? 0xffffff : 0xb9c4d8) : (dayF > 0.5 ? 0xb8c4d2 : 0x6d7f99));
    }
    // lightning
    if (p.kind === 'storm' && Math.random() < dt * 0.12) this.flash = 1;
    this.flash = Math.max(0, this.flash - dt * 4.5);
    return this.flash > 0 ? this.flash * (0.6 + 0.4 * Math.sin(this.t * 60)) : 0;
  }
}
