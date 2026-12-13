// 3D viewport: scene, camera & controls, image based lighting, display modes, 2D UV view, picking.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { engine, type SetGPU } from './Engine';
import { generateEnvironment, ENV_PRESETS } from './Environments';
import { getState, setState, activeLayer, toast } from '../state/store';
import type { ChannelId, DisplayMode, ViewSettings } from '../core/types';

// three-mesh-bvh acceleration for raycasts against dense meshes
(THREE.BufferGeometry.prototype as unknown as { computeBoundsTree: unknown }).computeBoundsTree = computeBoundsTree;
(THREE.BufferGeometry.prototype as unknown as { disposeBoundsTree: unknown }).disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export interface HitInfo {
  setId: string;
  uv: THREE.Vector2;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  island: number;
  face: number;
}

const CHANNEL_VIEW_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const CHANNEL_VIEW_FRAG = /* glsl */ `
uniform sampler2D tex;
uniform int scalar;
uniform int checker;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tex, vUv);
  vec3 col = scalar == 1 ? vec3(c.r) : c.rgb;
  if (checker == 1) {
    vec2 g = floor(vUv * 16.0);
    col = mix(vec3(0.25), vec3(0.4), mod(g.x + g.y, 2.0));
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

const DISPLAY_CHANNEL: Partial<Record<DisplayMode, ChannelId>> = {
  baseColor: 'baseColor',
  roughness: 'roughness',
  metallic: 'metallic',
  normal: 'normal',
  height: 'height',
};

export class Viewport {
  readonly container: HTMLElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private modelGroup = new THREE.Group();
  private wireGroup = new THREE.Group();
  meshes: THREE.Mesh[] = [];
  private grid: THREE.GridHelper;
  private pmrem: THREE.PMREMGenerator;
  private envCache = new Map<string, { equirect: THREE.Texture; pmrem: THREE.Texture }>();
  private customEnvs = new Map<string, string>();
  private channelMats = new Map<string, THREE.ShaderMaterial>();
  private raycaster = new THREE.Raycaster();
  private resizeObs: ResizeObserver;
  private lastView: ViewSettings | null = null;
  private envBusy = false;
  // 2D view
  private scene2d = new THREE.Scene();
  private cam2d = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  private plane2d: THREE.Mesh;
  private plane2dMat: THREE.ShaderMaterial;
  private uvLines: THREE.LineSegments | null = null;
  private view2d = { x: 0.5, y: 0.5, zoom: 1.1 };
  private modelRadius = 1.8;
  private floorY = -1;

  constructor(container: HTMLElement) {
    this.container = container;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // Querying compile status after every new program forces a synchronous wait on the GPU process.
    renderer.debug.checkShaderErrors = import.meta.env.DEV;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.domElement.className = 'viewport-canvas';
    renderer.domElement.tabIndex = 0;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.01, 200);
    this.camera.position.set(2.6, 1.6, 3.6);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.rotateSpeed = 0.8;
    this.controls.zoomSpeed = 1.2;
    this.controls.screenSpacePanning = true;
    this.controls.mouseButtons = { LEFT: null as unknown as THREE.MOUSE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.addEventListener('change', () => (engine.needsRender = true));

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.add(this.modelGroup);
    this.scene.add(this.wireGroup);
    this.grid = new THREE.GridHelper(8, 32, 0x5a5a60, 0x37373c);
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.6;
    this.scene.add(this.grid);

    this.plane2dMat = new THREE.ShaderMaterial({
      vertexShader: CHANNEL_VIEW_VERT,
      fragmentShader: CHANNEL_VIEW_FRAG,
      uniforms: { tex: { value: null }, scalar: { value: 0 }, checker: { value: 0 } },
    });
    this.plane2d = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0), this.plane2dMat);
    this.scene2d.add(this.plane2d);
    const border = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0)),
      new THREE.LineBasicMaterial({ color: 0x777780 }),
    );
    this.scene2d.add(border);

    engine.init(renderer);
    engine.renderView = () => this.render();
    engine.onModelChange(() => this.rebuildMeshes());

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
    this.applyView(getState().view, true);
    this.setup2DControls();
  }

  // ---------------------------------------------------------------------------------------------
  resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.update2DCamera();
    engine.needsRender = true;
  }

  get pixelRatio() {
    return this.renderer.getPixelRatio();
  }

  /** Called by the engine every frame before compositing. */
  tick() {
    if (this.controls.enabled && getState().view.displayMode !== 'uv2d') this.controls.update();
    const v = getState().view;
    if (v !== this.lastView) this.applyView(v);
  }

  // ---------------------------------------------------------------------------------------------
  // Model
  // ---------------------------------------------------------------------------------------------
  private rebuildMeshes() {
    for (const m of this.meshes) {
      this.modelGroup.remove(m);
    }
    this.wireGroup.clear();
    this.meshes = [];
    for (const set of engine.sets.values()) {
      for (const part of set.parts) {
        const g = part.geometry as THREE.BufferGeometry & { boundsTree?: unknown; computeBoundsTree: () => void };
        if (!g.boundsTree) g.computeBoundsTree();
        const mesh = new THREE.Mesh(g, set.viewMaterial);
        mesh.userData.setId = set.id;
        mesh.name = part.name;
        this.modelGroup.add(mesh);
        this.meshes.push(mesh);
        const wire = new THREE.Mesh(
          g,
          new THREE.MeshBasicMaterial({ color: 0x9fb4ff, wireframe: true, transparent: true, opacity: 0.18, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
        );
        this.wireGroup.add(wire);
      }
    }
    const box = new THREE.Box3().setFromObject(this.modelGroup);
    if (!box.isEmpty()) {
      this.modelRadius = box.getBoundingSphere(new THREE.Sphere()).radius;
      this.floorY = box.min.y;
      this.grid.position.y = this.floorY - 0.001;
    }
    this.applyDisplayMode();
    this.rebuildUVLines();
    engine.needsRender = true;
  }

  frame() {
    const box = new THREE.Box3().setFromObject(this.modelGroup);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const fov = (this.camera.fov * Math.PI) / 180;
    const dist = (sphere.radius / Math.sin(Math.min(fov, fov * this.camera.aspect) / 2)) * 1.05;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.lengthSq() < 0.5) dir.set(0.55, 0.35, 0.76).normalize();
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(dir, dist);
    this.camera.near = Math.max(0.001, dist / 200);
    this.camera.far = dist * 50;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.view2d = { x: 0.5, y: 0.5, zoom: 1.1 };
    this.update2DCamera();
    engine.needsRender = true;
  }

  resetCamera() {
    this.camera.position.set(2.6, 1.6, 3.6);
    this.controls.target.set(0, 0, 0);
    this.frame();
  }

  setCameraView(view: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom') {
    const d: Record<string, [number, number, number]> = {
      front: [0, 0, 1], back: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0.0001], bottom: [0, -1, 0.0001],
    };
    const t = this.controls.target;
    const dist = this.camera.position.distanceTo(t);
    this.camera.position.copy(t).add(new THREE.Vector3(...d[view]).normalize().multiplyScalar(dist));
    this.controls.update();
    engine.needsRender = true;
  }

  // ---------------------------------------------------------------------------------------------
  // View settings
  // ---------------------------------------------------------------------------------------------
  applyView(v: ViewSettings, force = false) {
    const prev = this.lastView;
    this.lastView = v;
    const r = this.renderer;
    r.toneMapping = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping, none: THREE.NoToneMapping }[v.toneMapping];
    r.toneMappingExposure = v.exposure;
    this.grid.visible = v.showGrid;
    this.wireGroup.visible = v.wireframe;
    if (this.camera.fov !== v.fov) {
      this.camera.fov = v.fov;
      this.camera.updateProjectionMatrix();
    }
    this.scene.environmentIntensity = v.envIntensity;
    this.scene.environmentRotation.y = (v.envRotation * Math.PI) / 180;
    this.scene.backgroundRotation.y = (v.envRotation * Math.PI) / 180;
    for (const set of engine.sets.values()) {
      set.viewMaterial.bumpScale = v.bumpScale;
      set.viewMaterial.aoMapIntensity = v.aoIntensity;
    }
    if (force || !prev || prev.environment !== v.environment || prev.background !== v.background || prev.backgroundColor !== v.backgroundColor) {
      void this.setEnvironment(v.environment, v);
    }
    if (force || !prev || prev.displayMode !== v.displayMode) this.applyDisplayMode();
    engine.needsRender = true;
  }

  async loadCustomEnvironment(name: string, data: Uint8Array): Promise<string> {
    const ext = name.toLowerCase().split('.').pop();
    const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    let tex: THREE.DataTexture;
    try {
      if (ext === 'hdr') {
        const loader = new HDRLoader();
        loader.setDataType(THREE.HalfFloatType);
        const parsed = loader.parse(buf);
        tex = new THREE.DataTexture(parsed.data as never, parsed.width, parsed.height, THREE.RGBAFormat, parsed.type);
      } else if (ext === 'exr') {
        const loader = new EXRLoader();
        loader.setDataType(THREE.HalfFloatType);
        const parsed = loader.parse(buf);
        tex = new THREE.DataTexture(parsed.data as never, parsed.width, parsed.height, parsed.format as THREE.PixelFormat, parsed.type);
      } else throw new Error('Unsupported environment format (use .hdr or .exr)');
    } catch (e) {
      throw new Error(`Could not load environment "${name}": ${(e as Error).message}`);
    }
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.LinearSRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.flipY = true;
    tex.needsUpdate = true;
    const id = `custom:${name}`;
    this.envCache.get(id)?.pmrem.dispose();
    const pm = this.pmrem.fromEquirectangular(tex).texture;
    this.envCache.set(id, { equirect: tex, pmrem: pm });
    this.customEnvs.set(id, name);
    return id;
  }

  get customEnvironmentList() {
    return [...this.customEnvs.entries()].map(([id, label]) => ({ id, label }));
  }

  private async setEnvironment(id: string, v: ViewSettings) {
    if (this.envBusy) {
      setTimeout(() => this.setEnvironment(id, getState().view), 50);
      return;
    }
    this.envBusy = true;
    try {
      let entry = this.envCache.get(id);
      if (!entry) {
        const preset = ENV_PRESETS.find((p) => p.id === id) ? id : 'studio';
        entry = this.envCache.get(preset);
        if (!entry) {
          const eq = generateEnvironment(preset, 1024);
          const pm = this.pmrem.fromEquirectangular(eq).texture;
          entry = { equirect: eq, pmrem: pm };
          this.envCache.set(preset, entry);
        }
      }
      this.scene.environment = entry.pmrem;
      if (v.background === 'color') {
        this.scene.background = new THREE.Color(v.backgroundColor);
        this.scene.backgroundBlurriness = 0;
      } else {
        this.scene.background = entry.equirect;
        this.scene.backgroundBlurriness = v.background === 'blurred' ? 0.6 : 0;
        this.scene.backgroundIntensity = 0.6;
      }
      engine.needsRender = true;
    } finally {
      this.envBusy = false;
    }
  }

  private channelMaterial(set: SetGPU): THREE.ShaderMaterial {
    let m = this.channelMats.get(set.id);
    if (!m) {
      m = new THREE.ShaderMaterial({
        vertexShader: CHANNEL_VIEW_VERT,
        fragmentShader: CHANNEL_VIEW_FRAG,
        uniforms: { tex: { value: null }, scalar: { value: 0 }, checker: { value: 0 } },
      });
      this.channelMats.set(set.id, m);
    }
    return m;
  }

  /** Assigns per-set materials for the current display mode. */
  applyDisplayMode() {
    const mode = getState().view.displayMode;
    const layer = activeLayer();
    for (const mesh of this.meshes) {
      const set = engine.sets.get(mesh.userData.setId as string);
      if (!set) continue;
      if (mode === 'material' || mode === 'uv2d') {
        mesh.material = set.viewMaterial;
        continue;
      }
      const m = this.channelMaterial(set);
      m.uniforms.checker.value = 0;
      const ch = DISPLAY_CHANNEL[mode];
      if (ch) {
        m.uniforms.tex.value = set.outputs[ch].texture;
        m.uniforms.scalar.value = ch === 'roughness' || ch === 'metallic' || ch === 'height' ? 1 : 0;
      } else if (mode === 'ao') {
        m.uniforms.tex.value = set.ao?.texture ?? engine.whiteTex;
        m.uniforms.scalar.value = 1;
      } else if (mode === 'mask') {
        const maskSet = layer ? engine.setOfLayer(layer.id) : null;
        const tex = layer?.mask && maskSet === set ? engine.getResource(layer.mask.id)?.texture : null;
        m.uniforms.tex.value = tex ?? engine.whiteTex;
        m.uniforms.checker.value = tex ? 0 : 1;
        m.uniforms.scalar.value = 1;
      }
      mesh.material = m;
    }
    this.update2DTexture();
    engine.needsRender = true;
  }

  // ---------------------------------------------------------------------------------------------
  // 2D UV view
  // ---------------------------------------------------------------------------------------------
  rebuildUVLines() {
    if (this.uvLines) {
      this.scene2d.remove(this.uvLines);
      this.uvLines.geometry.dispose();
      this.uvLines = null;
    }
    const set = engine.sets.get(getState().activeSetId ?? '');
    if (!set) return;
    let count = 0;
    for (const p of set.parts) count += p.geometry.attributes.uv.count;
    if (count > 3_000_000) return; // too dense to draw meaningfully
    const pos = new Float32Array(count * 2 * 3);
    let o = 0;
    for (const p of set.parts) {
      const uv = p.geometry.attributes.uv;
      for (let t = 0; t + 2 < uv.count; t += 3) {
        for (let e = 0; e < 3; e++) {
          const a = t + e, b = t + ((e + 1) % 3);
          pos[o++] = uv.getX(a); pos[o++] = uv.getY(a); pos[o++] = 0.01;
          pos[o++] = uv.getX(b); pos[o++] = uv.getY(b); pos[o++] = 0.01;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, o), 3));
    const tris = count / 3;
    const opacity = Math.min(0.45, Math.max(0.05, 0.45 * Math.sqrt(4000 / Math.max(1, tris))));
    this.uvLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x8ab4ff, transparent: true, opacity }));
    this.scene2d.add(this.uvLines);
  }

  private update2DTexture() {
    const s = getState();
    const set = engine.sets.get(s.activeSetId ?? '');
    if (!set) return;
    this.plane2dMat.uniforms.tex.value = set.outputs.baseColor.texture;
    this.plane2dMat.uniforms.scalar.value = 0;
  }

  set2DChannel(ch: ChannelId) {
    const set = engine.sets.get(getState().activeSetId ?? '');
    if (!set) return;
    this.plane2dMat.uniforms.tex.value = set.outputs[ch].texture;
    this.plane2dMat.uniforms.scalar.value = ch === 'roughness' || ch === 'metallic' || ch === 'height' ? 1 : 0;
    engine.needsRender = true;
  }

  private update2DCamera() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const a = w / h;
    const z = this.view2d.zoom;
    const hh = 0.5 * z;
    this.cam2d.left = this.view2d.x - hh * a;
    this.cam2d.right = this.view2d.x + hh * a;
    this.cam2d.top = this.view2d.y + hh;
    this.cam2d.bottom = this.view2d.y - hh;
    this.cam2d.updateProjectionMatrix();
  }

  private setup2DControls() {
    const el = this.renderer.domElement;
    let drag: { x: number; y: number; vx: number; vy: number } | null = null;
    el.addEventListener('wheel', (e) => {
      if (getState().view.displayMode !== 'uv2d') return;
      e.preventDefault();
      this.view2d.zoom = Math.min(8, Math.max(0.05, this.view2d.zoom * Math.exp(e.deltaY * 0.0015)));
      this.update2DCamera();
      engine.needsRender = true;
    }, { passive: false });
    el.addEventListener('pointerdown', (e) => {
      if (getState().view.displayMode !== 'uv2d') return;
      drag = { x: e.clientX, y: e.clientY, vx: this.view2d.x, vy: this.view2d.y };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || getState().view.displayMode !== 'uv2d') return;
      const h = Math.max(1, this.container.clientHeight);
      const k = this.view2d.zoom / h;
      this.view2d.x = drag.vx - (e.clientX - drag.x) * k;
      this.view2d.y = drag.vy + (e.clientY - drag.y) * k;
      this.update2DCamera();
      engine.needsRender = true;
    });
    el.addEventListener('pointerup', () => (drag = null));
  }

  // ---------------------------------------------------------------------------------------------
  // Rendering & picking
  // ---------------------------------------------------------------------------------------------
  render() {
    const r = this.renderer;
    r.setRenderTarget(null);
    const mode = getState().view.displayMode;
    if (mode === 'uv2d') {
      r.setClearColor(0x1d1d20, 1);
      r.clear(true, true, true);
      const prevTM = r.toneMapping;
      r.toneMapping = THREE.NoToneMapping;
      r.render(this.scene2d, this.cam2d);
      r.toneMapping = prevTM;
      return;
    }
    r.setClearColor(0x202024, 1);
    r.clear(true, true, true);
    r.render(this.scene, this.camera);
  }

  /** Converts client coordinates into NDC. */
  toNDC(clientX: number, clientY: number): THREE.Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  }

  pick(clientX: number, clientY: number): HitInfo | null {
    return this.pickNDC(this.toNDC(clientX, clientY));
  }

  pickNDC(ndc: THREE.Vector2): HitInfo | null {
    if (getState().view.displayMode === 'uv2d') return null;
    this.raycaster.setFromCamera(ndc, this.camera);
    (this.raycaster as unknown as { firstHitOnly: boolean }).firstHitOnly = true;
    const hits = this.raycaster.intersectObjects(this.meshes, false);
    const h = hits[0];
    if (!h || !h.face || !h.uv) return null;
    const g = (h.object as THREE.Mesh).geometry as THREE.BufferGeometry;
    const island = g.attributes.island ? (g.attributes.island as THREE.BufferAttribute).getX(h.face.a) : 0;
    const face = g.attributes.face ? (g.attributes.face as THREE.BufferAttribute).getX(h.face.a) : 0;
    return { setId: h.object.userData.setId as string, uv: h.uv.clone(), point: h.point.clone(), normal: h.face.normal.clone(), island, face };
  }

  /** Projects a world point to drawing-buffer pixel coordinates (origin bottom-left). */
  projectToPixels(p: THREE.Vector3): THREE.Vector2 | null {
    const v = p.clone().project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return new THREE.Vector2((v.x * 0.5 + 0.5) * size.x, (v.y * 0.5 + 0.5) * size.y);
  }

  /** Captures the current viewport as a PNG data URL. */
  screenshot(): string {
    this.render();
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose() {
    this.resizeObs.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
  }
}

export function warnNoModel() {
  toast('Create or open a project first (File > New Project).', 'warning');
}

export function setDisplayMode(mode: DisplayMode) {
  setState((s) => ({ view: { ...s.view, displayMode: mode } }));
}
