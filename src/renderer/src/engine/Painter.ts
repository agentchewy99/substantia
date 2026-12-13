// Texture painting: screen-space projected brush dabs rasterised in UV space into the active layer textures.
import * as THREE from 'three';
import { engine, type SetGPU } from './Engine';
import { rawMaterial, setDefines, type RT } from './gpu';
import * as S from './shaders';
import { materialUniforms } from './Engine';
import type { Viewport, HitInfo } from './Viewport';
import { history } from './History';
import { getState, setState, activeLayer, toast } from '../state/store';
import { BRUSH_TYPES, CHANNELS, type ChannelId, type Layer } from '../core/types';
import { materialById } from '../core/library';

interface PaintTarget {
  key: string;
  channel: ChannelId | 'mask';
  rt: RT;
  snapshot: RT;
}

interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
  before: Uint8Array;
  after: Uint8Array | null;
}

const TILE_GRID = 64;

export class Painter {
  private vp: Viewport;
  private dabMat: THREE.RawShaderMaterial;
  private applyMat: THREE.RawShaderMaterial;
  private reduceMat: THREE.RawShaderMaterial;
  private alphaTextures = new Map<string, THREE.Texture>();
  private depthRT: THREE.WebGLRenderTarget | null = null;
  private stroke: {
    set: SetGPU;
    layer: Layer;
    targets: PaintTarget[];
    strokeRT: RT;
    last: { x: number; y: number; p: number } | null;
    carry: number;
    dirtyChannels: ChannelId[];
    lastAngle: number;
  } | null = null;
  /** Last painted position (client coords) for shift-click straight lines. */
  private lastStrokeEnd: { x: number; y: number } | null = null;
  private lastStrokeSet: string | null = null;

  constructor(vp: Viewport) {
    this.vp = vp;
    this.dabMat = rawMaterial(
      S.UV_SPACE_VERT,
      S.DAB_FRAG,
      {
        uMode: { value: 0 },
        uFillId: { value: 0 },
        uViewProj: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uViewport: { value: new THREE.Vector2() },
        uCenter: { value: new THREE.Vector2() },
        uRadius: { value: 10 },
        uHardness: { value: 0.5 },
        uFlow: { value: 1 },
        uAngle: { value: 0 },
        uSeed: { value: 0 },
        uDepth: { value: null },
        uUseDepth: { value: 1 },
        uNear: { value: 0.1 },
        uFar: { value: 100 },
        uOrtho: { value: 0 },
        uBackface: { value: 1 },
        uAlpha: { value: null },
      },
      { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor },
    );
    this.applyMat = rawMaterial(S.UV_SPACE_VERT, S.APPLY_FRAG, {
      ...materialUniforms(),
      uSnapshot: { value: null },
      uStroke: { value: null },
      uRes: { value: new THREE.Vector2() },
      uOpacity: { value: 1 },
      uErase: { value: 0 },
      uIsMask: { value: 0 },
      uValue: { value: new THREE.Vector4() },
    });
    this.reduceMat = rawMaterial(S.QUAD_VERT, S.REDUCE_FRAG, { uSrc: { value: null }, uBlock: { value: 1 } });
  }

  /**
   * Compiles the shaders used by ordinary painting ahead of time so the first stroke does not stall.
   * Uses KHR_parallel_shader_compile through three's compileAsync where available.
   */
  async warmUp(set: SetGPU) {
    const r = engine.renderer;
    const brushType = BRUSH_TYPES.find((t) => t.id === getState().brush.type)?.index ?? 1;
    setDefines(this.dabMat, { BRUSH_TYPE: brushType });
    setDefines(this.applyMat, { USE_MATERIAL: false });
    for (const m of set.uvMeshes) m.material = this.dabMat;
    try {
      await r.compileAsync(set.uvScene, engine.gpu.cam);
      for (const m of set.uvMeshes) m.material = this.applyMat;
      await r.compileAsync(set.uvScene, engine.gpu.cam);
    } catch (e) {
      console.warn('shader warm-up', e);
    }
  }

