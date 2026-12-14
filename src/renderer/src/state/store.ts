// Application state (zustand). Document edits go through `commit` so they are undoable.
import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import {
  allChannels,
  collectLayerIds,
  findLayer,
  locateLayer,
  newId,
  type BrushSettings,
  type ChannelId,
  type FillLayer,
  type FillMode,
  type FolderLayer,
  type Layer,
  type MaterialDef,
  type ModelSourceInfo,
  type PaintLayer,
  type PaintValues,
  type ProjectDoc,
  type TextureSetDoc,
  type ToolId,
  type ViewSettings,
} from '../core/types';
import { BUILTIN_MATERIALS, cloneMaterial } from '../core/materials';
import { history } from '../engine/History';
import type { UpdateState } from '../../../shared/api';

export type PanelId = 'materials' | 'brushes' | 'textureSets' | 'layers' | 'properties' | 'display' | 'history' | 'channels';
export type DockId = 'left' | 'rightTop' | 'rightBottom' | 'bottom';

export const PANEL_TITLES: Record<PanelId, string> = {
  materials: 'Materials',
  brushes: 'Brushes',
  textureSets: 'Texture Sets',
  layers: 'Layers',
  properties: 'Properties',
  display: 'Display Settings',
  history: 'History',
  channels: 'Texture Channels',
};

export interface DockState {
  panels: PanelId[];
  active: PanelId | null;
}

export interface Layout {
  docks: Record<DockId, DockState>;
  leftWidth: number;
  rightWidth: number;
  rightSplit: number;
  bottomHeight: number;
  leftVisible: boolean;
  rightVisible: boolean;
  bottomVisible: boolean;
}

export const DEFAULT_LAYOUT: Layout = {
  docks: {
    left: { panels: ['materials', 'brushes', 'textureSets'], active: 'materials' },
    rightTop: { panels: ['layers', 'history'], active: 'layers' },
    rightBottom: { panels: ['properties', 'display'], active: 'properties' },
    bottom: { panels: ['channels'], active: 'channels' },
  },
  leftWidth: 280,
  rightWidth: 330,
  rightSplit: 0.48,
  bottomHeight: 150,
  leftVisible: true,
  rightVisible: true,
  bottomVisible: true,
};

export interface Prefs {
  autosaveMinutes: number;
  undoSteps: number;
  defaultResolution: number;
  viewportDilation: number;
  exportPadding: number;
  showStartScreen: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  autosaveMinutes: 5,
  undoSteps: 60,
  defaultResolution: 2048,
  viewportDilation: 4,
  exportPadding: 16,
  showStartScreen: true,
};

export const DEFAULT_BRUSH: BrushSettings = {
  type: 'soft',
  size: 60,
  opacity: 1,
  flow: 0.6,
  hardness: 0.6,
  spacing: 0.12,
  angle: 0,
  angleJitter: 0,
  sizeJitter: 0,
  followPath: false,
  pressureSize: true,
  pressureFlow: false,
  backfaceCulling: true,
  symmetryX: false,
};

export const DEFAULT_PAINT: PaintValues = {
  color: [0.8, 0.12, 0.1],
  roughness: 0.4,
  metallic: 0,
  height: 0.3,
  normalTilt: [0, 0],
  enabled: { baseColor: true, roughness: true, metallic: true, normal: false, height: false },
  source: 'uniform',
  materialId: null,
};

export const DEFAULT_VIEW: ViewSettings = {
  displayMode: 'material',
  environment: 'studio',
  envRotation: 0,
  envIntensity: 1,
  exposure: 1,
  background: 'blurred',
  backgroundColor: '#2a2a2e',
  showGrid: true,
  wireframe: false,
  fov: 40,
  toneMapping: 'agx',
  bumpScale: 1,
  aoIntensity: 1,
};

export type DialogId = 'new' | 'export' | 'prefs' | 'about' | 'materialEditor' | 'recovery' | 'start' | 'shortcuts' | 'resolution' | null;

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error' | 'warning';
  text: string;
}

export interface BrushPreset {
  id: string;
  name: string;
  brush: BrushSettings;
  builtin?: boolean;
}

