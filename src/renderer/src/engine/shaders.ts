// GLSL (ES 3.00) sources for all GPU texture processing passes. Used with THREE.RawShaderMaterial + GLSL3.

export const HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
`;

/** Vertex shader that rasterises a mesh in UV space (texture space) while passing model-space data. */
export const UV_SPACE_VERT = /* glsl */ `${HEADER}
in vec3 position;
in vec3 normal;
in vec2 uv;
in float island;
in float face;
out vec3 vPos;
out vec3 vNrm;
out vec2 vUv;
flat out float vIsland;
flat out float vFace;
void main() {
  vPos = position;
  vNrm = normal;
  vUv = uv;
  vIsland = island;
  vFace = face;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}
`;

/** Fullscreen-quad vertex shader (PlaneGeometry(2,2)). */
export const QUAD_VERT = /* glsl */ `${HEADER}
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const NOISE = /* glsl */ `
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
// Gradient noise in [-1,1]
float gnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(hash33(i + vec3(0,0,0)) * 2.0 - 1.0, f - vec3(0,0,0));
  float n100 = dot(hash33(i + vec3(1,0,0)) * 2.0 - 1.0, f - vec3(1,0,0));
  float n010 = dot(hash33(i + vec3(0,1,0)) * 2.0 - 1.0, f - vec3(0,1,0));
  float n110 = dot(hash33(i + vec3(1,1,0)) * 2.0 - 1.0, f - vec3(1,1,0));
  float n001 = dot(hash33(i + vec3(0,0,1)) * 2.0 - 1.0, f - vec3(0,0,1));
  float n101 = dot(hash33(i + vec3(1,0,1)) * 2.0 - 1.0, f - vec3(1,0,1));
  float n011 = dot(hash33(i + vec3(0,1,1)) * 2.0 - 1.0, f - vec3(0,1,1));
  float n111 = dot(hash33(i + vec3(1,1,1)) * 2.0 - 1.0, f - vec3(1,1,1));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
             mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z) * 1.6;
}
// fBm in [0,1]
float fbm(vec3 p, float detail) {
  float oct = 2.0 + detail * 6.0;
  float sum = 0.0, amp = 0.5, norm = 0.0;
  for (int i = 0; i < 8; i++) {
    float w = clamp(oct - float(i), 0.0, 1.0);
    if (w <= 0.0) break;
    sum += gnoise(p) * amp * w;
    norm += amp * w;
    amp *= 0.5;
    p = p * 2.03 + vec3(17.1, 9.3, 4.7);
  }
  return clamp(sum / norm * 0.5 + 0.5, 0.0, 1.0);
}
// Voronoi: x = F1, y = F2, z = cell hash
vec3 voronoi(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  float d1 = 8.0, d2 = 8.0, id = 0.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    vec3 g = vec3(float(x), float(y), float(z));
    vec3 o = hash33(i + g);
    vec3 r = g + o - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = hash13(i + g + 7.0); }
    else if (d < d2) { d2 = d; }
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
`;

/**
 * Procedural material evaluation. Produces base color, roughness, metallic, relative height and a tangent space
 * normal at a point. Works in 3D (triplanar/solid) or UV projection.
 */