  get painting() {
    return !!this.stroke;
  }

  // ---------------------------------------------------------------------------------------------
  // Tool entry points
  // ---------------------------------------------------------------------------------------------
  pointerDown(e: PointerEvent): boolean {
    const s = getState();
    if (!s.doc || !engine.model) return false;
    const tool = s.tool;
    if (tool === 'picker') {
      this.pickColor(e.clientX, e.clientY);
      return false;
    }
    if (tool === 'fill') {
      this.fillAt(e.clientX, e.clientY);
      return false;
    }
    if (!this.beginStroke(e)) return false;
    if (e.shiftKey && this.lastStrokeEnd && this.lastStrokeSet === this.stroke!.set.id) {
      // Straight line from the previous stroke end.
      this.stroke!.last = { x: this.lastStrokeEnd.x, y: this.lastStrokeEnd.y, p: this.pressure(e) };
      this.dabTo(e.clientX, e.clientY, this.pressure(e));
    } else {
      this.dab(e.clientX, e.clientY, this.pressure(e));
      this.stroke!.last = { x: e.clientX, y: e.clientY, p: this.pressure(e) };
    }
    this.apply();
    return true;
  }

  pointerMove(e: PointerEvent) {
    if (!this.stroke) return;
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    for (const ev of events.length ? events : [e]) this.dabTo(ev.clientX, ev.clientY, this.pressure(ev));
    this.apply();
  }

  pointerUp() {
    if (!this.stroke) return;
    this.endStroke();
  }

  private pressure(e: PointerEvent) {
    if (e.pointerType === 'mouse') return 1;
    return e.pressure > 0 ? e.pressure : 1;
  }

  // ---------------------------------------------------------------------------------------------
  // Stroke lifecycle
  // ---------------------------------------------------------------------------------------------
  /** Resolves which textures the current tool writes to. */
  private resolveTargets(layer: Layer): { channels: (ChannelId | 'mask')[]; error?: string } {
    const s = getState();
    const wantsMask = s.paintTarget === 'mask' || layer.type === 'fill' || layer.type === 'folder';
    if (wantsMask) {
      if (!layer.mask) {
        return {
          channels: [],
          error: layer.type === 'paint' ? 'The layer has no mask. Add a mask first.' : `${layer.type === 'fill' ? 'Fill layers' : 'Folders'} are painted through a mask: add a mask (right-click the layer > Add Mask).`,
        };
      }
      return { channels: ['mask'] };
    }
    const chans = CHANNELS.filter((c) => s.paint.enabled[c]);
    if (!chans.length) return { channels: [], error: 'No channel is enabled for painting (see Texture Channels at the bottom).' };
    return { channels: chans };
  }

  private beginStroke(e: PointerEvent): boolean {
    const layer = activeLayer();
    if (!layer) {
      toast('Select or create a layer to paint on.', 'warning');
      return false;
    }
    const set = engine.setOfLayer(layer.id);
    if (!set) return false;
    const { channels, error } = this.resolveTargets(layer);
    if (error) {
      toast(error, 'warning');
      return false;
    }
    if (!layer.visible) toast('The active layer is hidden; strokes will not be visible.', 'warning', 2500);
    const res = set.resolution;
    const gpu = engine.gpu;
    const targets: PaintTarget[] = [];
    for (const ch of channels) {
      let rt: RT;
      let key: string;
      if (ch === 'mask') {
        key = layer.mask!.id;
        rt = engine.ensureMask(key, res, 1);
      } else {
        key = engine.channelKey(layer.id, ch);
        rt = engine.ensureChannel(layer.id, ch, res);
      }
      const snapshot = gpu.acquire(res);
      gpu.copy(rt.texture, snapshot);
      targets.push({ key, channel: ch, rt, snapshot });
    }
    const strokeRT = gpu.acquire(res);
    gpu.fill(strokeRT, 0, 0, 0, 0);
    this.prepareDepth();
    this.stroke = {
      set,
      layer,
      targets,
      strokeRT,
      last: null,
      carry: 0,
      dirtyChannels: channels.filter((c): c is ChannelId => c !== 'mask'),
      lastAngle: 0,
    };
    if (channels.includes('mask')) this.stroke.dirtyChannels = [...CHANNELS];
    engine.interactive = true;
    void e;
    return true;
  }

