// Model import: parses OBJ / FBX / glTF / GLB, bakes transforms, splits by material into texture sets,
// normalises scale, ensures usable UVs and computes per-triangle island/face ids.
import * as THREE from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ModelBundle } from '../../../shared/api';
import type { PrimitiveId } from '../core/types';
import { autoUnwrap, computeIslands, uvsLookUnusable } from './unwrap';

export interface ModelPart {
  name: string;
  setName: string;
  geometry: THREE.BufferGeometry;
}

export interface ModelData {
  name: string;
  parts: ModelPart[];
  setNames: string[];
  triangles: number;
  unwrappedSets: string[];
}

export const SUPPORTED_MODEL_EXT = ['obj', 'fbx', 'gltf', 'glb'];

const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function makeManager(bundle: ModelBundle) {
  const manager = new THREE.LoadingManager();
  const blobUrls: string[] = [];
  const extraUrls = new Map<string, string>();
  for (const [uri, data] of Object.entries(bundle.extras)) {
    const url = URL.createObjectURL(new Blob([data as BlobPart]));
    blobUrls.push(url);
    extraUrls.set(uri, url);
    extraUrls.set(decodeURIComponent(uri), url);
    extraUrls.set(uri.split('/').pop()!, url);
  }
  manager.setURLModifier((url) => {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    const clean = url.replace(/^\.\//, '');
    const hit = extraUrls.get(clean) ?? extraUrls.get(decodeURIComponent(clean)) ?? extraUrls.get(clean.split(/[\\/]/).pop()!);
    if (hit) return hit;
    // Model-embedded texture references are not used by Substantia: never touch the network or file system.
    return BLANK_PNG;
  });
  return { manager, dispose: () => blobUrls.forEach((u) => URL.revokeObjectURL(u)) };
}

async function parseBundle(bundle: ModelBundle): Promise<THREE.Object3D> {
  const { manager, dispose } = makeManager(bundle);
  const buf = bundle.data.buffer.slice(bundle.data.byteOffset, bundle.data.byteOffset + bundle.data.byteLength) as ArrayBuffer;
  try {
    switch (bundle.ext) {
      case 'obj': {
        const text = new TextDecoder().decode(bundle.data);
        if (!/^\s*(v|f)\s/m.test(text)) throw new Error('The file does not contain OBJ vertex/face data.');
        return new OBJLoader(manager).parse(text);
      }
      case 'fbx': {
        const loader = new FBXLoader(manager);
        return loader.parse(buf, '');
      }
      case 'gltf':
      case 'glb': {
        const loader = new GLTFLoader(manager);
        const draco = new DRACOLoader(manager);
        draco.setDecoderPath('./draco/');
        loader.setDRACOLoader(draco);
        loader.setMeshoptDecoder(MeshoptDecoder);
        const data: ArrayBuffer | string = bundle.ext === 'gltf' ? new TextDecoder().decode(bundle.data) : buf;
        const gltf = await new Promise<{ scene: THREE.Object3D }>((resolve, reject) => loader.parse(data, '', resolve as never, reject));
        draco.dispose();
        return gltf.scene;
      }
      default:
        throw new Error(`Unsupported model format ".${bundle.ext}". Supported: OBJ, FBX, glTF, GLB.`);
    }
  } finally {
    // Keep blob URLs alive briefly for async sub-resource loads, then release.
    setTimeout(dispose, 10000);
  }
}

function sanitizeName(n: string | undefined, fallback: string) {
  const s = (n ?? '').trim().replace(/[^\w\- .]/g, '_');
  return s.length ? s.slice(0, 48) : fallback;
}

interface RawTris {
  name: string;
  setName: string;
  pos: Float32Array;
  nrm: Float32Array;
  uv: Float32Array | null;
}

function extractTriangles(root: THREE.Object3D): RawTris[] {
  root.updateMatrixWorld(true);
  const out: RawTris[] = [];
  let meshIndex = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!(mesh as { isMesh?: boolean }).isMesh || !mesh.geometry) return;
    const src = mesh.geometry as THREE.BufferGeometry;
    if (!src.attributes.position) return;
    meshIndex++;
    let g = src.clone();
    // Drop attributes we don't need so mergeVertices can weld properly.
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.morphAttributes = {};
    g.applyMatrix4(mesh.matrixWorld);
    if (!g.attributes.normal) {
      const groups = g.groups.slice();
      g = BufferGeometryUtils.mergeVertices(g, 1e-5);
      g.groups = groups;
      g.computeVertexNormals();
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups = g.groups.length ? g.groups : [{ start: 0, count: g.index ? g.index.count : g.attributes.position.count, materialIndex: 0 }];
    const index = g.index;
    const P = g.attributes.position;
    const N = g.attributes.normal;
    const U = g.attributes.uv ?? null;
    const byMat = new Map<number, number[]>();
    for (const gr of groups) {
      const mi = gr.materialIndex ?? 0;
      const list = byMat.get(mi) ?? [];
      const end = Math.min(gr.start + gr.count, index ? index.count : P.count);
      for (let i = gr.start; i + 2 < end; i += 3) {
        list.push(index ? index.getX(i) : i, index ? index.getX(i + 1) : i + 1, index ? index.getX(i + 2) : i + 2);
      }
      byMat.set(mi, list);
    }
    for (const [mi, verts] of byMat) {
      if (verts.length < 3) continue;
      const mat = mats[mi] ?? mats[0];
      const n = verts.length;
      const pos = new Float32Array(n * 3);
      const nrm = new Float32Array(n * 3);
      const uv = U ? new Float32Array(n * 2) : null;
      for (let k = 0; k < n; k++) {
        const v = verts[k];
        pos[k * 3] = P.getX(v); pos[k * 3 + 1] = P.getY(v); pos[k * 3 + 2] = P.getZ(v);
        nrm[k * 3] = N.getX(v); nrm[k * 3 + 1] = N.getY(v); nrm[k * 3 + 2] = N.getZ(v);
        if (uv && U) { uv[k * 2] = U.getX(v); uv[k * 2 + 1] = U.getY(v); }
      }
      // Normal matrix for normals (applyMatrix4 already transformed them, renormalise).
      for (let k = 0; k < n; k++) {
        const x = nrm[k * 3], y = nrm[k * 3 + 1], z = nrm[k * 3 + 2];
        const l = Math.hypot(x, y, z) || 1;
        nrm[k * 3] = x / l; nrm[k * 3 + 1] = y / l; nrm[k * 3 + 2] = z / l;
      }
      const meshName = sanitizeName(mesh.name, `Mesh_${meshIndex}`);
      const setName = sanitizeName((mat as THREE.Material | undefined)?.name, mats.length > 1 ? `${meshName}_mat${mi}` : 'Default');
      out.push({ name: meshName, setName, pos, nrm, uv });
    }
    g.dispose();
  });
  return out;
}