export const MATERIAL = /* glsl */ `
// PATTERN and CHANNEL are compile-time constants (material defines). Compiling one small program per
// pattern/channel keeps shaders compact: the Direct3D shader compiler used by ANGLE on Windows inlines and
// unrolls everything, so a single "uber" shader would take tens of seconds to compile.
#ifndef PATTERN
#define PATTERN 0
#endif
#ifndef CHANNEL
#define CHANNEL 0
#endif
#if PATTERN == 5 || PATTERN == 6 || PATTERN == 9
#define IS_2D 1
#endif
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform float uRoughA;
uniform float uRoughB;
uniform float uMetalA;
uniform float uMetalB;
uniform float uScale;
uniform float uDetail;
uniform float uContrast;
uniform float uHeightAmt;
uniform float uNormalStrength;
uniform float uSeed;
uniform int uProjection;   // 0 = triplanar / solid 3D, 1 = UV
uniform float uTiling;
uniform float uRotation;
uniform vec2 uOffset;
uniform sampler2D uImgBase;
uniform sampler2D uImgRough;
uniform sampler2D uImgMetal;
uniform sampler2D uImgHeight;
uniform sampler2D uImgNormal;
uniform int uImgFlags;     // bit0 base, bit1 rough, bit2 metal, bit3 height, bit4 normal

const float PI = 3.14159265;

float contrastCurve(float n, float c) {
  return clamp((n - 0.5) * (1.0 + c * 6.0) + 0.5, 0.0, 1.0);
}

// 2D patterns: x = mix factor t (0 => A, 1 => B), y = height [0,1]
#ifdef IS_2D
#if PATTERN == 5
vec2 weave2D(vec2 q) {
  vec2 c = floor(q);
  vec2 f = fract(q);
  float warp = mod(c.x + c.y, 2.0);
  float across = warp > 0.5 ? f.y : f.x;
  float along = warp > 0.5 ? f.x : f.y;
  float prof = sin(across * PI);
  float bulge = 0.6 + 0.4 * sin(along * PI);
  float fiber = gnoise(vec3(q * vec2(warp > 0.5 ? 2.0 : 24.0, warp > 0.5 ? 24.0 : 2.0), uSeed)) * 0.5 + 0.5;
  float h = prof * bulge * (0.85 + 0.15 * fiber);
  float t = mix(warp, fiber, uDetail * 0.5);
  return vec2(clamp(t + (1.0 - prof) * uContrast, 0.0, 1.0), h);
}
#else
vec2 tiles2D(vec2 q, float aspect, float stagger) {
  q.x /= aspect;
  float row = floor(q.y);
  q.x += stagger * 0.5 * mod(row, 2.0);
  vec2 c = floor(q);
  vec2 f = fract(q);
  float gw = 0.015 + uContrast * 0.12;
  vec2 fs = f * vec2(aspect, 1.0);
  float d = min(min(fs.x, aspect - fs.x), min(f.y, 1.0 - f.y));
  float grout = 1.0 - smoothstep(gw, gw + 0.015, d);
  float bevel = smoothstep(gw, gw + 0.08, d);
  float vary = (hash12(c + uSeed) - 0.5) * uDetail;
  float n = gnoise(vec3(q * 8.0, uSeed)) * 0.05 * uDetail;
  float t = clamp(grout + (grout < 0.5 ? vary * 0.35 + n : 0.0), 0.0, 1.0);
  return vec2(t, (1.0 - grout) * (0.55 + 0.45 * bevel) + n);
}
#endif
vec2 pattern2D(vec2 q) {
#if PATTERN == 5
  return weave2D(q);
#elif PATTERN == 6
  return tiles2D(q, 1.0, 0.0);
#else
  return tiles2D(q, 2.0, 1.0); // bricks
#endif
}
#else
vec2 pattern3D(vec3 p) {
#if PATTERN == 1
  float n = fbm(p, uDetail);
  return vec2(contrastCurve(n, uContrast), n);
#elif PATTERN == 2
  { // wood: rings around the Y axis + fibrous grain
    vec3 q = p * 0.35;
    float warp = fbm(q * 0.7 + 3.1, 0.4) * (0.5 + uDetail * 2.5);
    float r = length(q.xz + vec2(warp * 0.6, warp * 0.3)) * 4.0 + warp;
    float ring = fract(r);
    ring = smoothstep(0.0, 0.25 + uContrast * 0.6, ring) * (1.0 - smoothstep(0.85, 1.0, ring));
    float grain = fbm(vec3(q.x * 30.0, q.y * 1.5, q.z * 30.0), 0.6);
    float t = clamp(mix(1.0 - ring, grain, 0.35), 0.0, 1.0);
    return vec2(t, 0.5 + (0.5 - t) * 0.6 + (grain - 0.5) * 0.4);
  }
#elif PATTERN == 3
  { // brushed streaks along X
    float n = fbm(vec3(p.x * 0.15, p.y * 25.0, p.z * 25.0), uDetail);
    float n2 = fbm(p * 2.0, 0.3);
    float t = contrastCurve(mix(n, n2, 0.2), uContrast);
    return vec2(t, n);
  }
#elif PATTERN == 4
  { // cells
    vec3 v = voronoi(p);
    float edge = v.y - v.x;
    float crease = 1.0 - smoothstep(0.0, 0.04 + 0.3 * uContrast, edge);
    float t = clamp(crease + (v.z - 0.5) * uDetail * 0.6, 0.0, 1.0);
    float h = smoothstep(0.0, 0.25, edge) * (0.75 + 0.25 * v.z) + fbm(p * 4.0, 0.3) * 0.15 * uDetail;
    return vec2(t, h);
  }
#elif PATTERN == 7
  { // wear / rust patches
    float n = fbm(p, uDetail);
    float th = 1.0 - uContrast;
    float t = smoothstep(th - 0.06, th + 0.06, n);
    float pits = fbm(p * 6.0, 0.6);
    return vec2(t, 0.6 - t * 0.25 + (pits - 0.5) * 0.3 * t);
  }
#elif PATTERN == 8
  { // marble veins
    float n = fbm(p * 0.6, uDetail);
    float v = abs(sin((p.x + p.y * 0.6 + p.z * 0.3) * 1.2 + n * 9.0));
    float vein = 1.0 - smoothstep(0.0, 0.08 + uContrast * 0.25, v);
    float cloud = fbm(p * 1.5 + 5.0, 0.5);
    return vec2(clamp(vein + (cloud - 0.5) * 0.25, 0.0, 1.0), 0.5);
  }
#else
  return vec2(0.0, 0.5);
#endif
}
#endif

vec2 rot2(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }

// Evaluates the pattern at point p (already in pattern space) with surface normal n (for triplanar 2D patterns).
vec2 patternAt(vec3 p, vec3 n) {
#ifndef IS_2D
  return pattern3D(p);
#else
  if (uProjection == 1) return pattern2D(p.xy);
  vec3 w = pow(abs(n), vec3(6.0));
  w /= (w.x + w.y + w.z + 1e-5);
  vec2 r = vec2(0.0);
  if (w.x > 0.01) r += pattern2D(p.zy) * w.x;
  if (w.y > 0.01) r += pattern2D(p.xz) * w.y;
  if (w.z > 0.01) r += pattern2D(p.xy) * w.z;
  return r;
#endif
}

vec4 sampleImage(sampler2D tex, vec3 p, vec3 n) {
  if (uProjection == 1) return texture(tex, p.xy);
  vec3 w = pow(abs(n), vec3(6.0));
  w /= (w.x + w.y + w.z + 1e-5);
  return texture(tex, p.zy) * w.x + texture(tex, p.xz) * w.y + texture(tex, p.xy) * w.z;
}

struct MatSample {
  vec3 color;
  float rough;
  float metal;
  float height;  // 0..1, 0.5 neutral
  vec3 normal;   // tangent space, unpacked
};

// pos: model space position, nrm: model normal, uv: mesh uv, T/B: model-space tangent/bitangent along +u/+v
MatSample evalMaterial(vec3 pos, vec3 nrm, vec2 uv, vec3 T, vec3 B) {
  MatSample m;
  vec3 seedOff = vec3(uSeed * 13.17, uSeed * 7.31, uSeed * 3.71);
  vec3 p;
  vec3 pt; // tangent direction in pattern space
  vec3 pb;
  float sc = uScale * uTiling;
  if (uProjection == 1) {
    vec2 q = rot2(uv - 0.5, uRotation) * sc + uOffset * sc;
    p = vec3(q, 0.0);
    pt = vec3(rot2(vec2(1.0, 0.0), uRotation), 0.0);
    pb = vec3(rot2(vec2(0.0, 1.0), uRotation), 0.0);
  } else {
    vec3 pr = pos;
    pr.xz = rot2(pr.xz, uRotation);
    p = pr * sc + vec3(uOffset, 0.0) * sc;
    pt = T; pt.xz = rot2(pt.xz, uRotation);
    pb = B; pb.xz = rot2(pb.xz, uRotation);
  }

  m.color = uColorA;
  m.rough = uRoughA;
  m.metal = uMetalA;
  m.height = 0.5;
  m.normal = vec3(0.0, 0.0, 1.0);
#if PATTERN == 10
  {
    // For image materials the scale is the number of texture repeats per unit (UV) or per model unit (triplanar).
    vec3 ip = p;
    vec4 bc = (uImgFlags & 1) != 0 ? sampleImage(uImgBase, ip, nrm) : vec4(uColorA, 1.0);
    m.color = (uImgFlags & 1) != 0 ? bc.rgb * uColorA * 1.0 : uColorA;
    m.rough = (uImgFlags & 2) != 0 ? sampleImage(uImgRough, ip, nrm).g * uRoughA * 2.0 : uRoughA;
    m.rough = clamp(m.rough, 0.0, 1.0);
    m.metal = (uImgFlags & 4) != 0 ? sampleImage(uImgMetal, ip, nrm).b * uMetalA * 2.0 : uMetalA;
    m.metal = clamp(m.metal, 0.0, 1.0);
    float h = (uImgFlags & 8) != 0 ? sampleImage(uImgHeight, ip, nrm).r : 0.5;
    m.height = 0.5 + (h - 0.5) * uHeightAmt * 2.0;
    if ((uImgFlags & 16) != 0) {
      vec3 nn = sampleImage(uImgNormal, ip, nrm).xyz * 2.0 - 1.0;
      nn.xy *= uNormalStrength;
      m.normal = normalize(nn);
    } else if ((uImgFlags & 8) != 0) {
      float e = 0.004;
      float hx = sampleImage(uImgHeight, ip + pt * e, nrm).r - sampleImage(uImgHeight, ip - pt * e, nrm).r;
      float hy = sampleImage(uImgHeight, ip + pb * e, nrm).r - sampleImage(uImgHeight, ip - pb * e, nrm).r;
      m.normal = normalize(vec3(-hx / (2.0 * e) * uNormalStrength * 0.02, -hy / (2.0 * e) * uNormalStrength * 0.02, 1.0));
    } else m.normal = vec3(0.0, 0.0, 1.0);
  }
#elif PATTERN != 0
  p += seedOff;
#if CHANNEL == 3
  // Normal: only the height signal of the pattern is needed (central differences).
  if (uHeightAmt * uNormalStrength > 0.0001) {
    float e = 0.015;
    float hx = patternAt(p + pt * e, nrm).y - patternAt(p - pt * e, nrm).y;
    float hy = patternAt(p + pb * e, nrm).y - patternAt(p - pb * e, nrm).y;
    float k = uHeightAmt * uNormalStrength * 0.35 / (2.0 * e);
    m.normal = normalize(vec3(-hx * k, -hy * k, 1.0));
  }
#else
  vec2 th = patternAt(p, nrm);
  float t = th.x;
#if CHANNEL == 0
  m.color = mix(uColorA, uColorB, t);
  // Subtle relief-driven color variation: cavities slightly darker, peaks slightly lighter.
  float v = fbm(p * 3.1 + 11.0, 0.4);
  m.color *= mix(1.0, 0.82 + 0.36 * clamp(th.y * 0.6 + v * 0.4, 0.0, 1.0), 0.35 + uDetail * 0.4);
#endif
  m.rough = mix(uRoughA, uRoughB, t);
  m.metal = mix(uMetalA, uMetalB, t);
  m.height = clamp(0.5 + (th.y - 0.5) * uHeightAmt, 0.0, 1.0);
#endif
#endif
  return m;
}

vec4 channelValue(MatSample m) {
#if CHANNEL == 0
  return vec4(m.color, 1.0);
#elif CHANNEL == 1
  return vec4(vec3(m.rough), 1.0);
#elif CHANNEL == 2
  return vec4(vec3(m.metal), 1.0);
#elif CHANNEL == 3
  return vec4(m.normal * 0.5 + 0.5, 1.0);
#else
  return vec4(vec3(m.height), 1.0);
#endif
}
`;

