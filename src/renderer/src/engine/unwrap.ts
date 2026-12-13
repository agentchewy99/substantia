// Automatic UV unwrapping: box-projection charts split by connectivity, packed with a shelf packer.
// Produces non-overlapping UVs so that every surface point maps to a unique texel.

interface Chart {
  faces: number[];
  axis: number;
  minU: number;
  minV: number;
  w: number;
  h: number;
  x: number;
  y: number;
}

/**
 * @param pos non-indexed triangle positions (9 floats per triangle)
 * @returns uv array (6 floats per triangle)
 */
export function autoUnwrap(pos: Float32Array): Float32Array {
  const triCount = pos.length / 9;
  const uv = new Float32Array(triCount * 6);
  if (triCount === 0) return uv;

  // 1) Classify each face by dominant normal axis (6 directions).
  const axis = new Uint8Array(triCount);
  const area = new Float32Array(triCount);
  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const ax = pos[o + 3] - pos[o], ay = pos[o + 4] - pos[o + 1], az = pos[o + 5] - pos[o + 2];
    const bx = pos[o + 6] - pos[o], by = pos[o + 7] - pos[o + 1], bz = pos[o + 8] - pos[o + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const anx = Math.abs(nx), any = Math.abs(ny), anz = Math.abs(nz);
    area[t] = Math.sqrt(nx * nx + ny * ny + nz * nz) * 0.5;
    if (anx >= any && anx >= anz) axis[t] = nx >= 0 ? 0 : 1;
    else if (any >= anz) axis[t] = ny >= 0 ? 2 : 3;
    else axis[t] = nz >= 0 ? 4 : 5;
  }

  // 2) Connectivity through shared (quantised) edges, restricted to faces of the same axis.
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i]);
    minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1]);
    minZ = Math.min(minZ, pos[i + 2]); maxZ = Math.max(maxZ, pos[i + 2]);
  }
  const ext = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  const q = 1e5 / ext;
  const vkey = (i: number) => `${Math.round(pos[i] * q)},${Math.round(pos[i + 1] * q)},${Math.round(pos[i + 2] * q)}`;
  const vertIds = new Map<string, number>();
  const vid = new Int32Array(triCount * 3);
  for (let v = 0; v < triCount * 3; v++) {
    const k = vkey(v * 3);
    let id = vertIds.get(k);
    if (id === undefined) {
      id = vertIds.size;
      vertIds.set(k, id);
    }
    vid[v] = id;
  }

  const parent = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const edgeOwner = new Map<number, number>();
  const nv = vertIds.size;
  for (let t = 0; t < triCount; t++) {
    for (let e = 0; e < 3; e++) {
      const a = vid[t * 3 + e], b = vid[t * 3 + ((e + 1) % 3)];
      const key = Math.min(a, b) * nv + Math.max(a, b);
      const other = edgeOwner.get(key);
      if (other === undefined) edgeOwner.set(key, t);
      else if (axis[other] === axis[t]) {
        const ra = find(other), rb = find(t);
        if (ra !== rb) parent[ra] = rb;
      }
    }
  }

  // 3) Build charts and project.
  const chartOf = new Map<number, Chart>();
  const proj = (t: number, k: number): [number, number] => {
    const o = t * 9 + k * 3;
    const x = pos[o], y = pos[o + 1], z = pos[o + 2];
    switch (axis[t]) {
      case 0: return [-z, y];
      case 1: return [z, y];
      case 2: return [x, -z];
      case 3: return [x, z];
      case 4: return [x, y];
      default: return [-x, y];
    }
  };
  for (let t = 0; t < triCount; t++) {
    const r = find(t);
    let c = chartOf.get(r);
    if (!c) {
      c = { faces: [], axis: axis[t], minU: Infinity, minV: Infinity, w: 0, h: 0, x: 0, y: 0 };
      chartOf.set(r, c);
    }
    c.faces.push(t);
  }
  const charts = [...chartOf.values()];
  let totalArea = 0;
  for (const c of charts) {
    let maxU = -Infinity, maxV = -Infinity;
    for (const t of c.faces) {
      for (let k = 0; k < 3; k++) {
        const [u, v] = proj(t, k);
        c.minU = Math.min(c.minU, u); c.minV = Math.min(c.minV, v);
        maxU = Math.max(maxU, u); maxV = Math.max(maxV, v);
      }
    }
    c.w = Math.max(maxU - c.minU, 1e-6);
    c.h = Math.max(maxV - c.minV, 1e-6);
    totalArea += c.w * c.h;
  }

  // 4) Shelf packing.
  const pad = Math.sqrt(totalArea) * 0.012;
  charts.sort((a, b) => b.h - a.h);
  let side = Math.sqrt(totalArea) * 1.15;
  for (let attempt = 0; attempt < 40; attempt++) {
    let x = 0, y = 0, rowH = 0;
    let usedW = 0;
    for (const c of charts) {
      if (x + c.w + pad > side && x > 0) {
        y += rowH + pad;
        x = 0;
        rowH = 0;
      }
      c.x = x + pad;
      c.y = y + pad;
      x += c.w + pad;
      usedW = Math.max(usedW, x);
      rowH = Math.max(rowH, c.h);
    }
    const usedH = y + rowH + pad * 2;
    if (usedH <= side * 1.02) break;
    side *= 1.06;
  }
  let extentX = 0, extentY = 0;
  for (const c of charts) {
    extentX = Math.max(extentX, c.x + c.w + pad);
    extentY = Math.max(extentY, c.y + c.h + pad);
  }
  const norm = 1 / Math.max(extentX, extentY);

  for (const c of charts) {
    for (const t of c.faces) {
      for (let k = 0; k < 3; k++) {
        const [u, v] = proj(t, k);
        uv[t * 6 + k * 2] = (u - c.minU + c.x) * norm;
        uv[t * 6 + k * 2 + 1] = (v - c.minV + c.y) * norm;
      }
    }
  }
  void area;
  return uv;
}

/** True when UVs are missing, degenerate or mostly outside [0,1]. */
export function uvsLookUnusable(uv: Float32Array | null): boolean {
  if (!uv || uv.length === 0) return true;
  let outside = 0, minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  const n = uv.length / 2;
  for (let i = 0; i < uv.length; i += 2) {
    const u = uv[i], v = uv[i + 1];
    if (!Number.isFinite(u) || !Number.isFinite(v)) return true;
    if (u < -0.01 || u > 1.01 || v < -0.01 || v > 1.01) outside++;
    minU = Math.min(minU, u); maxU = Math.max(maxU, u);
    minV = Math.min(minV, v); maxV = Math.max(maxV, v);
  }
  if (maxU - minU < 1e-4 || maxV - minV < 1e-4) return true;
  return outside / n > 0.5;
}

/** Computes UV island ids by connecting triangles that share UV-space vertices. */
export function computeIslands(uv: Float32Array): Float32Array {
  const triCount = uv.length / 6;
  const parent = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const owner = new Map<string, number>();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const key = `${Math.round(uv[t * 6 + k * 2] * 65536)},${Math.round(uv[t * 6 + k * 2 + 1] * 65536)}`;
      const o = owner.get(key);
      if (o === undefined) owner.set(key, t);
      else {
        const a = find(o), b = find(t);
        if (a !== b) parent[a] = b;
      }
    }
  }
  const ids = new Map<number, number>();
  const out = new Float32Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const r = find(t);
    let id = ids.get(r);
    if (id === undefined) {
      id = ids.size;
      ids.set(r, id);
    }
    out[t * 3] = out[t * 3 + 1] = out[t * 3 + 2] = id;
  }
  return out;
}