function buildModel(name: string, raws: RawTris[], forceUnwrap: boolean): ModelData {
  if (!raws.length) throw new Error('No mesh geometry was found in the file.');
  // Normalise into a 2-unit box centred at the origin.
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const r of raws) for (let i = 0; i < r.pos.length; i += 3) box.expandByPoint(v.set(r.pos[i], r.pos[i + 1], r.pos[i + 2]));
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const s = 2 / Math.max(size.x, size.y, size.z, 1e-9);
  for (const r of raws) {
    for (let i = 0; i < r.pos.length; i += 3) {
      r.pos[i] = (r.pos[i] - center.x) * s;
      r.pos[i + 1] = (r.pos[i + 1] - center.y) * s;
      r.pos[i + 2] = (r.pos[i + 2] - center.z) * s;
    }
  }

  // Group by texture set; unwrap a whole set together when needed so islands never overlap.
  const sets = new Map<string, RawTris[]>();
  for (const r of raws) sets.set(r.setName, [...(sets.get(r.setName) ?? []), r]);
  const unwrapped: string[] = [];
  const parts: ModelPart[] = [];
  let triangles = 0;
  for (const [setName, list] of sets) {
    const total = list.reduce((a, r) => a + r.pos.length, 0);
    const allPos = new Float32Array(total);
    let o = 0;
    for (const r of list) { allPos.set(r.pos, o); o += r.pos.length; }
    let allUv: Float32Array | null = new Float32Array((total / 3) * 2);
    o = 0;
    for (const r of list) {
      if (!r.uv) { allUv = null; break; }
      allUv.set(r.uv, o);
      o += r.uv.length;
    }
    if (forceUnwrap || uvsLookUnusable(allUv)) {
      allUv = autoUnwrap(allPos);
      unwrapped.push(setName);
    } else {
      // Wrap tiled UVs (e.g. 0..2) back into 0..1 per triangle would break islands; clamp outliers only.
      for (let i = 0; i < allUv!.length; i++) allUv![i] = Math.min(1, Math.max(0, allUv![i]));
    }
    const islands = computeIslands(allUv!);
    o = 0;
    let faceBase = 0;
    for (const r of list) {
      const n = r.pos.length / 3;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(r.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(r.nrm, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(allUv!.slice(o * 2, (o + n) * 2), 2));
      g.setAttribute('island', new THREE.BufferAttribute(islands.slice(o, o + n), 1));
      const face = new Float32Array(n);
      for (let k = 0; k < n; k++) face[k] = faceBase + Math.floor(k / 3);
      g.setAttribute('face', new THREE.BufferAttribute(face, 1));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      parts.push({ name: r.name, setName, geometry: g });
      o += n;
      faceBase += n / 3;
      triangles += n / 3;
    }
  }
  return { name, parts, setNames: [...sets.keys()], triangles, unwrappedSets: unwrapped };
}