/** Tangent frame from UV-space rasterisation derivatives (x axis == +u, y axis == +v). */
const TBN = /* glsl */ `
void tangentFrame(vec3 pos, out vec3 T, out vec3 B) {
  vec3 dx = dFdx(pos);
  vec3 dy = dFdy(pos);
  T = length(dx) > 1e-12 ? normalize(dx) : vec3(1.0, 0.0, 0.0);
  B = length(dy) > 1e-12 ? normalize(dy) : vec3(0.0, 1.0, 0.0);
}
`;

/** Renders a material channel into a texture (fill layers, previews). */
export const FILL_FRAG = /* glsl */ `${HEADER}
in vec3 vPos;
in vec3 vNrm;
in vec2 vUv;
flat in float vIsland;
flat in float vFace;
layout(location = 0) out vec4 fragColor;
${NOISE}
${MATERIAL}
${TBN}
void main() {
  vec3 T, B;
  tangentFrame(vPos, T, B);
  MatSample m = evalMaterial(vPos, normalize(vNrm), vUv, T, B);
  fragColor = channelValue(m);
}
`;

/** Brush dab / fill selection into the stroke mask (additive). */
export const DAB_FRAG = /* glsl */ `${HEADER}
in vec3 vPos;
in vec3 vNrm;
in vec2 vUv;
flat in float vIsland;
flat in float vFace;
uniform int uMode;          // 0 brush dab, 1 fill all, 2 fill island, 3 fill triangle
uniform float uFillId;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform vec2 uViewport;
uniform vec2 uCenter;
uniform float uRadius;
uniform float uHardness;
uniform float uFlow;
uniform float uAngle;
uniform float uSeed;
uniform sampler2D uDepth;
uniform int uUseDepth;
uniform float uNear;
uniform float uFar;
uniform int uOrtho;
uniform int uBackface;
uniform sampler2D uAlpha;
layout(location = 0) out vec4 fragColor;
${NOISE}

float linDepth(float d) {
  if (uOrtho == 1) return uNear + d * (uFar - uNear);
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}

#ifndef BRUSH_TYPE
#define BRUSH_TYPE 1
#endif
// BRUSH_TYPE is a compile-time constant so each brush program stays small.
float shape(vec2 q, vec2 qr) {
  float d = length(q);
  float h = clamp(uHardness, 0.0, 0.995);
#if BRUSH_TYPE == 0
  return 1.0 - smoothstep(max(h, 0.85), 1.0, d);
#elif BRUSH_TYPE == 1
  return 1.0 - smoothstep(h * 0.9, 1.0, d);
#elif BRUSH_TYPE == 2
  float g = exp(-d * d * (3.0 + h * 8.0));
  return d < 1.0 ? g * (1.0 - smoothstep(0.85, 1.0, d)) : 0.0;
#elif BRUSH_TYPE == 3
  float m = max(abs(qr.x), abs(qr.y));
  return 1.0 - smoothstep(max(h, 0.6), 1.0, m);
#elif BRUSH_TYPE == 4
  float base = 1.0 - smoothstep(h * 0.8, 1.0, d);
  float n = fbm(vec3(qr * 3.0, uSeed), 0.6);
  return base * smoothstep(0.45, 0.6, n + (1.0 - d) * 0.25);
#elif BRUSH_TYPE == 5
  if (d > 1.0) return 0.0;
  vec3 v = voronoi(vec3(qr * 6.0, uSeed * 3.0));
  float on = step(0.6 - h * 0.3, v.z);
  return on * (1.0 - smoothstep(0.08, 0.22, v.x));
#elif BRUSH_TYPE == 6
  float base = 1.0 - smoothstep(max(h, 0.5), 1.0, d);
  float grain = fbm(vPos * 180.0, 0.5);
  return base * smoothstep(0.35, 0.65, grain);
#else
  if (abs(qr.x) > 1.0 || abs(qr.y) > 1.0) return 0.0;
  vec4 a = texture(uAlpha, qr * 0.5 + 0.5);
  return dot(a.rgb, vec3(0.299, 0.587, 0.114)) * a.a;
#endif
}

void main() {
  float v = 0.0;
  if (uMode == 0) {
    vec4 clip = uViewProj * vec4(vPos, 1.0);
    if (clip.w <= 0.0) discard;
    vec3 ndc = clip.xyz / clip.w;
    vec2 px = (ndc.xy * 0.5 + 0.5) * uViewport;
    vec2 d = (px - uCenter) / uRadius;
    if (dot(d, d) > 2.05) discard;
    if (uBackface == 1) {
      vec3 V = uOrtho == 1 ? normalize(uCamPos) : normalize(uCamPos - vPos);
      if (dot(normalize(vNrm), V) < 0.0) discard;
    }
    if (uUseDepth == 1) {
      vec2 suv = ndc.xy * 0.5 + 0.5;
      if (suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0) discard;
      float scene = linDepth(texture(uDepth, suv).r);
      float mine = linDepth(ndc.z * 0.5 + 0.5);
      if (mine > scene * 1.004 + 0.003) discard;
    }
    float c = cos(uAngle), s = sin(uAngle);
    vec2 qr = vec2(c * d.x + s * d.y, -s * d.x + c * d.y);
    v = shape(d, qr) * uFlow;
  } else if (uMode == 1) {
    v = 1.0;
  } else if (uMode == 2) {
    v = abs(vIsland - uFillId) < 0.5 ? 1.0 : 0.0;
  } else {
    v = abs(vFace - uFillId) < 0.5 ? 1.0 : 0.0;
  }
  if (v <= 0.0) discard;
  fragColor = vec4(v, v, v, v);
}
`;

