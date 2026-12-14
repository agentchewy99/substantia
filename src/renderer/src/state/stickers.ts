// Image stickers: drop or paste an image onto the viewport, position it, and apply it as a new layer.
// The placement is stored on the layer (image, screen transform, camera) so it can be moved again later.
import { produce } from 'immer';
import { runtime } from '../engine/runtime';
import { history } from '../engine/History';
import { engine } from '../engine/Engine';
import { SUPPORTED_MODEL_EXT } from '../engine/model';
import {
  getState,
  setState,
  toast,
  insertLayer,
  makePaintLayer,
  uniqueLayerName,
  activeSet,
  replaceDoc,
  type StickerState,
} from './store';
import { openProjectPath, selectTextureSet, setTool } from './actions';
import { findLayer, walkLayers, type Layer, type ProjectDoc, type StickerData } from '../core/types';

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'];
const ADD_LABEL = 'Add Sticker';
const MOVE_LABEL = 'Move Sticker';
const MAX_IMAGE = 2048;

/** What the current placement session started from (for apply / cancel / undo). */
let session: { kind: 'new' } | { kind: 'edit'; beforeDoc: ProjectDoc; beforePixels: Uint8Array | null; size: number } | null = null;

function ext(name: string) {
  return name.toLowerCase().split('.').pop() ?? '';
}

export function isImageFile(f: File) {
  return f.type.startsWith('image/') || IMAGE_EXT.includes(ext(f.name));
}

/** Handles files dropped on the window. Images become stickers; projects open; models import. */
export async function handleDroppedFiles(files: File[], clientX: number, clientY: number) {
  if (!files.length) return;
  const image = files.find(isImageFile);
  if (image) {
    await startSticker(image, clientX, clientY);
    return;
  }
  const f = files[0];
  const path = window.api.pathForFile?.(f) ?? '';
  const e = ext(f.name);
  if (e === 'sproj') {
    if (path) await openProjectPath(path);
    else toast('Could not read the dropped project file path.', 'error');
    return;
  }
  if (SUPPORTED_MODEL_EXT.includes(e)) {
    if (path) setState({ dialog: 'new', dialogPayload: { path } });
    else toast('Could not read the dropped model file path.', 'error');
    return;
  }
  toast(`Unsupported file "${f.name}". Drop an image (PNG, JPG, WebP…) to place it as a sticker, a model, or a .sproj project.`, 'warning', 6000);
}

/** Decodes an image file, limits it to 2048 px and returns it as a data URL (stored with the project). */
async function readStickerImage(file: File): Promise<{ url: string; aspect: number }> {
  const src = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error(`"${file.name}" could not be decoded (supported: PNG, JPG, WebP, BMP, GIF).`));
      i.src = src;
    });
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) throw new Error(`"${file.name}" is empty.`);
    const k = Math.min(1, MAX_IMAGE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpeg = /jpe?g/.test(file.type) || /\.jpe?g$/i.test(file.name);
    return { url: canvas.toDataURL(jpeg ? 'image/jpeg' : 'image/png', 0.92), aspect: w / h };
  } finally {
    URL.revokeObjectURL(src);
  }
}

function viewportRect() {
  return runtime.viewport!.renderer.domElement.getBoundingClientRect();
}

/** Converts the on-screen sticker state into resolution-independent layer data. */
function toStickerData(st: StickerState): StickerData {
  const r = viewportRect();
  const hh = r.height / 2;
  const cam = runtime.viewport!.camera;
  const t = runtime.viewport!.controls.target;
  return {
    image: st.url,
    name: st.name,
    aspect: st.aspect,
    u: (st.cx - r.width / 2) / hh,
    v: (st.cy - r.height / 2) / hh,
    halfN: st.half / hh,
    angle: st.angle,
    opacity: st.opacity,
    flipX: st.flipX,
    view: { pos: [cam.position.x, cam.position.y, cam.position.z], target: [t.x, t.y, t.z], fov: cam.fov },
  };
}

function setLayerSticker(doc: ProjectDoc, layerId: string, data: StickerData): ProjectDoc {
  return produce(doc, (d) => {
    for (const ts of d.textureSets) {
      walkLayers(ts.layers as Layer[], (l) => {
        if (l.id === layerId && l.type === 'paint') l.sticker = data;
      });
    }
  });
}

/** Starts placing an image as a sticker centred at the given client position (defaults to the viewport centre). */
export async function startSticker(file: File, clientX?: number, clientY?: number) {
  const s = getState();
  const vp = runtime.viewport;
  const projector = runtime.sticker;
  if (!s.doc || !vp || !projector || !engine.model) {
    toast('Create or open a project before placing a sticker.', 'warning');
    return;
  }
  if (s.view.displayMode === 'uv2d') setState((st) => ({ view: { ...st.view, displayMode: 'material' } }));
  if (s.sticker) applySticker();

  const rect = viewportRect();
  const inside = clientX !== undefined && clientY !== undefined && clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  const cx = inside ? clientX! - rect.left : rect.width / 2;
  const cy = inside ? clientY! - rect.top : rect.height / 2;

  // Place the sticker on the texture set under the cursor (or the active one).
  const hit = inside ? vp.pick(clientX!, clientY!) : null;
  if (hit && hit.setId !== s.activeSetId) selectTextureSet(hit.setId);
  const set = activeSet();
  if (!set) return;

  let image: { url: string; aspect: number };
  try {
    image = await readStickerImage(file);
    await projector.loadImage(image.url);
  } catch (e) {
    toast((e as Error).message, 'error');
    return;
  }

  const name = file.name.replace(/\.[^.]+$/, '') || 'Sticker';
  const half = Math.min(rect.height * 0.18, (rect.width * 0.18) / Math.max(image.aspect, 0.2));
  const layer = makePaintLayer(uniqueLayerName(set, `Sticker ${name}`.slice(0, 48)));
  const sticker: StickerState = { name, url: image.url, aspect: image.aspect, cx, cy, half, angle: 0, opacity: 1, flipX: false, layerId: layer.id, setId: set.id, editing: false };
  layer.sticker = toStickerData(sticker);
  // Stickers always go on top of the stack so they are never hidden under other layers.
  setState({ activeLayerId: set.layers[0]?.id ?? null });
  insertLayer(layer, ADD_LABEL);
  session = { kind: 'new' };
  setState({ sticker, paintTarget: 'content' });
  setTool('paint');
}