  private prepareDepth() {
    const size = this.vp.renderer.getDrawingBufferSize(new THREE.Vector2());
    if (!this.depthRT || this.depthRT.width !== size.x || this.depthRT.height !== size.y) {
      this.depthRT?.depthTexture?.dispose();
      this.depthRT?.dispose();
      this.depthRT = new THREE.WebGLRenderTarget(size.x, size.y, {
        depthTexture: new THREE.DepthTexture(size.x, size.y, THREE.FloatType),
        depthBuffer: true,
      });
    }
    engine.renderDepth(this.vp.camera, this.depthRT);
    const cam = this.vp.camera;
    const u = this.dabMat.uniforms;
    (u.uViewProj.value as THREE.Matrix4).multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    (u.uCamPos.value as THREE.Vector3).copy(cam.position);
    (u.uViewport.value as THREE.Vector2).copy(size);
    u.uDepth.value = this.depthRT.depthTexture;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    u.uOrtho.value = 0;
  }

  private brushAlpha(): THREE.Texture {
    const url = getState().brush.alphaImage;
    if (!url) return engine.whiteTex;
    let t = this.alphaTextures.get(url);
    if (!t) {
      t = new THREE.TextureLoader().load(url, () => (engine.needsRender = true));
      t.colorSpace = THREE.NoColorSpace;
      this.alphaTextures.set(url, t);
    }
    return t;
  }