/**
 * Sticker (decal) projection: an image placed in screen space is projected from the camera onto the
 * visible surface and written, with its alpha, into a layer texture in UV space.
 */
export const STICKER_FRAG = /* glsl */ `${HEADER}
in vec3 vPos;
in vec3 vNrm;
in vec2 vUv;
flat in float vIsland;
flat in float vFace;
uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform vec2 uViewport;
uniform vec2 uCenter;     // drawing-buffer pixels, origin bottom-left
uniform vec2 uHalfSize;   // drawing-buffer pixels
uniform float uAngle;     // radians, counter-clockwise on screen
uniform float uOpacity;
uniform int uFlipX;
uniform sampler2D uImage;
uniform sampler2D uDepth;
uniform float uNear;
uniform float uFar;
layout(location = 0) out vec4 fragColor;
float linDepth(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}
void main() {
  vec4 clip = uViewProj * vec4(vPos, 1.0);
  if (clip.w <= 0.0) discard;
  vec3 ndc = clip.xyz / clip.w;
  vec2 px = (ndc.xy * 0.5 + 0.5) * uViewport;
  vec2 d = px - uCenter;
  float c = cos(uAngle), s = sin(uAngle);
  vec2 local = vec2(c * d.x + s * d.y, -s * d.x + c * d.y) / uHalfSize;
  if (abs(local.x) > 1.0 || abs(local.y) > 1.0) discard;
  vec3 V = normalize(uCamPos - vPos);
  float facing = dot(normalize(vNrm), V);
  if (facing <= 0.0) discard;
  vec2 suv = ndc.xy * 0.5 + 0.5;
  float scene = linDepth(texture(uDepth, suv).r);
  float mine = linDepth(ndc.z * 0.5 + 0.5);
  if (mine > scene * 1.004 + 0.003) discard;
  vec2 iuv = local * 0.5 + 0.5;
  if (uFlipX == 1) iuv.x = 1.0 - iuv.x;
  vec4 img = texture(uImage, iuv);
  // Soften the edge where the surface turns away from the camera to avoid stretched streaks.
  float a = img.a * uOpacity * smoothstep(0.02, 0.18, facing);
  if (a <= 0.0) discard;
  fragColor = vec4(img.rgb, a);
}
`;