/** Re-opens the placement of an applied sticker so it can be moved, resized or rotated again. */
export async function editSticker(layerId: string) {
  const s = getState();
  const vp = runtime.viewport;
  const projector = runtime.sticker;
  if (!s.doc || !vp || !projector) return;
  if (s.sticker) {
    if (s.sticker.layerId === layerId) return;
    applySticker();
  }
  const ts = s.doc.textureSets.find((t) => findLayer(t.layers, layerId));
  const layer = ts ? findLayer(ts.layers, layerId) : null;
  if (!ts || !layer || layer.type !== 'paint' || !layer.sticker) {
    toast('This layer is not a sticker.', 'info');
    return;
  }
  const d = layer.sticker;
  if (ts.id !== s.activeSetId) selectTextureSet(ts.id);
  setState({ activeLayerId: layerId, paintTarget: 'content' });
  if (s.view.displayMode === 'uv2d') setState((st) => ({ view: { ...st.view, displayMode: 'material' } }));

  // Return to the view the sticker was projected from, so it lines up exactly.
  setState((st) => ({ view: { ...st.view, fov: d.view.fov } }));
  vp.camera.fov = d.view.fov;
  vp.camera.updateProjectionMatrix();
  vp.camera.position.set(...d.view.pos);
  vp.controls.target.set(...d.view.target);
  vp.controls.update();

  try {
    await projector.loadImage(d.image);
  } catch (e) {
    toast((e as Error).message, 'error');
    return;
  }
  const key = engine.channelKey(layerId, 'baseColor');
  const size = engine.getResource(key)?.width ?? ts.resolution;
  session = { kind: 'edit', beforeDoc: getState().doc!, beforePixels: engine.readResource(key), size };
  const r = viewportRect();
  const hh = r.height / 2;
  setState({
    sticker: {
      name: d.name,
      url: d.image,
      aspect: d.aspect,
      cx: r.width / 2 + d.u * hh,
      cy: r.height / 2 + d.v * hh,
      half: d.halfN * hh,
      angle: d.angle,
      opacity: d.opacity,
      flipX: d.flipX,
      layerId,
      setId: ts.id,
      editing: true,
    },
  });
  setTool('paint');
}

export function updateSticker(patch: Partial<StickerState>) {
  setState((s) => (s.sticker ? { sticker: { ...s.sticker, ...patch } } : {}));
}

function endSticker() {
  runtime.sticker?.release();
  session = null;
  setState({ sticker: null });
}

/** Keeps the projected sticker in its layer and records its placement. */
export function applySticker() {
  const st = getState().sticker;
  const doc = getState().doc;
  if (!st || !doc) return;
  runtime.sticker?.flush();
  const data = toStickerData(st);
  const after = setLayerSticker(doc, st.layerId, data);
  const sess = session;
  endSticker();
  replaceDoc(after, true);
  if (sess?.kind === 'new') {
    history.amendLast(ADD_LABEL, after);
  } else if (sess?.kind === 'edit') {
    const key = engine.channelKey(st.layerId, 'baseColor');
    const afterPixels = engine.readResource(key);
    const { beforeDoc, beforePixels, size } = sess;
    const restore = (d: ProjectDoc, px: Uint8Array | null) => {
      replaceDoc(d, true);
      if (px) engine.setResourceData(key, size, px);
      engine.markAllDirty();
    };
    history.push({
      label: MOVE_LABEL,
      bytes: (beforePixels?.byteLength ?? 0) + (afterPixels?.byteLength ?? 0),
      docs: [beforeDoc, after],
      undo: () => restore(beforeDoc, beforePixels),
      redo: () => restore(after, afterPixels),
    });
  }
  engine.markAllDirty();
  const set = after.textureSets.find((t) => t.id === st.setId);
  const layer = set ? findLayer(set.layers, st.layerId) : null;
  if (layer && sess?.kind === 'new') {
    toast(`Sticker applied as layer "${layer.name}". To move it again, select the layer and press T (or Properties > Move Sticker).`, 'success', 6000);
  }
}

/** Discards the current placement: a new sticker is removed, a moved one returns to where it was. */
export function cancelSticker() {
  const st = getState().sticker;
  if (!st) return;
  const sess = session;
  endSticker();
  if (sess?.kind === 'edit') {
    if (sess.beforePixels) engine.setResourceData(engine.channelKey(st.layerId, 'baseColor'), sess.size, sess.beforePixels);
  } else if (history.undoLabel === ADD_LABEL) {
    history.undo();
    history.clearRedo();
  }
  engine.markAllDirty();
}

/** Ctrl+V with an image on the clipboard places it as a sticker. */
export function handlePaste(e: ClipboardEvent) {
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  const files = [...(e.clipboardData?.files ?? [])].filter(isImageFile);
  if (!files.length) return;
  e.preventDefault();
  void startSticker(files[0]);
}
