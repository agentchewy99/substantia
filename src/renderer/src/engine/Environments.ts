// Procedurally generated high dynamic range environment maps (equirectangular, float RGBA).
// These are true HDR images (values far above 1.0) used for image based lighting via PMREM.
import * as THREE from 'three';

export interface EnvPreset {
  id: string;
  label: string;
}

export const ENV_PRESETS: EnvPreset[] = [
  { id: 'studio', label: 'Studio Softboxes' },
  { id: 'outdoor', label: 'Sunny Outdoor' },
  { id: 'overcast', label: 'Overcast Sky' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'warehouse', label: 'Warehouse Interior' },
  { id: 'night', label: 'Night Neon' },
];

type Sampler = (dir: THREE.Vector3) => [number, number, number];

function smooth(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function hash(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Rectangular area light on the sphere, centred at azimuth/elevation with angular half sizes. */
function softbox(dir: THREE.Vector3, azDeg: number, elDeg: number, wDeg: number, hDeg: number, feather = 0.25) {
  const az = Math.atan2(dir.x, -dir.z) * (180 / Math.PI);
  const el = Math.asin(Math.max(-1, Math.min(1, dir.y))) * (180 / Math.PI);
  let da = Math.abs(az - azDeg);
  if (da > 180) da = 360 - da;
  const de = Math.abs(el - elDeg);
  const fx = 1 - smooth(wDeg * (1 - feather), wDeg, da);
  const fy = 1 - smooth(hDeg * (1 - feather), hDeg, de);
  return fx * fy;
}

function sun(dir: THREE.Vector3, sunDir: THREE.Vector3, size: number) {
  const c = dir.dot(sunDir);
  const core = smooth(Math.cos(size), Math.cos(size * 0.6), c);
  const halo = Math.pow(Math.max(c, 0), 64) * 0.04 + Math.pow(Math.max(c, 0), 8) * 0.01;
  return { core, halo };
}

const SAMPLERS: Record<string, Sampler> = {
  studio: (d) => {
    const g = 0.035 + 0.03 * Math.max(d.y, 0);
    let r = g, gg = g, b = g * 1.05;
    const key = softbox(d, -45, 30, 22, 18) * 14;
    const fill = softbox(d, 70, 15, 28, 20) * 4;
    const rim = softbox(d, 175, 40, 14, 24) * 10;
    const top = softbox(d, 0, 80, 40, 10) * 3;
    r += key + fill * 0.9 + rim + top;
    gg += key + fill * 0.95 + rim + top;
    b += key + fill * 1.05 + rim * 1.05 + top;
    if (d.y < -0.02) {
      const floor = 0.05;
      r = gg = b = floor;
    }
    return [r, gg, b];
  },
  outdoor: (d) => {
    const sunDir = new THREE.Vector3(0.45, 0.62, -0.64).normalize();
    const s = sun(d, sunDir, 0.012);
    if (d.y < 0) {
      const t = smooth(0, -0.25, d.y);
      const ground: [number, number, number] = [0.32, 0.28, 0.22];
      const horizon: [number, number, number] = [0.9, 0.95, 1.0];
      return [horizon[0] * (1 - t) + ground[0] * t, horizon[1] * (1 - t) + ground[1] * t, horizon[2] * (1 - t) + ground[2] * t];
    }
    const t = Math.pow(1 - d.y, 3);
    const zen: [number, number, number] = [0.18, 0.38, 0.95];
    const hor: [number, number, number] = [0.85, 0.92, 1.05];
    let r = zen[0] * (1 - t) + hor[0] * t, g = zen[1] * (1 - t) + hor[1] * t, b = zen[2] * (1 - t) + hor[2] * t;
    const cloud = Math.max(0, hash(Math.floor(d.x * 18), Math.floor(d.z * 18)) - 0.82) * 2 * smooth(0.05, 0.4, d.y);
    r += cloud; g += cloud; b += cloud;
    r += s.core * 3000 + s.halo * 40;
    g += s.core * 2800 + s.halo * 36;
    b += s.core * 2500 + s.halo * 30;
    return [r * 1.4, g * 1.4, b * 1.4];
  },
  overcast: (d) => {
    if (d.y < 0) {
      const v = 0.35 + 0.25 * smooth(-0.3, 0, d.y);
      return [v * 0.9, v * 0.88, v * 0.85];
    }
    const v = 1.6 + 1.6 * Math.pow(d.y, 0.6);
    return [v * 0.95, v * 0.98, v * 1.04];
  },
  sunset: (d) => {
    const sunDir = new THREE.Vector3(-0.8, 0.06, -0.6).normalize();
    const s = sun(d, sunDir, 0.02);
    if (d.y < 0) {
      const v = 0.08 + 0.2 * smooth(-0.2, 0, d.y);
      return [v * 1.2, v * 0.8, v * 0.7];
    }
    const t = Math.pow(1 - d.y, 4);
    const toward = Math.max(0, d.dot(sunDir));
    let r = 0.12 * (1 - t) + 2.2 * t * (0.5 + toward);
    let g = 0.1 * (1 - t) + 0.9 * t * (0.4 + toward * 0.8);
    let b = 0.3 * (1 - t) + 0.45 * t;
    r += s.core * 900 + s.halo * 60;
    g += s.core * 500 + s.halo * 25;
    b += s.core * 200 + s.halo * 8;
    return [r, g, b];
  },
  warehouse: (d) => {
    let v = 0.12 + 0.08 * d.y;
    let r = v * 1.05, g = v, b = v * 0.92;
    // rows of ceiling lights
    if (d.y > 0.35) {
      const az = Math.atan2(d.x, -d.z);
      const rows = Math.abs(Math.sin(az * 6));
      const strip = smooth(0.92, 0.985, rows) * smooth(0.35, 0.5, d.y);
      r += strip * 9; g += strip * 9; b += strip * 8.5;
    }
    // windows
    const win = softbox(d, 90, 10, 50, 9, 0.1) + softbox(d, -90, 10, 50, 9, 0.1);
    r += win * 3.2; g += win * 3.5; b += win * 4.2;
    if (d.y < -0.05) { v = 0.08; r = v * 1.1; g = v; b = v * 0.9; }
    return [r, g, b];
  },
  night: (d) => {
    let r = 0.01, g = 0.012, b = 0.03;
    const pink = softbox(d, -60, 10, 30, 3, 0.3) * 12;
    const cyan = softbox(d, 80, 25, 6, 30, 0.3) * 10;
    const warm = softbox(d, 180, 50, 25, 15) * 2;
    r += pink * 1.0 + cyan * 0.05 + warm * 1.0;
    g += pink * 0.15 + cyan * 0.8 + warm * 0.7;
    b += pink * 0.7 + cyan * 1.0 + warm * 0.4;
    if (d.y < -0.05) { r = 0.02; g = 0.02; b = 0.03; }
    return [r, g, b];
  },
};

/** Builds an equirectangular float HDR texture for a preset. */
export function generateEnvironment(id: string, width = 1024): THREE.DataTexture {
  const sampler = SAMPLERS[id] ?? SAMPLERS.studio;
  const height = width / 2;
  const data = new Float32Array(width * height * 4);
  const d = new THREE.Vector3();
  // Supersample 2x2 for smooth edges of the bright sources.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const u = (x + 0.25 + sx * 0.5) / width;
          const v = (y + 0.25 + sy * 0.5) / height;
          const phi = u * Math.PI * 2 - Math.PI;
          const theta = (1 - v) * Math.PI; // v=0 bottom row
          d.set(Math.sin(theta) * Math.sin(phi), Math.cos(theta), -Math.sin(theta) * Math.cos(phi));
          const c = sampler(d);
          r += c[0]; g += c[1]; b += c[2];
        }
      }
      const i = (y * width + x) * 4;
      data[i] = r / 4;
      data[i + 1] = g / 4;
      data[i + 2] = b / 4;
      data[i + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}