/** Applies the accumulated stroke mask to a layer channel, starting from the pre-stroke snapshot. */
export const APPLY_FRAG = /* glsl */ `${HEADER}
in vec3 vPos;
in vec3 vNrm;
in vec2 vUv;
flat in float vIsland;
flat in float vFace;
uniform sampler2D uSnapshot;
uniform sampler2D uStroke;
uniform vec2 uRes;
uniform float uOpacity;
uniform int uErase;
uniform int uIsMask;
uniform vec4 uValue;
layout(location = 0) out vec4 fragColor;
#ifdef USE_MATERIAL
${NOISE}
${MATERIAL}
${TBN}
#endif
void main() {
#ifdef USE_MATERIAL
  // Derivatives must be taken in uniform control flow (before any early return).
  vec3 T, B;
  tangentFrame(vPos, T, B);
#endif
  vec2 tuv = gl_FragCoord.xy / uRes;
  vec4 s = texture(uSnapshot, tuv);
  float k = clamp(texture(uStroke, tuv).r, 0.0, 1.0) * uOpacity;
  if (k <= 0.0) { fragColor = s; return; }
  if (uIsMask == 1) {
    float target = uErase == 1 ? 0.0 : uValue.r;
    fragColor = vec4(vec3(mix(s.r, target, k)), 1.0);
    return;
  }
  if (uErase == 1) {
    fragColor = vec4(s.rgb, s.a * (1.0 - k));
    return;
  }
#ifdef USE_MATERIAL
  MatSample m = evalMaterial(vPos, normalize(vNrm), vUv, T, B);
  vec3 value = channelValue(m).rgb;
#else
  vec3 value = uValue.rgb;
#endif
  float na = s.a + k * (1.0 - s.a);
  vec3 rgb = (s.rgb * s.a * (1.0 - k) + value * k) / max(na, 1e-5);
  fragColor = vec4(rgb, na);
}
`;

