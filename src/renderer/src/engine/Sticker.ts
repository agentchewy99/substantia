// Projects a placed image sticker from the camera onto the model into its own paint layer (live preview).
import * as THREE from 'three';
import { engine } from './Engine';
import { rawMaterial } from './gpu';
import { UV_SPACE_VERT, STICKER_FRAG } from './shaders';
import type { Viewport } from './Viewport';
import { getState, useStore } from '../state/store';
import { findLayer } from '../core/types';

export class StickerProjector {
  private vp: Viewport;
  private mat: THREE.RawShaderMaterial;
  private depthRT: THREE.WebGLRenderTarget | null = null;
  private tex: THREE.Texture | null = null;
  private texUrl = '';
  private dirty = false;

  constructor(vp: Viewport) {
    this.vp = vp;
    this.mat = rawMaterial(UV_SPACE_VERT, STICKER_FRAG, {
      uViewProj: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() },
      uViewport: { value: new THREE.Vector2() },
      uCenter: { value: new THREE.Vector2() },
      uHalfSize: { value: new THREE.Vector2() },
      uAngle: { value: 0 },
      uOpacity: { value: 1 },
      uFlipX: { value: 0 },
      uImage: { value: null },
      uDepth: { value: null },
      uNear: { value: 0.1 },
      uFar: { value: 100 },
    });
    // Re-project whenever the sticker transform or the camera changes.
    useStore.subscribe((s, prev) => {
      if (s.sticker !== prev.sticker) this.dirty = true;
    });
    vp.controls.addEventListener('change', () => {
      if (getState().sticker) this.dirty = true;
    });
  }

  /** Loads the sticker image into a texture. Resolves with the image's width/height ratio. */
  loadImage(url: string): Promise<number> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        this.tex?.dispose();
        const t = new THREE.Texture(img);
        t.colorSpace = THREE.NoColorSpace; // image values are written as-is (sRGB base color)
        t.flipY = true;
        t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.generateMipmaps = true;
        t.anisotropy = 8;
        t.needsUpdate = true;
        this.tex = t;
        this.texUrl = url;
        this.dirty = true;
        resolve(img.naturalWidth / Math.max(1, img.naturalHeight));
      };
      img.onerror = () => reject(new Error('The image could not be decoded (supported: PNG, JPG, WebP, BMP, GIF).'));
      img.src = url;
    });
  }

  /** Called once per frame before compositing. */
  tick() {
    if (!this.dirty) return;
    this.dirty = false;
    const st = getState().sticker;
    if (!st || !this.tex || st.url !== this.texUrl) return;
    const set = engine.sets.get(st.setId);
    const doc = getState().doc?.textureSets.find((t) => t.id === st.setId);
    if (!set || !doc || !findLayer(doc.layers, st.layerId)) return;
    this.project(st, set);
  }

  private project(st: NonNullable<ReturnType<typeof getState>['sticker']>, set: NonNullable<ReturnType<typeof engine.sets.get>>) {
    const r = this.vp.renderer;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    if (!this.depthRT || this.depthRT.width !== size.x || this.depthRT.height !== size.y) {
      this.depthRT?.depthTexture?.dispose();
      this.depthRT?.dispose();
      this.depthRT = new THREE.WebGLRenderTarget(size.x, size.y, {
        depthTexture: new THREE.DepthTexture(size.x, size.y, THREE.FloatType),
        depthBuffer: true,
      });
    }
    const cam = this.vp.camera;
    engine.renderDepth(cam, this.depthRT);
    const dpr = this.vp.pixelRatio;
    const rect = this.vp.renderer.domElement.getBoundingClientRect();
    const u = this.mat.uniforms;
    (u.uViewProj.value as THREE.Matrix4).multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    (u.uCamPos.value as THREE.Vector3).copy(cam.position);
    (u.uViewport.value as THREE.Vector2).copy(size);
    (u.uCenter.value as THREE.Vector2).set(st.cx * dpr, (rect.height - st.cy) * dpr);
    (u.uHalfSize.value as THREE.Vector2).set(st.half * st.aspect * dpr, st.half * dpr);
    u.uAngle.value = (-st.angle * Math.PI) / 180; // CSS rotation is clockwise, GL y is up
    u.uOpacity.value = st.opacity;
    u.uFlipX.value = st.flipX ? 1 : 0;
    u.uImage.value = this.tex;
    u.uDepth.value = this.depthRT.depthTexture;
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    const rt = engine.ensureChannel(st.layerId, 'baseColor', set.resolution);
    engine.gpu.fill(rt, 0.5, 0.5, 0.5, 0);
    engine.renderUV(set, this.mat, rt);
    engine.markDirty(set.id, ['baseColor']);
  }

  /** Forces an immediate projection (used right before the sticker is finalised). */
  flush() {
    this.dirty = true;
    this.tick();
  }

  release() {
    this.tex?.dispose();
    this.tex = null;
    this.texUrl = '';
  }
}
