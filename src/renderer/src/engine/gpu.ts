// Low level GPU helpers built on top of three.js: render targets, fullscreen passes, pixel transfer.
import * as THREE from 'three';
import { QUAD_VERT, COPY_FRAG, CLEAR_FRAG, HEADER } from './shaders';

export type RT = THREE.WebGLRenderTarget;

export function createRT(size: number, opts: { float?: boolean; half?: boolean; linear?: boolean; repeat?: boolean; mip?: boolean } = {}): RT {
  const rt = new THREE.WebGLRenderTarget(size, size, {
    type: opts.float ? THREE.FloatType : opts.half ? THREE.HalfFloatType : THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: opts.linear === false ? THREE.NearestFilter : opts.mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    magFilter: opts.linear === false ? THREE.NearestFilter : THREE.LinearFilter,
    wrapS: opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    wrapT: opts.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    generateMipmaps: !!opts.mip,
    anisotropy: opts.mip ? 8 : 1,
    depthBuffer: false,
    stencilBuffer: false,
    colorSpace: THREE.NoColorSpace,
  });
  rt.texture.colorSpace = THREE.NoColorSpace;
  return rt;
}

export function rawMaterial(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, extra: Partial<THREE.ShaderMaterialParameters> = {}) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NoBlending,
    ...extra,
  });
}

/**
 * Selects a shader variant through compile-time defines. three.js caches one program per define set,
 * so switching back to a variant that was used before costs nothing.
 */
export function setDefines(mat: THREE.ShaderMaterial, defines: Record<string, number | boolean | undefined>) {
  const cur = (mat.defines ??= {}) as Record<string, unknown>;
  let changed = false;
  for (const [k, v] of Object.entries(defines)) {
    if (v === undefined || v === false) {
      if (k in cur) {
        delete cur[k];
        changed = true;
      }
    } else {
      const val = v === true ? '' : v;
      if (cur[k] !== val) {
        cur[k] = val;
        changed = true;
      }
    }
  }
  if (changed) mat.needsUpdate = true;
}

/** Shared fullscreen-pass machinery. */
export class GPU {
  readonly renderer: THREE.WebGLRenderer;
  readonly gl: WebGL2RenderingContext;
  private quadScene = new THREE.Scene();
  private quad: THREE.Mesh;
  readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  private copyMat: THREE.RawShaderMaterial;
  private clearMat: THREE.RawShaderMaterial;
  private pool = new Map<string, RT[]>();

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    this.copyMat = rawMaterial(QUAD_VERT, COPY_FRAG, {
      uSrc: { value: null },
      uFlipY: { value: 0 },
      uChannelMul: { value: new THREE.Vector4(1, 1, 1, 1) },
      uChannelAdd: { value: new THREE.Vector4(0, 0, 0, 0) },
    });
    this.clearMat = rawMaterial(QUAD_VERT.replace('out vec2 vUv;', '').replace('vUv = position.xy * 0.5 + 0.5;', ''), CLEAR_FRAG, {
      uColor: { value: new THREE.Vector4() },
    });
    void HEADER;
  }

  /** Runs a fullscreen pass of `material` into `target`. */
  pass(material: THREE.Material, target: RT | null) {
    this.quad.material = material;
    const r = this.renderer;
    const prev = r.getRenderTarget();
    r.setRenderTarget(target);
    r.render(this.quadScene, this.cam);
    r.setRenderTarget(prev);
  }

  /** Renders a scene (typically UV-space meshes) into a target without clearing. */
  renderScene(scene: THREE.Scene, target: RT | null, camera: THREE.Camera = this.cam) {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    r.setRenderTarget(target);
    r.render(scene, camera);
    r.setRenderTarget(prev);
  }

  copy(src: THREE.Texture, dst: RT, opts: { flipY?: boolean; mul?: [number, number, number, number]; add?: [number, number, number, number] } = {}) {
    const u = this.copyMat.uniforms;
    u.uSrc.value = src;
    u.uFlipY.value = opts.flipY ? 1 : 0;
    (u.uChannelMul.value as THREE.Vector4).set(...(opts.mul ?? [1, 1, 1, 1]));
    (u.uChannelAdd.value as THREE.Vector4).set(...(opts.add ?? [0, 0, 0, 0]));
    this.pass(this.copyMat, dst);
  }

  fill(dst: RT, r: number, g: number, b: number, a: number) {
    (this.clearMat.uniforms.uColor.value as THREE.Vector4).set(r, g, b, a);
    this.pass(this.clearMat, dst);
  }

  acquire(size: number, kind: 'u8' | 'half' = 'u8'): RT {
    const key = `${kind}:${size}`;
    const list = this.pool.get(key);
    if (list && list.length) return list.pop()!;
    return createRT(size, { half: kind === 'half' });
  }

  release(rt: RT) {
    const kind = rt.texture.type === THREE.HalfFloatType ? 'half' : 'u8';
    const key = `${kind}:${rt.width}`;
    const list = this.pool.get(key) ?? [];
    if (list.length >= 8) {
      rt.dispose();
      return;
    }
    list.push(rt);
    this.pool.set(key, list);
  }

  clearPool() {
    for (const list of this.pool.values()) list.forEach((rt) => rt.dispose());
    this.pool.clear();
  }

  /** Reads RGBA8 pixels from a render target region. Rows are bottom-to-top (GL order). */
  read(rt: RT, x = 0, y = 0, w = rt.width, h = rt.height): Uint8Array {
    const out = new Uint8Array(w * h * 4);
    this.renderer.readRenderTargetPixels(rt, x, y, w, h, out);
    return out;
  }

  /** Reads float pixels from a (half)float target. */
  readFloat(rt: RT, x = 0, y = 0, w = rt.width, h = rt.height): Float32Array {
    const out = new Float32Array(w * h * 4);
    const gl = this.gl;
    const props = this.renderer.properties.get(rt) as { __webglFramebuffer?: WebGLFramebuffer };
    const fb = props.__webglFramebuffer;
    if (!fb) throw new Error('Render target not initialised');
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.readPixels(x, y, w, h, gl.RGBA, gl.FLOAT, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.renderer.resetState();
    return out;
  }

  /** Writes RGBA8 pixels into a region of a render target's texture. Rows bottom-to-top. */
  write(rt: RT, data: Uint8Array, x = 0, y = 0, w = rt.width, h = rt.height) {
    const r = this.renderer;
    // Make sure the target's texture exists on the GPU.
    if (!r.properties.get(rt.texture) || !(r.properties.get(rt.texture) as { __webglTexture?: WebGLTexture }).__webglTexture) {
      r.setRenderTarget(rt);
      r.setRenderTarget(null);
    }
    const tex = (r.properties.get(rt.texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
    if (!tex) throw new Error('Render target texture not initialised');
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindTexture(gl.TEXTURE_2D, null);
    r.resetState();
  }

  /** Creates a texture for sampling from raw RGBA8 data (rows bottom-to-top). */
  dataTexture(data: Uint8Array, w: number, h: number): THREE.DataTexture {
    const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.colorSpace = THREE.NoColorSpace;
    t.minFilter = THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.flipY = false;
    t.needsUpdate = true;
    return t;
  }
}
