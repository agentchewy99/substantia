// Renders material thumbnails (lit spheres) with the same GPU material evaluation used for painting and fill layers.
import * as THREE from 'three';
import { engine, SetGPU, DEFAULT_PLACEMENT } from './Engine';
import { createPrimitive } from './model';
import { rawMaterial, createRT } from './gpu';
import { QUAD_VERT, HEADER } from './shaders';
import { generateEnvironment } from './Environments';
import { CHANNELS, type MaterialDef } from '../core/types';

const TONEMAP_FRAG = /* glsl */ `${HEADER}
in vec2 vUv;
uniform sampler2D uSrc;
layout(location = 0) out vec4 fragColor;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec4 c = texture(uSrc, vUv);
  fragColor = vec4(toSRGB(aces(c.rgb * 0.9)), c.a);
}
`;

const SIZE = 112;
const TEX = 256;

class PreviewRenderer {
  private set: SetGPU | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  private hdr: THREE.WebGLRenderTarget | null = null;
  private ldr: THREE.WebGLRenderTarget | null = null;
  private tonemap: THREE.RawShaderMaterial | null = null;
  private cache = new Map<string, string>();
  private queue: { key: string; def: MaterialDef }[] = [];
  private listeners = new Set<() => void>();
  private scheduled = false;

  private setup() {
    if (this.set) return;
    const sphere = createPrimitive('sphere');
    this.set = new SetGPU('__preview', 'preview', TEX);
    this.set.setParts(sphere.parts);
    const mesh = new THREE.Mesh(sphere.parts[0].geometry, this.set.viewMaterial);
    this.scene.add(mesh);
    const pmrem = new THREE.PMREMGenerator(engine.renderer);
    this.scene.environment = pmrem.fromEquirectangular(generateEnvironment('studio', 512)).texture;
    this.scene.background = new THREE.Color(0x26262a);
    pmrem.dispose();
    this.camera.position.set(0, 0.25, 4.1);
    this.camera.lookAt(0, 0, 0);
    this.hdr = new THREE.WebGLRenderTarget(SIZE * 2, SIZE * 2, { type: THREE.HalfFloatType, samples: 4 });
    this.hdr.texture.colorSpace = THREE.LinearSRGBColorSpace;
    this.ldr = createRT(SIZE * 2);
    this.tonemap = rawMaterial(QUAD_VERT, TONEMAP_FRAG, { uSrc: { value: null } });
  }

  subscribe(l: () => void) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  key(def: MaterialDef) {
    return JSON.stringify({ ...def, id: '', name: '', category: '', builtin: false });
  }

  get(def: MaterialDef): string | null {
    const k = this.key(def);
    const hit = this.cache.get(k);
    if (hit) return hit;
    if (!this.queue.some((q) => q.key === k)) this.queue.push({ key: k, def });
    this.schedule();
    return null;
  }

  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    setTimeout(() => this.process(), 30);
  }

  private process() {
    this.scheduled = false;
    if (!engine.ready) {
      this.schedule();
      return;
    }
    this.setup();
    const start = performance.now();
    let any = false;
    while (this.queue.length && performance.now() - start < 24) {
      const item = this.queue.shift()!;
      const url = this.render(item.def);
      if (url) {
        this.cache.set(item.key, url);
        any = true;
      } else {
        this.queue.push(item); // images still loading
        break;
      }
    }
    if (any) this.listeners.forEach((l) => l());
    if (this.queue.length) this.schedule();
  }

  private render(def: MaterialDef): string | null {
    const set = this.set!;
    let ready = true;
    for (const ch of CHANNELS) ready = engine.renderMaterial(set, def, { ...DEFAULT_PLACEMENT, projection: 'triplanar' }, ch, set.outputs[ch]) && ready;
    if (!ready) return null;
    // Generate mips for the freshly written outputs.
    const r = engine.renderer;
    set.viewMaterial.bumpScale = 1;
    r.setRenderTarget(this.hdr);
    r.setClearColor(0x26262a, 1);
    r.clear(true, true, false);
    r.render(this.scene, this.camera);
    r.setRenderTarget(null);
    this.tonemap!.uniforms.uSrc.value = this.hdr!.texture;
    engine.gpu.pass(this.tonemap!, this.ldr!);
    const px = engine.gpu.read(this.ldr!);
    const w = SIZE * 2;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = w;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(w, w);
    for (let y = 0; y < w; y++) img.data.set(px.subarray((w - 1 - y) * w * 4, (w - y) * w * 4), y * w * 4);
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }
}

export const previews = new PreviewRenderer();