/** Layer blending (W3C compositing with straight alpha). */
export const BLEND_FRAG = /* glsl */ `${HEADER}
in vec2 vUv;
uniform sampler2D uDst;
uniform sampler2D uSrc;
uniform sampler2D uMask;
uniform int uHasMask;
uniform int uMaskInvert;
uniform float uOpacity;
uniform int uMode;
uniform int uKind;          // 0 color, 1 scalar, 2 normal, 3 height
uniform int uNormalCombine;
layout(location = 0) out vec4 fragColor;

vec3 blendOverlay(vec3 b, vec3 s) { return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b)); }
vec3 blendSoftLight(vec3 b, vec3 s) {
  vec3 d = mix(sqrt(b), ((16.0 * b - 12.0) * b + 4.0) * b, step(b, vec3(0.25)));
  return mix(b - (1.0 - 2.0 * s) * b * (1.0 - b), b + (2.0 * s - 1.0) * (d - b), step(0.5, s));
}
vec3 blendFn(vec3 b, vec3 s, int mode) {
  if (mode == 1) return b * s;
  if (mode == 2) return b + s - b * s;
  if (mode == 3) return blendOverlay(b, s);
  if (mode == 4) return min(b, s);
  if (mode == 5) return max(b, s);
  if (mode == 6) return (uKind == 3) ? b + (s - 0.5) : b + s;
  if (mode == 7) return (uKind == 3) ? b - (s - 0.5) : b - s;
  if (mode == 8) return abs(b - s);
  if (mode == 9) return mix(min(vec3(1.0), b / max(1.0 - s, 1e-4)), vec3(0.0), step(b, vec3(0.0)));
  if (mode == 10) return mix(1.0 - min(vec3(1.0), (1.0 - b) / max(s, 1e-4)), vec3(1.0), step(vec3(1.0), b));
  if (mode == 11) return blendSoftLight(b, s);
  if (mode == 12) return blendOverlay(s, b);
  return s;
}

void main() {
  vec4 d = texture(uDst, vUv);
  vec4 s = texture(uSrc, vUv);
  float m = 1.0;
  if (uHasMask == 1) {
    m = texture(uMask, vUv).r;
    if (uMaskInvert == 1) m = 1.0 - m;
  }
  float as = s.a * uOpacity * m;
  if (uMode == 13 && uKind != 2) {
    // Replace: overwrite proportionally to the layer coverage, ignoring the destination alpha.
    float ao = max(d.a, as);
    fragColor = vec4(mix(d.rgb, s.rgb, as), ao);
    return;
  }
  vec3 B;
  if (uKind == 2) {
    vec3 nb = d.rgb * 2.0 - 1.0;
    vec3 ns = s.rgb * 2.0 - 1.0;
    if (uNormalCombine == 1) B = normalize(vec3(nb.xy + ns.xy, nb.z * ns.z)) * 0.5 + 0.5;
    else B = s.rgb;
  } else {
    B = clamp(blendFn(d.rgb, s.rgb, uMode), 0.0, 1.0);
  }
  vec3 cs = mix(s.rgb, B, d.a);
  float ao = as + d.a * (1.0 - as);
  vec3 co = (as * cs + (1.0 - as) * d.a * d.rgb) / max(ao, 1e-6);
  if (uKind == 2) co = normalize(co * 2.0 - 1.0) * 0.5 + 0.5;
  fragColor = vec4(co, ao);
}
`;

