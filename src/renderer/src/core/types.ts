// Core document model. Everything here is plain serialisable data; GPU resources live in the engine.

export type ChannelId = 'baseColor' | 'roughness' | 'metallic' | 'normal' | 'height';
export const CHANNELS: ChannelId[] = ['baseColor', 'roughness', 'metallic', 'normal', 'height'];
export const CHANNEL_LABEL: Record<ChannelId, string> = {
  baseColor: 'Base Color',
  roughness: 'Roughness',
  metallic: 'Metallic',
  normal: 'Normal',
  height: 'Height',
};
export const CHANNEL_SHORT: Record<ChannelId, string> = {
  baseColor: 'BC',
  roughness: 'R',
  metallic: 'M',
  normal: 'N',
  height: 'H',
};

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'add'
  | 'subtract'
  | 'difference'
  | 'colorDodge'
  | 'colorBurn'
  | 'softLight'
  | 'hardLight'
  | 'replace';

export const BLEND_MODES: { id: BlendMode; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'replace', label: 'Replace' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'screen', label: 'Screen' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'darken', label: 'Darken' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'add', label: 'Linear Dodge (Add)' },
  { id: 'subtract', label: 'Subtract' },
  { id: 'difference', label: 'Difference' },
  { id: 'colorDodge', label: 'Color Dodge' },
  { id: 'colorBurn', label: 'Color Burn' },
  { id: 'softLight', label: 'Soft Light' },
  { id: 'hardLight', label: 'Hard Light' },
];
export const BLEND_INDEX: Record<BlendMode, number> = {
  normal: 0,
  multiply: 1,
  screen: 2,
  overlay: 3,
  darken: 4,
  lighten: 5,
  add: 6,
  subtract: 7,
  difference: 8,
  colorDodge: 9,
  colorBurn: 10,
  softLight: 11,
  hardLight: 12,
  replace: 13,
};

export type RGB = [number, number, number];

/** Procedural pattern generators available to materials. */
export type PatternId =
  | 'uniform'
  | 'noise'
  | 'wood'
  | 'brushed'
  | 'cells'
  | 'weave'
  | 'tiles'
  | 'wear'
  | 'marble'
  | 'bricks'
  | 'image';

export const PATTERNS: { id: PatternId; label: string }[] = [
  { id: 'uniform', label: 'Uniform' },
  { id: 'noise', label: 'Noise (fBm)' },
  { id: 'wood', label: 'Wood Grain' },
  { id: 'brushed', label: 'Brushed / Streaks' },
  { id: 'cells', label: 'Cells (Voronoi)' },
  { id: 'weave', label: 'Fabric Weave' },
  { id: 'tiles', label: 'Tiles' },
  { id: 'wear', label: 'Wear / Rust Mask' },
  { id: 'marble', label: 'Marble Veins' },
  { id: 'bricks', label: 'Bricks' },
  { id: 'image', label: 'Image Textures' },
];
export const PATTERN_INDEX: Record<PatternId, number> = {
  uniform: 0,
  noise: 1,
  wood: 2,
  brushed: 3,
  cells: 4,
  weave: 5,
  tiles: 6,
  wear: 7,
  marble: 8,
  bricks: 9,
  image: 10,
};

export type ImageMapKey = 'baseColor' | 'roughness' | 'metallic' | 'height' | 'normal';

/**
 * A PBR material definition. Procedural materials mix two sub-materials (A and B) using a pattern
 * mask; the pattern also produces a height signal from which a normal is derived.
 */
export interface MaterialDef {
  id: string;
  name: string;
  category: string;
  builtin?: boolean;
  pattern: PatternId;
  colorA: RGB;
  colorB: RGB;
  roughnessA: number;
  roughnessB: number;
  metallicA: number;
  metallicB: number;
  /** Pattern frequency. */
  scale: number;
  /** Pattern detail / octaves amount 0..1. */
  detail: number;
  /** Pattern contrast / threshold 0..1. */
  contrast: number;
  /** Height relief strength 0..1. */
  height: number;
  /** Normal strength derived from relief. */
  normalStrength: number;
  seed: number;
  /** Image maps as data URLs (only used by the 'image' pattern). */
  images?: Partial<Record<ImageMapKey, string>>;
}

export type Projection = 'triplanar' | 'uv';

export interface MaskInfo {
  /** Resource id of the mask texture (unique per mask instance). */
  id: string;
  enabled: boolean;
  inverted: boolean;
}

interface LayerCommon {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  blend: BlendMode;
  /** Whether the normal channel combines (detail blend) instead of replacing. */
  normalCombine: boolean;
  channels: Record<ChannelId, boolean>;
  mask: MaskInfo | null;
}

