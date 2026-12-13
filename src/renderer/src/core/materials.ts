// Built-in PBR material library. All built-ins are procedural and evaluated on the GPU.
import type { MaterialDef, PatternId, RGB } from './types';

export const MATERIAL_CATEGORIES = ['Wood', 'Metal', 'Stone', 'Concrete', 'Plastic', 'Fabric', 'Glass', 'Rubber', 'Leather', 'Ceramic', 'Custom'];

const hex = (h: string): RGB => {
  const n = parseInt(h.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

function m(
  id: string,
  name: string,
  category: string,
  pattern: PatternId,
  colorA: string,
  colorB: string,
  rough: [number, number],
  metal: [number, number],
  opts: Partial<Pick<MaterialDef, 'scale' | 'detail' | 'contrast' | 'height' | 'normalStrength' | 'seed'>> = {},
): MaterialDef {
  return {
    id: `builtin.${id}`,
    name,
    category,
    builtin: true,
    pattern,
    colorA: hex(colorA),
    colorB: hex(colorB),
    roughnessA: rough[0],
    roughnessB: rough[1],
    metallicA: metal[0],
    metallicB: metal[1],
    scale: opts.scale ?? 4,
    detail: opts.detail ?? 0.5,
    contrast: opts.contrast ?? 0.5,
    height: opts.height ?? 0.2,
    normalStrength: opts.normalStrength ?? 0.6,
    seed: opts.seed ?? 1,
  };
}

export const BUILTIN_MATERIALS: MaterialDef[] = [
  // Wood
  m('wood.oak', 'Oak Wood', 'Wood', 'wood', '#b08050', '#6e4422', [0.55, 0.7], [0, 0], { scale: 3, detail: 0.6, contrast: 0.55, height: 0.15 }),
  m('wood.walnut', 'Walnut', 'Wood', 'wood', '#6b4429', '#2e1a0e', [0.45, 0.6], [0, 0], { scale: 4, detail: 0.7, contrast: 0.6, height: 0.12, seed: 3 }),
  m('wood.pine', 'Pine', 'Wood', 'wood', '#d9b07a', '#a87443', [0.6, 0.7], [0, 0], { scale: 2.2, detail: 0.4, contrast: 0.7, height: 0.1, seed: 7 }),
  m('wood.varnished', 'Varnished Mahogany', 'Wood', 'wood', '#8a3f22', '#3f150a', [0.2, 0.3], [0, 0], { scale: 3.5, detail: 0.5, contrast: 0.5, height: 0.05, seed: 11 }),
  // Metal
  m('metal.steel', 'Brushed Steel', 'Metal', 'brushed', '#c4c6c8', '#8f9294', [0.28, 0.45], [1, 1], { scale: 6, detail: 0.6, contrast: 0.4, height: 0.03, normalStrength: 0.3 }),
  m('metal.aluminium', 'Aluminium', 'Metal', 'noise', '#d6d8db', '#c2c5c9', [0.32, 0.4], [1, 1], { scale: 12, detail: 0.3, contrast: 0.3, height: 0.01 }),
  m('metal.gold', 'Polished Gold', 'Metal', 'noise', '#ffc356', '#f0ad3a', [0.12, 0.2], [1, 1], { scale: 8, detail: 0.3, contrast: 0.2, height: 0.0 }),
  m('metal.copper', 'Copper', 'Metal', 'noise', '#f2a07b', '#c9765a', [0.25, 0.38], [1, 1], { scale: 6, detail: 0.5, contrast: 0.4, height: 0.02 }),
  m('metal.chrome', 'Chrome', 'Metal', 'uniform', '#f5f6f7', '#f5f6f7', [0.04, 0.04], [1, 1], { height: 0 }),
  m('metal.rusted', 'Rusted Iron', 'Metal', 'wear', '#5c5f62', '#7a3b1b', [0.45, 0.9], [1, 0], { scale: 3, detail: 0.7, contrast: 0.55, height: 0.25, normalStrength: 0.8 }),
  m('metal.painted', 'Painted Metal Worn', 'Metal', 'wear', '#2f5d8a', '#a4a7aa', [0.4, 0.35], [0, 1], { scale: 2.5, detail: 0.6, contrast: 0.25, height: 0.08, seed: 5 }),
  // Stone
  m('stone.granite', 'Granite', 'Stone', 'noise', '#8d8a86', '#3d3a38', [0.5, 0.75], [0, 0], { scale: 22, detail: 0.8, contrast: 0.75, height: 0.1 }),
  m('stone.marble', 'White Marble', 'Stone', 'marble', '#f1efea', '#6f6c69', [0.12, 0.2], [0, 0], { scale: 2.5, detail: 0.7, contrast: 0.6, height: 0.02 }),
  m('stone.cobble', 'Cobblestone', 'Stone', 'cells', '#8c8579', '#3e3a35', [0.75, 0.95], [0, 0], { scale: 6, detail: 0.6, contrast: 0.6, height: 0.6, normalStrength: 1 }),
  m('stone.slate', 'Slate', 'Stone', 'noise', '#4a4f55', '#2b2f33', [0.6, 0.8], [0, 0], { scale: 5, detail: 0.9, contrast: 0.6, height: 0.3, normalStrength: 0.8 }),
  // Concrete
  m('concrete.smooth', 'Smooth Concrete', 'Concrete', 'noise', '#a19e99', '#86837e', [0.75, 0.9], [0, 0], { scale: 10, detail: 0.7, contrast: 0.4, height: 0.08 }),
  m('concrete.rough', 'Rough Concrete', 'Concrete', 'noise', '#9b978f', '#5f5c57', [0.85, 1.0], [0, 0], { scale: 28, detail: 0.9, contrast: 0.7, height: 0.35, normalStrength: 1 }),
  m('concrete.bricks', 'Red Bricks', 'Concrete', 'bricks', '#9a4632', '#c9c2b5', [0.85, 0.95], [0, 0], { scale: 4, detail: 0.5, contrast: 0.5, height: 0.5, normalStrength: 1 }),
  // Plastic
  m('plastic.glossy', 'Glossy Plastic', 'Plastic', 'uniform', '#c8282d', '#c8282d', [0.18, 0.18], [0, 0], { height: 0 }),
  m('plastic.matte', 'Matte Plastic', 'Plastic', 'noise', '#e4e4e2', '#d6d6d4', [0.6, 0.66], [0, 0], { scale: 40, detail: 0.3, contrast: 0.3, height: 0.01 }),
  m('plastic.textured', 'Textured Plastic', 'Plastic', 'noise', '#2a2b2e', '#1e1f21', [0.5, 0.7], [0, 0], { scale: 60, detail: 0.5, contrast: 0.7, height: 0.15, normalStrength: 0.7 }),
  // Fabric
  m('fabric.cotton', 'Cotton Weave', 'Fabric', 'weave', '#d8d2c4', '#a8a194', [0.85, 0.95], [0, 0], { scale: 60, detail: 0.4, contrast: 0.5, height: 0.25, normalStrength: 0.8 }),
  m('fabric.denim', 'Denim', 'Fabric', 'weave', '#2f4a73', '#8e9cb3', [0.8, 0.95], [0, 0], { scale: 80, detail: 0.6, contrast: 0.45, height: 0.3, normalStrength: 0.9, seed: 4 }),
  m('fabric.wool', 'Wool Felt', 'Fabric', 'noise', '#7a2e2e', '#5a2020', [0.95, 1], [0, 0], { scale: 70, detail: 0.9, contrast: 0.5, height: 0.15 }),
  // Glass (approximated as a smooth dielectric; no transmission in a metal/rough texture set)
  m('glass.clear', 'Glass (Clear)', 'Glass', 'uniform', '#1f2a2c', '#1f2a2c', [0.02, 0.02], [0, 0], { height: 0 }),
  m('glass.frosted', 'Frosted Glass', 'Glass', 'noise', '#c9d6d8', '#b6c4c6', [0.45, 0.55], [0, 0], { scale: 80, detail: 0.4, contrast: 0.3, height: 0.02 }),
  // Rubber
  m('rubber.black', 'Black Rubber', 'Rubber', 'noise', '#1d1d1e', '#262628', [0.8, 0.92], [0, 0], { scale: 50, detail: 0.4, contrast: 0.4, height: 0.03 }),
  m('rubber.grip', 'Grip Rubber', 'Rubber', 'cells', '#2a2a2c', '#141415', [0.75, 0.95], [0, 0], { scale: 30, detail: 0.3, contrast: 0.7, height: 0.4, normalStrength: 1 }),
  // Leather
  m('leather.brown', 'Brown Leather', 'Leather', 'cells', '#6a3b1f', '#3f2211', [0.45, 0.7], [0, 0], { scale: 45, detail: 0.6, contrast: 0.4, height: 0.2, normalStrength: 0.8 }),
  m('leather.black', 'Black Leather', 'Leather', 'cells', '#1f1c1b', '#0f0d0c', [0.35, 0.6], [0, 0], { scale: 55, detail: 0.6, contrast: 0.4, height: 0.18, normalStrength: 0.8, seed: 9 }),
  // Ceramic
  m('ceramic.glazed', 'Glazed Ceramic', 'Ceramic', 'noise', '#f4f2ec', '#e8e4da', [0.06, 0.1], [0, 0], { scale: 6, detail: 0.3, contrast: 0.2, height: 0.0 }),
  m('ceramic.tiles', 'Ceramic Tiles', 'Ceramic', 'tiles', '#e9edef', '#7d7a74', [0.08, 0.85], [0, 0], { scale: 6, detail: 0.3, contrast: 0.08, height: 0.35, normalStrength: 1 }),
  m('ceramic.terracotta', 'Terracotta', 'Ceramic', 'noise', '#b8613a', '#8f4527', [0.75, 0.85], [0, 0], { scale: 16, detail: 0.6, contrast: 0.4, height: 0.05 }),
];

export function cloneMaterial(def: MaterialDef): MaterialDef {
  return JSON.parse(JSON.stringify(def)) as MaterialDef;
}

export function defaultCustomMaterial(id: string): MaterialDef {
  return {
    id,
    name: 'New Material',
    category: 'Custom',
    pattern: 'noise',
    colorA: [0.6, 0.6, 0.6],
    colorB: [0.35, 0.35, 0.35],
    roughnessA: 0.5,
    roughnessB: 0.7,
    metallicA: 0,
    metallicB: 0,
    scale: 8,
    detail: 0.5,
    contrast: 0.5,
    height: 0.1,
    normalStrength: 0.6,
    seed: 1,
  };
}

/** Validates/normalises an imported material object. Throws on invalid input. */
export function sanitizeMaterial(raw: unknown, newId: string): MaterialDef {
  if (!raw || typeof raw !== 'object') throw new Error('Not a material object');
  const r = raw as Record<string, unknown>;
  const base = defaultCustomMaterial(newId);
  const num = (k: keyof MaterialDef, min: number, max: number) => {
    const v = r[k as string];
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : (base[k] as number);
  };
  const col = (k: 'colorA' | 'colorB'): RGB => {
    const v = r[k];
    if (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number')) return v.map((x) => Math.min(1, Math.max(0, x))) as RGB;
    return base[k];
  };
  const patterns: PatternId[] = ['uniform', 'noise', 'wood', 'brushed', 'cells', 'weave', 'tiles', 'wear', 'marble', 'bricks', 'image'];
  const pattern = patterns.includes(r.pattern as PatternId) ? (r.pattern as PatternId) : base.pattern;
  const images: MaterialDef['images'] = {};
  if (r.images && typeof r.images === 'object') {
    for (const [k, v] of Object.entries(r.images as Record<string, unknown>)) {
      if (['baseColor', 'roughness', 'metallic', 'height', 'normal'].includes(k) && typeof v === 'string' && v.startsWith('data:image/')) {
        (images as Record<string, string>)[k] = v;
      }
    }
  }
  return {
    id: newId,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.slice(0, 80) : base.name,
    category: 'Custom',
    pattern,
    colorA: col('colorA'),
    colorB: col('colorB'),
    roughnessA: num('roughnessA', 0, 1),
    roughnessB: num('roughnessB', 0, 1),
    metallicA: num('metallicA', 0, 1),
    metallicB: num('metallicB', 0, 1),
    scale: num('scale', 0.05, 200),
    detail: num('detail', 0, 1),
    contrast: num('contrast', 0, 1),
    height: num('height', 0, 1),
    normalStrength: num('normalStrength', 0, 4),
    seed: num('seed', 0, 9999),
    images: Object.keys(images).length ? images : undefined,
  };
}
