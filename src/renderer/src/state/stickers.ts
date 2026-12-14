// Image stickers: drop or paste an image onto the viewport, position it, and apply it as a new layer.
import { runtime } from '../engine/runtime';
import { history } from '../engine/History';
import { engine } from '../engine/Engine';
import { SUPPORTED_MODEL_EXT } from '../engine/model';
import { getState, setState, toast, insertLayer, makePaintLayer, uniqueLayerName, activeSet, type StickerState } from './store';
import { openProjectPath, selectTextureSet, setTool } from './actions';
import { findLayer } from '../core/types';

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'];
const STICKER_LABEL = 'Add Sticker';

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

  const rect = vp.renderer.domElement.getBoundingClientRect();
  const inside = clientX !== undefined && clientY !== undefined && clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  const cx = inside ? clientX! - rect.left : rect.width / 2;
  const cy = inside ? clientY! - rect.top : rect.height / 2;

  // Place the sticker on the texture set under the cursor (or the active one).
  const hit = inside ? vp.pick(clientX!, clientY!) : null;
  if (hit && hit.setId !== s.activeSetId) selectTextureSet(hit.setId);
  const set = activeSet();
  if (!set) return;

  const url = URL.createObjectURL(file);
  let aspect: number;
  try {
    aspect = await projector.loadImage(url);
  } catch (e) {
    URL.revokeObjectURL(url);
    toast((e as Error).message, 'error');
    return;
  }

  const name = file.name.replace(/\.[^.]+$/, '') || 'Sticker';
  const layer = makePaintLayer(uniqueLayerName(set, `Sticker ${name}`.slice(0, 48)));
  // Stickers always go on top of the stack so they are never hidden under other layers.
  setState({ activeLayerId: set.layers[0]?.id ?? null });
  insertLayer(layer, STICKER_LABEL);
  const half = Math.min(rect.height * 0.18, (rect.width * 0.18) / Math.max(aspect, 0.2));
  const sticker: StickerState = { name, url, aspect, cx, cy, half, angle: 0, opacity: 1, flipX: false, layerId: layer.id, setId: set.id };
  setState({ sticker, paintTarget: 'content' });
  setTool('paint');
}

export function updateSticker(patch: Partial<StickerState>) {
  setState((s) => (s.sticker ? { sticker: { ...s.sticker, ...patch } } : {}));
}

function endSticker() {
  const st = getState().sticker;
  if (st) URL.revokeObjectURL(st.url);
  runtime.sticker?.release();
  setState({ sticker: null });
}

/** Keeps the projected sticker in its layer. */
export function applySticker() {
  const st = getState().sticker;
  if (!st) return;
  runtime.sticker?.flush();
  const set = getState().doc?.textureSets.find((t) => t.id === st.setId);
  const layer = set ? findLayer(set.layers, st.layerId) : null;
  endSticker();
  setState({ dirty: true });
  engine.markAllDirty();
  if (layer) toast(`Sticker applied as layer "${layer.name}". Use the eraser, a mask or the layer opacity to refine it.`, 'success', 5000);
}

/** Removes the sticker and its layer. */
export function cancelSticker() {
  const st = getState().sticker;
  if (!st) return;
  endSticker();
  if (history.undoLabel === STICKER_LABEL) {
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