/** Camera the sticker was projected from (needed to re-open it at the same spot). */
export interface StickerView {
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

/**
 * Placement of an image sticker, kept on its layer so it can be moved again later.
 * Screen position/size are in "view-height units" relative to the viewport centre, so they survive window resizes.
 */
export interface StickerData {
  image: string; // data URL
  name: string;
  aspect: number;
  u: number;
  v: number;
  halfN: number;
  angle: number;
  opacity: number;
  flipX: boolean;
  view: StickerView;
}

export interface PaintLayer extends LayerCommon {
  type: 'paint';
  sticker?: StickerData;
}

export interface FillLayer extends LayerCommon {
  type: 'fill';
  material: MaterialDef;
  projection: Projection;
  /** Additional tiling multiplier on top of the material scale. */
  tiling: number;
  rotation: number;
  offset: [number, number];
}

export interface FolderLayer extends LayerCommon {
  type: 'folder';
  expanded: boolean;
  children: Layer[];
}

export type Layer = PaintLayer | FillLayer | FolderLayer;

export interface TextureSetDoc {
  id: string;
  name: string;
  resolution: number;
  /** Layers ordered top-most first (as displayed). */
  layers: Layer[];
}

export type PrimitiveId = 'sphere' | 'cube' | 'cylinder' | 'torusKnot' | 'plane' | 'torus';

export interface ModelSourceInfo {
  kind: 'file' | 'primitive';
  name: string;
  primitive?: PrimitiveId;
  autoUnwrap: boolean;
}

export interface ProjectDoc {
  id: string;
  name: string;
  textureSets: TextureSetDoc[];
  normalFormat: 'opengl' | 'directx';
  created: number;
}

export interface BrushSettings {
  type: BrushType;
  size: number; // pixels
  opacity: number;
  flow: number;
  hardness: number;
  spacing: number; // fraction of diameter
  angle: number; // degrees
  angleJitter: number;
  sizeJitter: number;
  followPath: boolean;
  pressureSize: boolean;
  pressureFlow: boolean;
  backfaceCulling: boolean;
  symmetryX: boolean;
  alphaImage?: string; // data URL for 'alpha' brushes
}

export type BrushType = 'round' | 'soft' | 'airbrush' | 'square' | 'splatter' | 'spray' | 'chalk' | 'alpha';
export const BRUSH_TYPES: { id: BrushType; label: string; index: number }[] = [
  { id: 'round', label: 'Basic Hard', index: 0 },
  { id: 'soft', label: 'Soft Round', index: 1 },
  { id: 'airbrush', label: 'Airbrush', index: 2 },
  { id: 'square', label: 'Square', index: 3 },
  { id: 'splatter', label: 'Splatter', index: 4 },
  { id: 'spray', label: 'Spray Dots', index: 5 },
  { id: 'chalk', label: 'Chalk / Grain', index: 6 },
  { id: 'alpha', label: 'Custom Alpha', index: 7 },
];

export interface PaintValues {
  color: RGB;
  roughness: number;
  metallic: number;
  height: number; // -1..1 relative
  normalTilt: [number, number]; // -1..1
  enabled: Record<ChannelId, boolean>;
  source: 'uniform' | 'material';
  materialId: string | null;
}

export type ToolId = 'paint' | 'erase' | 'fill' | 'picker';
export type FillMode = 'mesh' | 'island' | 'triangle';

export type DisplayMode = 'material' | 'baseColor' | 'roughness' | 'metallic' | 'normal' | 'height' | 'ao' | 'mask' | 'uv2d';

export interface ViewSettings {
  displayMode: DisplayMode;
  environment: string;
  envRotation: number;
  envIntensity: number;
  exposure: number;
  background: 'environment' | 'blurred' | 'color';
  backgroundColor: string;
  showGrid: boolean;
  wireframe: boolean;
  fov: number;
  toneMapping: 'aces' | 'agx' | 'neutral' | 'none';
  bumpScale: number;
  aoIntensity: number;
}

export function newId(prefix = ''): string {
  const r = crypto.getRandomValues(new Uint32Array(2));
  return prefix + r[0].toString(36) + r[1].toString(36);
}

export function allChannels(v = true): Record<ChannelId, boolean> {
  return { baseColor: v, roughness: v, metallic: v, normal: v, height: v };
}

/** Walk every layer of a tree (depth first, display order). */
export function walkLayers(layers: Layer[], fn: (l: Layer, parent: FolderLayer | null) => void, parent: FolderLayer | null = null) {
  for (const l of layers) {
    fn(l, parent);
    if (l.type === 'folder') walkLayers(l.children, fn, l);
  }
}

export function findLayer(layers: Layer[], id: string): Layer | null {
  let found: Layer | null = null;
  walkLayers(layers, (l) => {
    if (l.id === id) found = l;
  });
  return found;
}

/** Returns the array containing the layer and its index. */
export function locateLayer(layers: Layer[], id: string): { list: Layer[]; index: number; parent: FolderLayer | null } | null {
  const idx = layers.findIndex((l) => l.id === id);
  if (idx >= 0) return { list: layers, index: idx, parent: null };
  for (const l of layers) {
    if (l.type === 'folder') {
      const r = locateLayer(l.children, id);
      if (r) return r.parent ? r : { ...r, parent: l };
    }
  }
  return null;
}

export function collectLayerIds(layers: Layer[], into = new Set<string>()): Set<string> {
  walkLayers(layers, (l) => into.add(l.id));
  return into;
}