  /** Places dabs from the last position to (x, y) honouring spacing. */
  private dabTo(x: number, y: number, p: number) {
    const st = this.stroke;
    if (!st || !st.last) return;
    const b = getState().brush;
    const dx = x - st.last.x;
    const dy = y - st.last.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.01) return;
    const step = Math.max(1, b.size * b.spacing);
    let t = step - st.carry;
    if (b.followPath) st.lastAngle = Math.atan2(-dy, dx);
    while (t <= dist) {
      const f = t / dist;
      this.dab(st.last.x + dx * f, st.last.y + dy * f, st.last.p + (p - st.last.p) * f);
      t += step;
    }
    st.carry = dist - (t - step);
    st.last = { x, y, p };
  }

  /** Renders one dab (and its symmetric twin) into the stroke mask. */
  private dab(clientX: number, clientY: number, pressure: number) {
    const st = this.stroke;
    if (!st) return;
    const b = getState().brush;
    const rect = this.vp.renderer.domElement.getBoundingClientRect();
    const dpr = this.vp.pixelRatio;
    const px = (clientX - rect.left) * dpr;
    const py = (rect.height - (clientY - rect.top)) * dpr;
    let size = b.size * (b.pressureSize ? 0.15 + 0.85 * pressure : 1);
    if (b.sizeJitter > 0) size *= 1 - Math.random() * b.sizeJitter;
    const flow = b.flow * (b.pressureFlow ? pressure : 1);
    let angle = (b.angle * Math.PI) / 180;
    if (b.followPath) angle += st.lastAngle;
    if (b.angleJitter > 0) angle += (Math.random() - 0.5) * 2 * Math.PI * b.angleJitter;
    this.renderDab(st.set, px, py, (size / 2) * dpr, flow, angle);

    if (b.symmetryX) {
      const hit = this.vp.pick(clientX, clientY);
      if (hit) {
        const mirrored = hit.point.clone();
        mirrored.x = -mirrored.x;
        const mp = this.vp.projectToPixels(mirrored);
        if (mp && Math.hypot(mp.x - px, mp.y - py) > 1) this.renderDab(st.set, mp.x, mp.y, (size / 2) * dpr, flow, -angle);
      }
    }
  }

  private renderDab(set: SetGPU, px: number, py: number, radius: number, flow: number, angle: number) {
    const st = this.stroke!;
    const b = getState().brush;
    const u = this.dabMat.uniforms;
    u.uMode.value = 0;
    (u.uCenter.value as THREE.Vector2).set(px, py);
    u.uRadius.value = Math.max(0.5, radius);
    u.uHardness.value = b.hardness;
    u.uFlow.value = flow;
    setDefines(this.dabMat, { BRUSH_TYPE: BRUSH_TYPES.find((t) => t.id === b.type)?.index ?? 1 });
    u.uAngle.value = angle;
    u.uSeed.value = Math.random() * 100;
    u.uUseDepth.value = 1;
    u.uBackface.value = b.backfaceCulling ? 1 : 0;
    u.uAlpha.value = this.brushAlpha();
    engine.renderUV(set, this.dabMat, st.strokeRT);
  }

  /** Re-applies the accumulated stroke mask to every target (from the pre-stroke snapshot). */
  private apply() {
    const st = this.stroke;
    if (!st) return;
    const s = getState();
    const u = this.applyMat.uniforms;
    const res = st.set.resolution;
    (u.uRes.value as THREE.Vector2).set(res, res);
    u.uStroke.value = st.strokeRT.texture;
    u.uOpacity.value = s.brush.opacity;
    u.uErase.value = s.tool === 'erase' ? 1 : 0;
    const mat = s.paint.source === 'material' ? materialById(s.paint.materialId) : null;
    for (const t of st.targets) {
      const useMat = !!mat && t.channel !== 'mask' && s.tool !== 'erase';
      setDefines(this.applyMat, { USE_MATERIAL: useMat });
      if (useMat) engine.applyMaterial(this.applyMat, mat!, t.channel as ChannelId);
      u.uSnapshot.value = t.snapshot.texture;
      u.uIsMask.value = t.channel === 'mask' ? 1 : 0;
      (u.uValue.value as THREE.Vector4).fromArray(this.valueFor(t.channel));
      engine.renderUV(st.set, this.applyMat, t.rt);
    }
    engine.markDirty(st.set.id, st.dirtyChannels);
  }

  private valueFor(ch: ChannelId | 'mask'): [number, number, number, number] {
    const p = getState().paint;
    switch (ch) {
      case 'mask': {
        const v = getState().maskValue;
        return [v, v, v, 1];
      }
      case 'baseColor':
        return [p.color[0], p.color[1], p.color[2], 1];
      case 'roughness':
        return [p.roughness, p.roughness, p.roughness, 1];
      case 'metallic':
        return [p.metallic, p.metallic, p.metallic, 1];
      case 'height': {
        const h = 0.5 + p.height * 0.5;
        return [h, h, h, 1];
      }
      case 'normal': {
        const n = new THREE.Vector3(p.normalTilt[0], p.normalTilt[1], 1).normalize();
        return [n.x * 0.5 + 0.5, n.y * 0.5 + 0.5, n.z * 0.5 + 0.5, 1];
      }
    }
  }

  private endStroke() {
    const st = this.stroke;
    if (!st) return;
    this.stroke = null;
    const gpu = engine.gpu;
    try {
      const regions = this.dirtyRegions(st.strokeRT);
      if (regions.length) {
        const entries = st.targets.map((t) => ({
          key: t.key,
          regions: regions.map((r) => ({ ...r, before: gpu.read(t.snapshot, r.x, r.y, r.w, r.h), after: null as Uint8Array | null })),
        }));
        const bytes = entries.reduce((a, e) => a + e.regions.reduce((b2, r) => b2 + r.before.byteLength * 2, 0), 0);
        const setId = st.set.id;
        const label = getState().tool === 'erase' ? 'Erase' : st.targets[0]?.channel === 'mask' ? 'Paint Mask' : 'Paint Stroke';
        history.push({
          label,
          bytes,
          undo: () => {
            for (const e of entries) {
              const rt = engine.getResource(e.key);
              if (!rt) continue;
              for (const r of e.regions as Region[]) {
                if (!r.after) r.after = gpu.read(rt, r.x, r.y, r.w, r.h);
                gpu.write(rt, r.before, r.x, r.y, r.w, r.h);
              }
            }
            engine.markDirty(setId, [...CHANNELS]);
          },
          redo: () => {
            for (const e of entries) {
              const rt = engine.getResource(e.key);
              if (!rt) continue;
              for (const r of e.regions as Region[]) if (r.after) gpu.write(rt, r.after, r.x, r.y, r.w, r.h);
            }
            engine.markDirty(setId, [...CHANNELS]);
          },
        });
        setState({ dirty: true });
      }
    } finally {
      engine.interactive = false;
      engine.markDirty(st.set.id, st.dirtyChannels); // full-quality padding after the stroke
      for (const t of st.targets) gpu.release(t.snapshot);
      gpu.release(st.strokeRT);
      if (st.last) this.lastStrokeEnd = { x: st.last.x, y: st.last.y };
      this.lastStrokeSet = st.set.id;
    }
  }

  /** Finds the tiles touched by the stroke (GPU max-reduction), merged into horizontal runs. */
  private dirtyRegions(strokeRT: RT): { x: number; y: number; w: number; h: number }[] {
    const gpu = engine.gpu;
    const res = strokeRT.width;
    const grid = Math.min(TILE_GRID, res);
    const block = res / grid;
    const small = new THREE.WebGLRenderTarget(grid, grid, { depthBuffer: false });
    this.reduceMat.uniforms.uSrc.value = strokeRT.texture;
    this.reduceMat.uniforms.uBlock.value = block;
    gpu.pass(this.reduceMat, small);
    const px = gpu.read(small);
    small.dispose();
    const regions: { x: number; y: number; w: number; h: number }[] = [];
    let dirtyCount = 0;
    for (let ty = 0; ty < grid; ty++) {
      let run = -1;
      for (let tx = 0; tx <= grid; tx++) {
        const dirty = tx < grid && px[(ty * grid + tx) * 4] > 0;
        if (dirty) dirtyCount++;
        if (dirty && run < 0) run = tx;
        if (!dirty && run >= 0) {
          regions.push({ x: run * block, y: ty * block, w: (tx - run) * block, h: block });
          run = -1;
        }
      }
    }
    if (dirtyCount > grid * grid * 0.6) return [{ x: 0, y: 0, w: res, h: res }];
    return regions;
  }

  // ---------------------------------------------------------------------------------------------
  // Fill & picker tools
  // ---------------------------------------------------------------------------------------------
  private fillAt(clientX: number, clientY: number) {
    const hit = this.vp.pick(clientX, clientY);
    if (!hit) return;
    const layer = activeLayer();
    if (!layer) {
      toast('Select or create a layer first.', 'warning');
      return;
    }
    const set = engine.setOfLayer(layer.id);
    if (!set) return;
    if (hit.setId !== set.id) {
      toast('That surface belongs to another texture set. Select it in Texture Sets to fill it.', 'warning');
      return;
    }
    const fake = new PointerEvent('pointerdown');
    if (!this.beginStroke(fake)) return;
    const mode = getState().fillMode;
    const u = this.dabMat.uniforms;
    u.uMode.value = mode === 'mesh' ? 1 : mode === 'island' ? 2 : 3;
    u.uFillId.value = mode === 'island' ? hit.island : hit.face;
    engine.renderUV(set, this.dabMat, this.stroke!.strokeRT);
    u.uMode.value = 0;
    this.apply();
    this.endStroke();
  }

  pickColor(clientX: number, clientY: number) {
    const hit: HitInfo | null = this.vp.pick(clientX, clientY);
    if (!hit) return;
    const c = engine.sampleOutput(hit.setId, 'baseColor', hit.uv);
    const r = engine.sampleOutput(hit.setId, 'roughness', hit.uv);
    const m = engine.sampleOutput(hit.setId, 'metallic', hit.uv);
    if (!c) return;
    setState((s) => ({
      paint: {
        ...s.paint,
        color: c,
        roughness: r ? r[0] : s.paint.roughness,
        metallic: m ? m[0] : s.paint.metallic,
        source: 'uniform',
      },
    }));
    toast(`Picked color #${c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`, 'info', 1500);
  }
}