export async function loadModelBundle(bundle: ModelBundle, forceUnwrap: boolean): Promise<ModelData> {
  if (!SUPPORTED_MODEL_EXT.includes(bundle.ext)) throw new Error(`Unsupported model format ".${bundle.ext}". Supported: OBJ, FBX, glTF, GLB.`);
  if (bundle.data.byteLength === 0) throw new Error('The model file is empty.');
  let root: THREE.Object3D;
  try {
    root = await parseBundle(bundle);
  } catch (e) {
    throw new Error(`Could not read "${bundle.name}": ${(e as Error)?.message ?? String(e)}`);
  }
  const raws = extractTriangles(root);
  return buildModel(bundle.name.replace(/\.[^.]+$/, ''), raws, forceUnwrap);
}

export const PRIMITIVES: { id: PrimitiveId; label: string }[] = [
  { id: 'sphere', label: 'Sphere' },
  { id: 'cube', label: 'Rounded Cube' },
  { id: 'cylinder', label: 'Cylinder' },
  { id: 'torus', label: 'Torus' },
  { id: 'torusKnot', label: 'Torus Knot' },
  { id: 'plane', label: 'Plane' },
];

export function createPrimitive(id: PrimitiveId): ModelData {
  let geo: THREE.BufferGeometry;
  let unwrap = false;
  switch (id) {
    case 'cube':
      geo = new RoundedBoxGeometry(1.6, 1.6, 1.6, 6, 0.12);
      unwrap = true;
      break;
    case 'cylinder':
      geo = new THREE.CylinderGeometry(0.8, 0.8, 2, 96, 4);
      unwrap = true;
      break;
    case 'torus':
      geo = new THREE.TorusGeometry(0.9, 0.38, 64, 160);
      break;
    case 'torusKnot':
      geo = new THREE.TorusKnotGeometry(0.75, 0.25, 400, 48);
      break;
    case 'plane':
      geo = new THREE.PlaneGeometry(2, 2, 1, 1);
      geo.rotateX(-Math.PI / 2);
      break;
    default:
      geo = new THREE.SphereGeometry(1, 128, 64);
  }
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: 'Default' }));
  mesh.name = PRIMITIVES.find((p) => p.id === id)?.label ?? 'Primitive';
  const raws = extractTriangles(mesh);
  for (const r of raws) r.setName = 'Default';
  geo.dispose();
  return buildModel(mesh.name, raws, unwrap);
}