/** Converts an accumulated channel into its output form and writes UV coverage in alpha. */
export const FINALIZE_FRAG = /* glsl */ `${HEADER}
in vec2 vUv;
uniform sampler2D uSrc;
uniform sampler2D uCoverage;
uniform int uScalar;
layout(location = 0) out vec4 fragColor;
void main() {
  vec4 c = texture(uSrc, vUv);
  float cov = texture(uCoverage, vUv).r;
  vec3 rgb = uScalar == 1 ? vec3(c.r) : c.rgb;
  fragColor = vec4(clamp(rgb, 0.0, 1.0), cov > 0.5 ? 1.0 : 0.0);
}
`;

/** One step of edge padding: uncovered texels take the average of covered neighbours. */
export const DILATE_FRAG = /* glsl */ `${HEADER}
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform int uFinal;
layout(location = 0) out vec4 fragColor;
void main() {
  vec4 c = texture(uSrc, vUv);
  if (c.a > 0.5) { fragColor = uFinal == 1 ? vec4(c.rgb, 1.0) : c; return; }
  vec3 sum = vec3(0.0);
  float n = 0.0;
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    if (x == 0 && y == 0) continue;
    vec4 s = texture(uSrc, vUv + vec2(float(x), float(y)) * uTexel);
    if (s.a > 0.5) { sum += s.rgb; n += 1.0; }
  }
  if (n > 0.0) fragColor = vec4(sum / n, 1.0);
  else fragColor = vec4(c.rgb, uFinal == 1 ? 1.0 : 0.0);
}
`;

export const COPY_FRAG = /* glsl */ `${HEADER}
in vec2 vUv;
uniform sampler2D uSrc;
uniform int uFlipY;
uniform vec4 uChannelMul;
uniform vec4 uChannelAdd;
layout(location = 0) out vec4 fragColor;
void main() {
  vec2 uv = uFlipY == 1 ? vec2(vUv.x, 1.0 - vUv.y) : vUv;
  fragColor = texture(uSrc, uv) * uChannelMul + uChannelAdd;
}
`;

export const CLEAR_FRAG = /* glsl */ `${HEADER}
uniform vec4 uColor;
layout(location = 0) out vec4 fragColor;
void main() { fragColor = uColor; }
`;