/** An image sticker being placed on the model (screen-space transform, CSS pixels relative to the viewport). */
export interface StickerState {
  name: string;
  url: string;
  aspect: number;
  cx: number;
  cy: number;
  /** Half of the sticker height in CSS pixels. */
  half: number;
  angle: number;
  opacity: number;
  flipX: boolean;
  layerId: string;
  setId: string;
  /** True when re-positioning a sticker that was applied before. */
  editing: boolean;
}

export interface AppState {
  doc: ProjectDoc | null;
  modelInfo: ModelSourceInfo | null;
  modelStats: { triangles: number; unwrapped: string[] } | null;
  projectPath: string | null;
  dirty: boolean;
  activeSetId: string | null;
  activeLayerId: string | null;
  paintTarget: 'content' | 'mask';
  tool: ToolId;
  fillMode: FillMode;
  brush: BrushSettings;
  paint: PaintValues;
  maskValue: number;
  brushPresets: BrushPreset[];
  view: ViewSettings;
  customMaterials: MaterialDef[];
  selectedMaterialId: string | null;
  layout: Layout;
  prefs: Prefs;
  dialog: DialogId;
  dialogPayload: unknown;
  editingMaterial: MaterialDef | null;
  toasts: Toast[];
  busy: string | null;
  progress: number | null;
  recent: string[];
  historyTick: number;
  aoBaked: Record<string, boolean>;
  cursorInfo: string;
  update: UpdateState | null;
  updateBannerDismissed: string | null;
  sticker: StickerState | null;
}

export const useStore = create<AppState>(() => ({
  doc: null,
  modelInfo: null,
  modelStats: null,
  projectPath: null,
  dirty: false,
  activeSetId: null,
  activeLayerId: null,
  paintTarget: 'content',
  tool: 'paint',
  fillMode: 'island',
  brush: { ...DEFAULT_BRUSH },
  paint: JSON.parse(JSON.stringify(DEFAULT_PAINT)),
  maskValue: 1,
  brushPresets: [],
  view: { ...DEFAULT_VIEW },
  customMaterials: [],
  selectedMaterialId: BUILTIN_MATERIALS[0].id,
  layout: JSON.parse(JSON.stringify(DEFAULT_LAYOUT)),
  prefs: { ...DEFAULT_PREFS },
  dialog: null,
  dialogPayload: null,
  editingMaterial: null,
  toasts: [],
  busy: null,
  progress: null,
  recent: [],
  historyTick: 0,
  aoBaked: {},
  cursorInfo: '',
  update: null,
  updateBannerDismissed: null,
  sticker: null,
}));

export const getState = () => useStore.getState();
export const setState = useStore.setState;

history.subscribe(() => setState((s) => ({ historyTick: s.historyTick + 1 })));

