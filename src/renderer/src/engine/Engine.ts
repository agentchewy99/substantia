// The texturing engine: owns the WebGL renderer, per texture-set GPU state, layer textures and compositing.
import * as THREE from 'three';
import { GPU, createRT, rawMaterial, setDefines, type RT } from './gpu';
import * as S from './shaders';
import {
  BLEND_INDEX,
  CHANNELS,
  PATTERN_INDEX,
  walkLayers,
  type ChannelId,
  type FillLayer,
  type Layer,
  type MaterialDef,
  type Projection,
  type TextureSetDoc,
} from '../core/types';
import { getState, setState, onDocChange, referencedIds, toast } from '../state/store';
import { history } from './History';
import type { ModelData, ModelPart } from './model';

export const CH_KIND: Record<ChannelId, number> = { baseColor: 0, roughness: 1, metallic: 1, normal: 2, height: 3 };
export const CH_INDEX: Record<ChannelId, number> = { baseColor: 0, roughness: 1, metallic: 2, normal: 3, height: 4 };
export const BASE_VALUE: Record<ChannelId, [number, number, number]> = {
  baseColor: [0.5, 0.5, 0.5],
  roughness: [0.5, 0.5, 0.5],
  metallic: [0, 0, 0],
  normal: [0.5, 0.5, 1],
  height: [0.5, 0.5, 0.5],
};

const SRGB_MAP_FRAGMENT = /* glsl */ `
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb * 0.0773993808,
    pow( sampledDiffuseColor.rgb * 0.9478672986 + vec3( 0.0521327014 ), vec3( 2.4 ) ),
    vec3( lessThan( vec3( 0.04045 ), sampledDiffuseColor.rgb ) ) );
  diffuseColor *= sampledDiffuseColor;
#endif
`;

/** GPU state of one texture set. */
export class SetGPU {
  readonly id: string;
  name: string;
  resolution: number;
  readonly uvScene = new THREE.Scene();
  uvMeshes: THREE.Mesh[] = [];
  parts: ModelPart[] = [];
  coverage: RT;
  outputs: Record<ChannelId, RT>;
  ao: RT | null = null;
  dirty = new Set<ChannelId>(CHANNELS);
  readonly viewMaterial: THREE.MeshStandardMaterial;

  constructor(id: string, name: string, resolution: number) {
    this.id = id;
    this.name = name;
    this.resolution = resolution;
    this.coverage = createRT(resolution, { linear: false });
    this.outputs = Object.fromEntries(CHANNELS.map((c) => [c, createRT(resolution, { mip: true })])) as Record<ChannelId, RT>;
    this.viewMaterial = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, side: THREE.FrontSide });
    this.viewMaterial.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', SRGB_MAP_FRAGMENT);
    };
    this.bindOutputs();
  }

  bindOutputs() {
    const m = this.viewMaterial;
    m.map = this.outputs.baseColor.texture;
    m.roughnessMap = this.outputs.roughness.texture;
    m.metalnessMap = this.outputs.metallic.texture;
    m.normalMap = this.outputs.normal.texture;
    m.bumpMap = this.outputs.height.texture;
    m.aoMap = this.ao?.texture ?? null;
    m.needsUpdate = true;
  }

  setParts(parts: ModelPart[]) {
    for (const m of this.uvMeshes) this.uvScene.remove(m);
    this.parts = parts;
    this.uvMeshes = parts.map((p) => {
      const mesh = new THREE.Mesh(p.geometry);
      mesh.frustumCulled = false;
      this.uvScene.add(mesh);
      return mesh;
    });
  }

  dispose() {
    this.coverage.dispose();
    Object.values(this.outputs).forEach((o) => o.dispose());
    this.ao?.dispose();
    this.viewMaterial.dispose();
  }
}