/** Writes 1 inside UV islands (coverage map) or copies a source color (for mask init). */
export const COVERAGE_FRAG = /* glsl */ `${HEADER}
in vec3 vPos;
in vec3 vNrm;
in vec2 vUv;
flat in float vIsland;
flat in float vFace;
layout(location = 0) out vec4 fragColor;
void main() { fragColor = vec4(1.0); }
`;

/** Max reduction of a texture into blocks; used to find dirty tiles for undo. */
export const REDUCE_FRAG = /* glsl */ `${HEADER}
uniform sampler2D uSrc;
uniform int uBlock;
layout(location = 0) out vec4 fragColor;
void main() {
  ivec2 o = ivec2(gl_FragCoord.xy) * uBlock;
  float m = 0.0;
  for (int y = 0; y < uBlock; y++) {
    for (int x = 0; x < uBlock; x++) {
      m = max(m, texelFetch(uSrc, o + ivec2(x, y), 0).r);
    }
    if (m > 0.0) break;
  }
  fragColor = vec4(m > 0.0 ? 1.0 : 0.0, 0.0, 0.0, 1.0);
}
`;

/** Normal map from height (Sobel), combined with the painted normal channel. Output packed tangent normal. */
export const HEIGHT_TO_NORMAL_FRAG = /* glsl */ `${HEADER}
in vec2 vUv;
uniform sampler2D uHeight;
uniform sampler2D uNormal;
uniform vec2 uTexel;
uniform float uStrength;
uniform int uDirectX;
layout(location = 0) out vec4 fragColor;
float h(vec2 o) { return texture(uHeight, vUv + o * uTexel).r; }
void main() {
  float tl = h(vec2(-1, 1)), t = h(vec2(0, 1)), tr = h(vec2(1, 1));
  float l = h(vec2(-1, 0)), r = h(vec2(1, 0));
  float bl = h(vec2(-1, -1)), b = h(vec2(0, -1)), br = h(vec2(1, -1));
  float dx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
  float dy = (tl + 2.0 * t + tr) - (bl + 2.0 * b + br);
  vec3 nh = normalize(vec3(-dx * uStrength, -dy * uStrength, 1.0));
  vec3 np = texture(uNormal, vUv).rgb * 2.0 - 1.0;
  vec3 n = normalize(vec3(nh.xy + np.xy, nh.z * np.z));
  if (uDirectX == 1) n.y = -n.y;
  fragColor = vec4(n * 0.5 + 0.5, 1.0);
}
`;

/** AO bake accumulation for one light direction (UV space). */
export const AO_FRAG = /* glsl */ `${HEADER}
in vec3 vPos;
in vec3 vNrm;
in vec2 vUv;
flat in float vIsland;
flat in float vFace;
uniform sampler2D uDepth;
uniform mat4 uLightVP;
uniform vec3 uDir;      // direction towards the light (unit)
uniform float uBias;
layout(location = 0) out vec4 fragColor;
void main() {
  vec3 n = normalize(vNrm);
  float c = dot(n, uDir);
  if (c <= 0.0) { fragColor = vec4(0.0); return; }
  vec3 p = vPos + n * uBias;
  vec4 lp = uLightVP * vec4(p, 1.0);
  vec3 ndc = lp.xyz / lp.w;
  vec2 suv = ndc.xy * 0.5 + 0.5;
  float depth = ndc.z * 0.5 + 0.5;
  float stored = texture(uDepth, suv).r;
  float vis = depth <= stored + 0.0015 ? 1.0 : 0.0;
  fragColor = vec4(vis * c, c, 0.0, 1.0);
}
`;

export const AO_RESOLVE_FRAG = /* glsl */ `${HEADER}
in vec2 vUv;
uniform sampler2D uSrc;
layout(location = 0) out vec4 fragColor;
void main() {
  vec4 a = texture(uSrc, vUv);
  float ao = a.g > 0.0 ? a.r / a.g : 1.0;
  ao = clamp(ao * 1.15, 0.0, 1.0);
  fragColor = vec4(vec3(ao), 1.0);
}
`;

/** Depth-only shader used for AO light maps and brush occlusion. */
export const DEPTH_VERT = /* glsl */ `${HEADER}
in vec3 position;
uniform mat4 uViewProj;
void main() { gl_Position = uViewProj * vec4(position, 1.0); }
`;
export const DEPTH_FRAG = /* glsl */ `${HEADER}
layout(location = 0) out vec4 fragColor;
void main() { fragColor = vec4(1.0); }
`;