// -------------------------------------------------------------------------------------------------
// Notifications
// -------------------------------------------------------------------------------------------------
let toastSeq = 1;
export function toast(text: string, kind: Toast['kind'] = 'info', ms = 3800) {
  const id = toastSeq++;
  setState((s) => ({ toasts: [...s.toasts, { id, kind, text }].slice(-5) }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? ms + 3000 : ms);
}

export function setBusy(label: string | null, progress: number | null = null) {
  setState({ busy: label, progress });
}

// -------------------------------------------------------------------------------------------------
// Document commits (undoable)
// -------------------------------------------------------------------------------------------------
type DocListener = (doc: ProjectDoc | null, prev: ProjectDoc | null) => void;
const docListeners = new Set<DocListener>();
export function onDocChange(l: DocListener) {
  docListeners.add(l);
  return () => docListeners.delete(l);
}

function applyDoc(doc: ProjectDoc | null, markDirty = true) {
  const prev = getState().doc;
  setState((s) => {
    const next: Partial<AppState> = { doc, dirty: markDirty ? true : s.dirty };
    // keep selection valid
    if (doc) {
      const set = doc.textureSets.find((t) => t.id === s.activeSetId) ?? doc.textureSets[0];
      next.activeSetId = set?.id ?? null;
      if (set && (!s.activeLayerId || !findLayer(set.layers, s.activeLayerId))) next.activeLayerId = set.layers[0]?.id ?? null;
    }
    return next;
  });
  docListeners.forEach((l) => l(doc, prev));
}

/** Applies an undoable document change. */
export function commit(label: string, recipe: (d: Draft<ProjectDoc>) => void, coalesceKey?: string) {
  const before = getState().doc;
  if (!before) return;
  const after = produce(before, recipe);
  if (after === before) return;
  applyDoc(after);
  history.push({
    label,
    bytes: 2048,
    docs: [before, after],
    coalesceKey,
    undo() {
      applyDoc(this.docs![0]);
    },
    redo() {
      applyDoc(this.docs![1]);
    },
  });
}

/** Replaces the document without history (load / new project). */
export function replaceDoc(doc: ProjectDoc | null, dirty = false) {
  applyDoc(doc, false);
  setState({ dirty });
}

export function activeSet(): TextureSetDoc | null {
  const s = getState();
  return s.doc?.textureSets.find((t) => t.id === s.activeSetId) ?? null;
}

export function activeLayer(): Layer | null {
  const set = activeSet();
  const id = getState().activeLayerId;
  return set && id ? findLayer(set.layers, id) : null;
}

/** Ids of layers and masks referenced by the current document and the history. */
export function referencedIds(): Set<string> {
  const ids = new Set<string>();
  const docs = [getState().doc, ...history.referencedDocs()].filter(Boolean) as ProjectDoc[];
  for (const d of docs) {
    for (const ts of d.textureSets) {
      collectLayerIds(ts.layers, ids);
      const walk = (ls: Layer[]) => {
        for (const l of ls) {
          if (l.mask) ids.add(l.mask.id);
          if (l.type === 'folder') walk(l.children);
        }
      };
      walk(ts.layers);
    }
  }
  return ids;
}

// -------------------------------------------------------------------------------------------------
// Layer factories
// -------------------------------------------------------------------------------------------------
export function makePaintLayer(name: string): PaintLayer {
  return { id: newId('L'), type: 'paint', name, visible: true, opacity: 1, blend: 'normal', normalCombine: true, channels: allChannels(true), mask: null };
}

export function makeFillLayer(name: string, material: MaterialDef): FillLayer {
  return {
    id: newId('L'),
    type: 'fill',
    name,
    visible: true,
    opacity: 1,
    blend: 'normal',
    normalCombine: true,
    channels: allChannels(true),
    mask: null,
    material: cloneMaterial(material),
    projection: 'triplanar',
    tiling: 1,
    rotation: 0,
    offset: [0, 0],
  };
}

export function makeFolder(name: string, children: Layer[] = []): FolderLayer {
  return { id: newId('L'), type: 'folder', name, visible: true, opacity: 1, blend: 'normal', normalCombine: true, channels: allChannels(true), mask: null, expanded: true, children };
}

export function uniqueLayerName(set: TextureSetDoc, base: string) {
  const names = new Set<string>();
  const walk = (ls: Layer[]) => ls.forEach((l) => (names.add(l.name), l.type === 'folder' && walk(l.children)));
  walk(set.layers);
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}

/** Inserts a layer above the active layer (or at the top), in the active layer's folder. */
export function insertLayer(layer: Layer, label: string) {
  const s = getState();
  const set = activeSet();
  if (!set) return;
  commit(label, (d) => {
    const ts = d.textureSets.find((t) => t.id === set.id)!;
    const loc = s.activeLayerId ? locateLayer(ts.layers as Layer[], s.activeLayerId) : null;
    if (loc) loc.list.splice(loc.index, 0, layer as Draft<Layer>);
    else ts.layers.unshift(layer as Draft<Layer>);
  });
  setState({ activeLayerId: layer.id, paintTarget: layer.type === 'fill' ? (layer.mask ? 'mask' : 'content') : 'content' });
}

export function setLayerProps(layerId: string, patch: Partial<Layer> | ((l: Draft<Layer>) => void), label = 'Edit Layer', coalesceKey?: string) {
  const set = activeSet();
  if (!set) return;
  commit(
    label,
    (d) => {
      for (const ts of d.textureSets) {
        const l = findLayer(ts.layers as Layer[], layerId) as Draft<Layer> | null;
        if (!l) continue;
        if (typeof patch === 'function') patch(l);
        else Object.assign(l, patch);
      }
    },
    coalesceKey,
  );
}

export function channelEnabledForPaint(ch: ChannelId) {
  return getState().paint.enabled[ch];
}