export function materialUniforms(): Record<string, THREE.IUniform> {
  return {
    uColorA: { value: new THREE.Vector3() },
    uColorB: { value: new THREE.Vector3() },
    uRoughA: { value: 0.5 },
    uRoughB: { value: 0.5 },
    uMetalA: { value: 0 },
    uMetalB: { value: 0 },
    uScale: { value: 1 },
    uDetail: { value: 0.5 },
    uContrast: { value: 0.5 },
    uHeightAmt: { value: 0 },
    uNormalStrength: { value: 1 },
    uSeed: { value: 0 },
    uProjection: { value: 0 },
    uTiling: { value: 1 },
    uRotation: { value: 0 },
    uOffset: { value: new THREE.Vector2() },
    uImgBase: { value: null },
    uImgRough: { value: null },
    uImgMetal: { value: null },
    uImgHeight: { value: null },
    uImgNormal: { value: null },
    uImgFlags: { value: 0 },
  };
}

export interface MaterialPlacement {
  projection: Projection;
  tiling: number;
  rotation: number;
  offset: [number, number];
}

export const DEFAULT_PLACEMENT: MaterialPlacement = { projection: 'triplanar', tiling: 1, rotation: 0, offset: [0, 0] };

type Listener = () => void;

export class Engine {
  renderer!: THREE.WebGLRenderer;
  gpu!: GPU;
  ready = false;
  readonly sets = new Map<string, SetGPU>();
  model: ModelData | null = null;
  /** Layer channel textures (`layerId:channel`) and masks (`maskId`). */
  readonly resources = new Map<string, RT>();
  private fillCache = new Map<string, { rt: RT; hash: string }>();
  private images = new Map<string, { tex: THREE.Texture; loaded: boolean; failed: boolean }>();
  readonly depthScene = new THREE.Scene();
  private depthMat!: THREE.RawShaderMaterial;
  private fillMat!: THREE.RawShaderMaterial;
  private blendMat!: THREE.RawShaderMaterial;
  private finalizeMat!: THREE.RawShaderMaterial;
  private dilateMat!: THREE.RawShaderMaterial;
  private coverageMat!: THREE.RawShaderMaterial;
  private h2nMat!: THREE.RawShaderMaterial;
  private aoMat!: THREE.RawShaderMaterial;
  private aoResolveMat!: THREE.RawShaderMaterial;
  whiteTex!: THREE.DataTexture;
  private frameListeners = new Set<Listener>();
  private modelListeners = new Set<Listener>();
  /** Called every animation frame before rendering. */
  beforeFrame: (() => void) | null = null;
  renderView: (() => void) | null = null;
  needsRender = true;

  init(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    renderer.autoClear = false;
    this.gpu = new GPU(renderer);
    const gl = this.gpu.gl;
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
      throw new Error('This GPU/driver does not support floating point render targets (EXT_color_buffer_float), required for texture compositing.');
    }
    gl.getExtension('OES_texture_float_linear');
    this.whiteTex = this.gpu.dataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);

    this.depthMat = rawMaterial(S.DEPTH_VERT, S.DEPTH_FRAG, { uViewProj: { value: new THREE.Matrix4() } }, { depthTest: true, depthWrite: true });
    this.fillMat = rawMaterial(S.UV_SPACE_VERT, S.FILL_FRAG, materialUniforms());
    this.blendMat = rawMaterial(S.QUAD_VERT, S.BLEND_FRAG, {
      uDst: { value: null },
      uSrc: { value: null },
      uMask: { value: null },
      uHasMask: { value: 0 },
      uMaskInvert: { value: 0 },
      uOpacity: { value: 1 },
      uMode: { value: 0 },
      uKind: { value: 0 },
      uNormalCombine: { value: 1 },
    });
    this.finalizeMat = rawMaterial(S.QUAD_VERT, S.FINALIZE_FRAG, { uSrc: { value: null }, uCoverage: { value: null }, uScalar: { value: 0 } });
    this.dilateMat = rawMaterial(S.QUAD_VERT, S.DILATE_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFinal: { value: 0 } });
    this.coverageMat = rawMaterial(S.UV_SPACE_VERT, S.COVERAGE_FRAG, {});
    this.h2nMat = rawMaterial(S.QUAD_VERT, S.HEIGHT_TO_NORMAL_FRAG, {
      uHeight: { value: null },
      uNormal: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uStrength: { value: 8 },
      uDirectX: { value: 0 },
    });
    this.aoMat = rawMaterial(
      S.UV_SPACE_VERT,
      S.AO_FRAG,
      { uDepth: { value: null }, uLightVP: { value: new THREE.Matrix4() }, uDir: { value: new THREE.Vector3() }, uBias: { value: 0.004 } },
      { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor },
    );
    this.aoResolveMat = rawMaterial(S.QUAD_VERT, S.AO_RESOLVE_FRAG, { uSrc: { value: null } });

    onDocChange(() => {
      this.syncSets();
      this.markAllDirty();
    });
    history.onTrim = () => this.gc();
    this.ready = true;
    const loop = () => {
      requestAnimationFrame(loop);
      this.frame();
    };
    requestAnimationFrame(loop);
  }

  onFrame(l: Listener) {
    this.frameListeners.add(l);
    return () => this.frameListeners.delete(l);
  }
  onModelChange(l: Listener) {
    this.modelListeners.add(l);
    return () => this.modelListeners.delete(l);
  }

  private frame() {
    if (!this.ready) return;
    try {
      this.beforeFrame?.();
      let changed = false;
      for (const set of this.sets.values()) {
        if (set.dirty.size) {
          this.compositeSet(set);
          changed = true;
        }
      }
      if (changed) this.needsRender = true;
      if (this.needsRender) {
        this.needsRender = false;
        this.renderView?.();
        this.frameListeners.forEach((l) => l());
      }
    } catch (e) {
      console.error(e);
      this.ready = false;
      toast(`Rendering error: ${(e as Error).message}`, 'error');
      // Try to recover on the next frame.
      setTimeout(() => (this.ready = true), 1000);
    }
  }

  markAllDirty() {
    for (const s of this.sets.values()) CHANNELS.forEach((c) => s.dirty.add(c));
    this.needsRender = true;
  }

  markDirty(setId: string, channels: ChannelId[]) {
    const s = this.sets.get(setId);
    if (!s) return;
    channels.forEach((c) => s.dirty.add(c));
    this.needsRender = true;
  }

  // ---------------------------------------------------------------------------------------------
  // Model / texture sets
  // ---------------------------------------------------------------------------------------------
  /** Installs a model. Texture set GPU state is created for each document texture set (matched by name). */
  setModel(model: ModelData) {
    this.model = model;
    // depth scene for occlusion / AO
    this.depthScene.clear();
    for (const p of model.parts) {
      const m = new THREE.Mesh(p.geometry, this.depthMat);
      m.frustumCulled = false;
      this.depthScene.add(m);
    }
    for (const s of this.sets.values()) s.dispose();
    this.sets.clear();
    this.syncSets();
    this.modelListeners.forEach((l) => l());
  }

  private syncSets() {
    const doc = getState().doc;
    if (!doc || !this.model) return;
    const live = new Set<string>();
    for (const ts of doc.textureSets) {
      live.add(ts.id);
      let s = this.sets.get(ts.id);
      if (!s) {
        s = new SetGPU(ts.id, ts.name, ts.resolution);
        s.setParts(this.model.parts.filter((p) => p.setName === ts.name));
        this.sets.set(ts.id, s);
        this.renderCoverage(s);
        this.modelListeners.forEach((l) => l());
      } else if (s.resolution !== ts.resolution) {
        this.resampleSet(s, ts.resolution);
      }
    }
    for (const [id, s] of this.sets) {
      if (!live.has(id)) {
        s.dispose();
        this.sets.delete(id);
      }
    }
  }

  renderUV(set: SetGPU, material: THREE.Material, target: RT) {
    for (const m of set.uvMeshes) m.material = material;
    this.gpu.renderScene(set.uvScene, target);
  }

  private renderCoverage(set: SetGPU, target: RT = set.coverage) {
    this.gpu.fill(target, 0, 0, 0, 0);
    this.renderUV(set, this.coverageMat, target);
  }

  coverageAt(set: SetGPU, res: number): { rt: RT; temp: boolean } {
    if (res === set.resolution) return { rt: set.coverage, temp: false };
    const rt = createRT(res, { linear: false });
    this.renderCoverage(set, rt);
    return { rt, temp: true };
  }

  setDoc(setId: string): TextureSetDoc | null {
    return getState().doc?.textureSets.find((t) => t.id === setId) ?? null;
  }

  setOfLayer(layerId: string): SetGPU | null {
    const doc = getState().doc;
    if (!doc) return null;
    for (const ts of doc.textureSets) {
      let hit = false;
      walkLayers(ts.layers, (l) => {
        if (l.id === layerId || l.mask?.id === layerId) hit = true;
      });
      if (hit) return this.sets.get(ts.id) ?? null;
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------
  // Resources
  // ---------------------------------------------------------------------------------------------
  channelKey(layerId: string, ch: ChannelId) {
    return `${layerId}:${ch}`;
  }

  getResource(key: string) {
    return this.resources.get(key) ?? null;
  }

  /** Returns the texture for a paint layer channel, creating an empty (transparent) one on demand. */
  ensureChannel(layerId: string, ch: ChannelId, size: number): RT {
    const key = this.channelKey(layerId, ch);
    let rt = this.resources.get(key);
    if (!rt || rt.width !== size) {
      rt?.dispose();
      rt = createRT(size);
      const b = BASE_VALUE[ch];
      this.gpu.fill(rt, b[0], b[1], b[2], 0);
      this.resources.set(key, rt);
    }
    return rt;
  }

  ensureMask(maskId: string, size: number, value: number): RT {
    let rt = this.resources.get(maskId);
    if (!rt || rt.width !== size) {
      rt?.dispose();
      rt = createRT(size);
      this.gpu.fill(rt, value, value, value, 1);
      this.resources.set(maskId, rt);
    }
    return rt;
  }

  setResourceData(key: string, size: number, data: Uint8Array) {
    let rt = this.resources.get(key);
    if (!rt || rt.width !== size) {
      rt?.dispose();
      rt = createRT(size);
      this.resources.set(key, rt);
    }
    this.gpu.write(rt, data, 0, 0, size, size);
  }

  readResource(key: string): Uint8Array | null {
    const rt = this.resources.get(key);
    return rt ? this.gpu.read(rt) : null;
  }

  /** Copies textures of a layer subtree to new ids (used by duplicate). */
  copyResources(idMap: Map<string, string>) {
    for (const [oldId, newIdV] of idMap) {
      for (const ch of CHANNELS) {
        const src = this.resources.get(this.channelKey(oldId, ch));
        if (src) {
          const dst = createRT(src.width);
          this.gpu.copy(src.texture, dst);
          this.resources.set(this.channelKey(newIdV, ch), dst);
        }
      }
      const srcMask = this.resources.get(oldId);
      if (srcMask) {
        const dst = createRT(srcMask.width);
        this.gpu.copy(srcMask.texture, dst);
        this.resources.set(newIdV, dst);
      }
    }
  }

  /** Disposes resources no longer referenced by the document or the history. */
  gc() {
    const ids = referencedIds();
    for (const [key, rt] of this.resources) {
      const owner = key.split(':')[0];
      if (!ids.has(owner)) {
        rt.dispose();
        this.resources.delete(key);
      }
    }
    for (const [key, c] of this.fillCache) {
      if (!ids.has(key.split(':')[0])) {
        c.rt.dispose();
        this.fillCache.delete(key);
      }
    }
  }

  disposeAllResources() {
    for (const rt of this.resources.values()) rt.dispose();
    this.resources.clear();
    for (const c of this.fillCache.values()) c.rt.dispose();
    this.fillCache.clear();
    this.gpu?.clearPool();
  }

  /** Records an undoable whole-texture operation over the given resource keys. */
  textureOp(label: string, keys: string[], fn: () => void) {
    const before = keys.map((k) => ({ k, size: this.resources.get(k)?.width ?? 0, data: this.readResource(k) }));
    fn();
    const after = keys.map((k) => ({ k, size: this.resources.get(k)?.width ?? 0, data: this.readResource(k) }));
    const restore = (list: typeof before) => {
      for (const e of list) {
        if (e.data) this.setResourceData(e.k, e.size, e.data);
        else {
          this.resources.get(e.k)?.dispose();
          this.resources.delete(e.k);
        }
      }
      this.markAllDirty();
    };
    const bytes = [...before, ...after].reduce((a, e) => a + (e.data?.byteLength ?? 0), 0);
    history.push({ label, bytes, undo: () => restore(before), redo: () => restore(after) });
    setState({ dirty: true });
    this.markAllDirty();
  }

  /** Changes the texture set resolution, resampling every layer texture. Not undoable. */
  changeResolution(setId: string, res: number) {
    const set = this.sets.get(setId);
    const doc = getState().doc;
    const ts = doc?.textureSets.find((t) => t.id === setId);
    if (!set || !doc || !ts) return;
    history.clear();
    const keys: string[] = [];
    walkLayers(ts.layers, (l) => {
      CHANNELS.forEach((c) => keys.push(this.channelKey(l.id, c)));
      if (l.mask) keys.push(l.mask.id);
    });
    for (const k of keys) {
      const old = this.resources.get(k);
      if (!old) continue;
      const rt = createRT(res);
      this.gpu.copy(old.texture, rt);
      old.dispose();
      this.resources.set(k, rt);
    }
    this.resampleSet(set, res);
  }

  private resampleSet(set: SetGPU, res: number) {
    set.resolution = res;
    set.coverage.dispose();
    set.coverage = createRT(res, { linear: false });
    this.renderCoverage(set);
    for (const c of CHANNELS) {
      set.outputs[c].dispose();
      set.outputs[c] = createRT(res, { mip: true });
    }
    if (set.ao) {
      const ao = createRT(res, { mip: true });
      this.gpu.copy(set.ao.texture, ao);
      set.ao.dispose();
      set.ao = ao;
    }
    for (const [k, c] of this.fillCache) {
      if (c.rt.width !== res) {
        c.rt.dispose();
        this.fillCache.delete(k);
      }
    }
    set.bindOutputs();
    CHANNELS.forEach((c) => set.dirty.add(c));
    this.needsRender = true;
  }

  // ---------------------------------------------------------------------------------------------
  // Materials
  // ---------------------------------------------------------------------------------------------
  private imageTexture(url: string | undefined): THREE.Texture | null {
    if (!url) return null;
    const hit = this.images.get(url);
    if (hit) return hit.loaded ? hit.tex : null;
    const tex = new THREE.Texture();
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.flipY = true;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.anisotropy = 8;
    const entry = { tex, loaded: false, failed: false };
    this.images.set(url, entry);
    const img = new Image();
    img.onload = () => {
      tex.image = img;
      tex.needsUpdate = true;
      entry.loaded = true;
      this.invalidateFillCache();
      this.markAllDirty();
    };
    img.onerror = () => {
      entry.failed = true;
      toast('An image map of a material could not be decoded.', 'error');
    };
    img.src = url;
    return null;
  }

  /**
   * Configures a material-evaluating shader for a material and output channel (selects the compile-time
   * pattern/channel variant and writes the uniforms). Returns false while image maps are still loading.
   */
  applyMaterial(mat: THREE.RawShaderMaterial, def: MaterialDef, ch: ChannelId, place: MaterialPlacement = DEFAULT_PLACEMENT): boolean {
    setDefines(mat, { PATTERN: PATTERN_INDEX[def.pattern] ?? 0, CHANNEL: CH_INDEX[ch] });
    const u = mat.uniforms;
    (u.uColorA.value as THREE.Vector3).fromArray(def.colorA);
    (u.uColorB.value as THREE.Vector3).fromArray(def.colorB);
    u.uRoughA.value = def.roughnessA;
    u.uRoughB.value = def.roughnessB;
    u.uMetalA.value = def.metallicA;
    u.uMetalB.value = def.metallicB;
    u.uScale.value = def.scale;
    u.uDetail.value = def.detail;
    u.uContrast.value = def.contrast;
    u.uHeightAmt.value = def.height;
    u.uNormalStrength.value = def.normalStrength;
    u.uSeed.value = def.seed;
    u.uProjection.value = place.projection === 'uv' ? 1 : 0;
    u.uTiling.value = place.tiling;
    u.uRotation.value = (place.rotation * Math.PI) / 180;
    (u.uOffset.value as THREE.Vector2).set(place.offset[0], place.offset[1]);
    let flags = 0;
    let ready = true;
    if (def.pattern === 'image') {
      const keys: [keyof NonNullable<MaterialDef['images']>, string, number][] = [
        ['baseColor', 'uImgBase', 1],
        ['roughness', 'uImgRough', 2],
        ['metallic', 'uImgMetal', 4],
        ['height', 'uImgHeight', 8],
        ['normal', 'uImgNormal', 16],
      ];
      for (const [k, uni, bit] of keys) {
        const url = def.images?.[k];
        const tex = this.imageTexture(url);
        if (url && !tex && !this.images.get(url)?.failed) ready = false;
        u[uni].value = tex ?? this.whiteTex;
        if (tex) flags |= bit;
      }
    } else {
      for (const uni of ['uImgBase', 'uImgRough', 'uImgMetal', 'uImgHeight', 'uImgNormal']) u[uni].value = this.whiteTex;
    }
    u.uImgFlags.value = flags;
    return ready;
  }

  invalidateFillCache() {
    for (const c of this.fillCache.values()) c.hash = '';
  }

  /** Evaluates a material channel over a texture set's UV layout into `target`. */
  renderMaterial(set: SetGPU, def: MaterialDef, place: MaterialPlacement, ch: ChannelId, target: RT): boolean {
    const ready = this.applyMaterial(this.fillMat, def, ch, place);
    const b = BASE_VALUE[ch];
    this.gpu.fill(target, b[0], b[1], b[2], 0);
    this.renderUV(set, this.fillMat, target);
    return ready;
  }

  private fillTexture(set: SetGPU, layer: FillLayer, ch: ChannelId, res: number): { tex: THREE.Texture; temp: RT | null } {
    const place: MaterialPlacement = { projection: layer.projection, tiling: layer.tiling, rotation: layer.rotation, offset: layer.offset };
    if (res !== set.resolution) {
      const temp = this.gpu.acquire(res);
      this.renderMaterial(set, layer.material, place, ch, temp);
      return { tex: temp.texture, temp };
    }
    const key = `${layer.id}:${ch}`;
    const hash = JSON.stringify([layer.material, place, res]);
    let c = this.fillCache.get(key);
    if (!c || c.rt.width !== res) {
      c?.rt.dispose();
      c = { rt: createRT(res), hash: '' };
      this.fillCache.set(key, c);
    }
    if (c.hash !== hash) {
      const ready = this.renderMaterial(set, layer.material, place, ch, c.rt);
      c.hash = ready ? hash : '';
    }
    return { tex: c.rt.texture, temp: null };
  }

  // ---------------------------------------------------------------------------------------------
  // Compositing
  // ---------------------------------------------------------------------------------------------
  private compositeStack(set: SetGPU, layers: Layer[], ch: ChannelId, res: number, isRoot: boolean): RT {
    const gpu = this.gpu;
    let acc = gpu.acquire(res, 'half');
    const b = BASE_VALUE[ch];
    gpu.fill(acc, b[0], b[1], b[2], isRoot ? 1 : 0);
    const u = this.blendMat.uniforms;
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      if (!l.visible || !l.channels[ch] || l.opacity <= 0) continue;
      let src: THREE.Texture | null = null;
      let temp: RT | null = null;
      if (l.type === 'paint') {
        src = this.resources.get(this.channelKey(l.id, ch))?.texture ?? null;
      } else if (l.type === 'fill') {
        const f = this.fillTexture(set, l, ch, res);
        src = f.tex;
        temp = f.temp;
      } else {
        if (!l.children.length) continue;
        temp = this.compositeStack(set, l.children, ch, res, false);
        src = temp.texture;
      }
      if (!src) continue;
      const maskTex = l.mask?.enabled ? this.resources.get(l.mask.id)?.texture ?? null : null;
      u.uDst.value = acc.texture;
      u.uSrc.value = src;
      u.uMask.value = maskTex ?? this.whiteTex;
      u.uHasMask.value = maskTex ? 1 : 0;
      u.uMaskInvert.value = l.mask?.inverted ? 1 : 0;
      u.uOpacity.value = l.opacity;
      u.uMode.value = BLEND_INDEX[l.blend];
      u.uKind.value = CH_KIND[ch];
      u.uNormalCombine.value = l.normalCombine ? 1 : 0;
      const out = gpu.acquire(res, 'half');
      gpu.pass(this.blendMat, out);
      gpu.release(acc);
      acc = out;
      if (temp) gpu.release(temp);
    }
    return acc;
  }

  /** Composites one channel to `target` (RGBA8), with `dilate` texels of edge padding. */
  compositeChannel(set: SetGPU, ch: ChannelId, res: number, target: RT, dilate: number) {
    const doc = this.setDoc(set.id);
    if (!doc) return;
    const gpu = this.gpu;
    const acc = this.compositeStack(set, doc.layers, ch, res, true);
    const cov = this.coverageAt(set, res);
    const a = gpu.acquire(res);
    this.finalizeMat.uniforms.uSrc.value = acc.texture;
    this.finalizeMat.uniforms.uCoverage.value = cov.rt.texture;
    this.finalizeMat.uniforms.uScalar.value = CH_KIND[ch] === 1 || CH_KIND[ch] === 3 ? 1 : 0;
    gpu.pass(this.finalizeMat, a);
    gpu.release(acc);
    if (cov.temp) cov.rt.dispose();
    this.dilate(a, target, dilate);
    gpu.release(a);
  }

  /** Edge padding from `src` (alpha = coverage) into `dst` (alpha forced to 1). */
  dilate(src: RT, dst: RT, steps: number) {
    const gpu = this.gpu;
    const u = this.dilateMat.uniforms;
    (u.uTexel.value as THREE.Vector2).set(1 / src.width, 1 / src.height);
    let cur = src;
    let tmpA: RT | null = null;
    let tmpB: RT | null = null;
    for (let i = 0; i < steps; i++) {
      const out = i % 2 === 0 ? (tmpA ??= gpu.acquire(src.width)) : (tmpB ??= gpu.acquire(src.width));
      u.uSrc.value = cur.texture;
      u.uFinal.value = 0;
      gpu.pass(this.dilateMat, out);
      cur = out;
    }
    u.uSrc.value = cur.texture;
    u.uFinal.value = 1;
    gpu.pass(this.dilateMat, dst);
    if (tmpA) gpu.release(tmpA);
    if (tmpB) gpu.release(tmpB);
  }

  /** While a stroke is in progress the viewport uses minimal edge padding for speed. */
  interactive = false;

  private compositeSet(set: SetGPU) {
    const dil = this.interactive ? Math.min(1, getState().prefs.viewportDilation) : getState().prefs.viewportDilation;
    for (const ch of [...set.dirty]) {
      this.compositeChannel(set, ch, set.resolution, set.outputs[ch], dil);
    }
    set.dirty.clear();
  }

  /** Builds the final tangent space normal (painted normal combined with height-derived detail). */
  normalFromHeight(heightTex: THREE.Texture, normalTex: THREE.Texture, res: number, target: RT, strength: number, directX: boolean) {
    const u = this.h2nMat.uniforms;
    u.uHeight.value = heightTex;
    u.uNormal.value = normalTex;
    (u.uTexel.value as THREE.Vector2).set(1 / res, 1 / res);
    u.uStrength.value = strength;
    u.uDirectX.value = directX ? 1 : 0;
    this.gpu.pass(this.h2nMat, target);
  }

  // ---------------------------------------------------------------------------------------------
  // Ambient occlusion baking
  // ---------------------------------------------------------------------------------------------
  async bakeAO(set: SetGPU, samples = 128, onProgress?: (f: number) => void): Promise<void> {
    if (!this.model) return;
    const gpu = this.gpu;
    const res = set.resolution;
    const depthSize = 1024;
    const depthRT = new THREE.WebGLRenderTarget(depthSize, depthSize, {
      depthTexture: new THREE.DepthTexture(depthSize, depthSize, THREE.FloatType),
      depthBuffer: true,
    });
    depthRT.depthTexture!.minFilter = THREE.NearestFilter;
    depthRT.depthTexture!.magFilter = THREE.NearestFilter;
    const accum = createRT(res, { half: true });
    gpu.fill(accum, 0, 0, 0, 0);
    const radius = Math.sqrt(3) * 1.02; // model normalised to a 2-unit box
    const cam = new THREE.OrthographicCamera(-radius, radius, radius, -radius, 0.01, radius * 4);
    const vp = new THREE.Matrix4();
    const dir = new THREE.Vector3();
    const golden = Math.PI * (3 - Math.sqrt(5));
    const r = this.renderer;
    for (let i = 0; i < samples; i++) {
      const y = 1 - (i + 0.5) * (2 / samples);
      const rr = Math.sqrt(1 - y * y);
      const th = golden * i;
      dir.set(Math.cos(th) * rr, y, Math.sin(th) * rr).normalize();
      cam.position.copy(dir).multiplyScalar(radius * 2);
      cam.up.set(Math.abs(dir.y) > 0.99 ? 1 : 0, Math.abs(dir.y) > 0.99 ? 0 : 1, 0);
      cam.lookAt(0, 0, 0);
      cam.updateMatrixWorld();
      vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      (this.depthMat.uniforms.uViewProj.value as THREE.Matrix4).copy(vp);
      r.setRenderTarget(depthRT);
      r.setClearColor(0x000000, 0);
      r.clear(true, true, false);
      r.render(this.depthScene, cam);
      r.setRenderTarget(null);
      const u = this.aoMat.uniforms;
      u.uDepth.value = depthRT.depthTexture;
      (u.uLightVP.value as THREE.Matrix4).copy(vp);
      (u.uDir.value as THREE.Vector3).copy(dir);
      this.renderUV(set, this.aoMat, accum);
      if (i % 16 === 15) {
        onProgress?.((i + 1) / samples);
        await new Promise((res2) => setTimeout(res2, 0));
      }
    }
    const resolved = gpu.acquire(res);
    this.aoResolveMat.uniforms.uSrc.value = accum.texture;
    gpu.pass(this.aoResolveMat, resolved);
    // coverage into alpha for padding
    const withCov = gpu.acquire(res);
    this.finalizeMat.uniforms.uSrc.value = resolved.texture;
    this.finalizeMat.uniforms.uCoverage.value = set.coverage.texture;
    this.finalizeMat.uniforms.uScalar.value = 1;
    gpu.pass(this.finalizeMat, withCov);
    if (!set.ao || set.ao.width !== res) {
      set.ao?.dispose();
      set.ao = createRT(res, { mip: true });
    }
    this.dilate(withCov, set.ao, 8);
    gpu.release(resolved);
    gpu.release(withCov);
    accum.dispose();
    depthRT.depthTexture?.dispose();
    depthRT.dispose();
    set.bindOutputs();
    setState((s) => ({ aoBaked: { ...s.aoBaked, [set.id]: true } }));
    this.needsRender = true;
  }

  /** Renders scene depth of the whole model from a camera (for brush occlusion). */
  renderDepth(camera: THREE.Camera, target: THREE.WebGLRenderTarget) {
    camera.updateMatrixWorld();
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    (this.depthMat.uniforms.uViewProj.value as THREE.Matrix4).copy(vp);
    const r = this.renderer;
    r.setRenderTarget(target);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    r.render(this.depthScene, camera);
    r.setRenderTarget(null);
  }

  clearAO(set: SetGPU) {
    set.ao?.dispose();
    set.ao = null;
    set.bindOutputs();
    setState((s) => ({ aoBaked: { ...s.aoBaked, [set.id]: false } }));
    this.needsRender = true;
  }

  /** Reads a single composited texel (RGBA8) of a channel output at a UV coordinate. */
  sampleOutput(setId: string, ch: ChannelId, uv: THREE.Vector2): [number, number, number] | null {
    const set = this.sets.get(setId);
    if (!set) return null;
    const x = Math.min(set.resolution - 1, Math.max(0, Math.floor(uv.x * set.resolution)));
    const y = Math.min(set.resolution - 1, Math.max(0, Math.floor(uv.y * set.resolution)));
    const px = this.gpu.read(set.outputs[ch], x, y, 1, 1);
    return [px[0] / 255, px[1] / 255, px[2] / 255];
  }

  gpuMemoryEstimate(): number {
    let bytes = 0;
    for (const rt of this.resources.values()) bytes += rt.width * rt.height * 4;
    for (const c of this.fillCache.values()) bytes += c.rt.width * c.rt.height * 4;
    for (const s of this.sets.values()) bytes += s.resolution * s.resolution * 4 * 7;
    return bytes;
  }
}

export const engine = new Engine();
