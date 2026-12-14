// Menu definitions and keyboard shortcuts.
import { createElement } from 'react';
import type { MenuItem } from './controls';
import * as A from '../state/actions';
import { getState, setState, activeLayer, toast, PANEL_TITLES, DEFAULT_LAYOUT, type PanelId, type DockId } from '../state/store';
import { runtime } from '../engine/runtime';
import { history } from '../engine/History';
import type { DisplayMode, ToolId } from '../core/types';
import { PRIMITIVES } from '../engine/model';
import { applySticker, cancelSticker, editSticker, startSticker } from '../state/stickers';

/** Lets the user pick an image file and starts placing it as a sticker. */
async function placeStickerFromFile() {
  const files = await window.api.openFile({ title: 'Place Image as Sticker', filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }] });
  if (!files?.length) return;
  const bytes = await window.api.readFile(files[0]);
  const name = files[0].split(/[\\/]/).pop() ?? 'sticker.png';
  await startSticker(new File([bytes as BlobPart], name, { type: /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.webp$/i.test(name) ? 'image/webp' : 'image/png' }));
}

const api = () => window.api;

export const DISPLAY_MODES: { id: DisplayMode; label: string; key: string }[] = [
  { id: 'material', label: 'Material (PBR)', key: 'F1' },
  { id: 'baseColor', label: 'Base Color', key: 'F2' },
  { id: 'roughness', label: 'Roughness', key: 'F3' },
  { id: 'metallic', label: 'Metallic', key: 'F4' },
  { id: 'normal', label: 'Normal', key: 'F5' },
  { id: 'height', label: 'Height', key: 'F6' },
  { id: 'ao', label: 'Ambient Occlusion', key: 'F7' },
  { id: 'mask', label: 'Active Layer Mask', key: 'F8' },
  { id: 'uv2d', label: '2D UV View', key: 'F9' },
];

export function setDisplay(mode: DisplayMode) {
  setState((s) => ({ view: { ...s.view, displayMode: mode } }));
}

function toggleView(key: 'showGrid' | 'wireframe') {
  setState((s) => ({ view: { ...s.view, [key]: !s.view[key] } }));
}

export function togglePanel(id: PanelId) {
  setState((s) => {
    const layout = JSON.parse(JSON.stringify(s.layout)) as typeof s.layout;
    const dockOf = (Object.keys(layout.docks) as DockId[]).find((d) => layout.docks[d].panels.includes(id));
    if (dockOf) {
      const d = layout.docks[dockOf];
      d.panels = d.panels.filter((p) => p !== id);
      if (d.active === id) d.active = d.panels[0] ?? null;
    } else {
      const home = (Object.keys(DEFAULT_LAYOUT.docks) as DockId[]).find((d) => DEFAULT_LAYOUT.docks[d].panels.includes(id)) ?? 'left';
      layout.docks[home].panels.push(id);
      layout.docks[home].active = id;
      if (home === 'left') layout.leftVisible = true;
      if (home === 'bottom') layout.bottomVisible = true;
      if (home === 'rightTop' || home === 'rightBottom') layout.rightVisible = true;
    }
    return { layout };
  });
}

function panelVisible(id: PanelId) {
  const l = getState().layout;
  return (Object.keys(l.docks) as DockId[]).some((d) => l.docks[d].panels.includes(id));
}

export function buildMenus(): { label: string; items: MenuItem[] }[] {
  const s = getState();
  const layer = activeLayer();
  const hasDoc = !!s.doc;
  return [
    {
      label: 'File',
      items: [
        { label: 'New Project…', shortcut: 'Ctrl+N', action: () => setState({ dialog: 'new', dialogPayload: null }) },
        { label: 'Open Project…', shortcut: 'Ctrl+O', action: () => void A.openProjectDialog() },
        {
          label: 'Open Recent',
          submenu: s.recent.length
            ? [
                ...s.recent.map((p) => ({ label: p.split(/[\\/]/).pop()!, shortcut: p.length > 48 ? '…' + p.slice(-46) : p, action: () => void A.openProjectPath(p) })),
                { separator: true },
                { label: 'Clear Recent Projects', action: () => void api().clearRecent().then((r) => setState({ recent: r })) },
              ]
            : [{ label: 'No recent projects', disabled: true }],
        },
        { separator: true },
        { label: 'Save', shortcut: 'Ctrl+S', disabled: !hasDoc, action: () => void A.saveProject(false) },
        { label: 'Save As…', shortcut: 'Ctrl+Shift+S', disabled: !hasDoc, action: () => void A.saveProject(true) },
        { label: 'Save Autosave Now', disabled: !hasDoc, action: () => void A.autosave(true) },
        { separator: true },
        { label: 'Import Model as New Project…', shortcut: 'Ctrl+I', action: () => void A.importModelDialog() },
        { label: 'Reimport Mesh (keep layers)…', disabled: !hasDoc, action: () => void A.reimportMesh() },
        { label: 'Import HDR Environment…', action: () => void A.importEnvironment() },
        { label: 'Place Image as Sticker…', disabled: !hasDoc, action: () => void placeStickerFromFile() },
        { separator: true },
        { label: 'Export Textures…', shortcut: 'Ctrl+Shift+E', disabled: !hasDoc, action: () => setState({ dialog: 'export' }) },
        { label: 'Save Viewport Screenshot…', disabled: !hasDoc, action: () => void A.saveScreenshot() },
        { separator: true },
        { label: 'Import Settings…', action: () => void A.importSettings() },
        { label: 'Export Settings…', action: () => void A.exportSettings() },
        { label: 'Preferences…', shortcut: 'Ctrl+,', action: () => setState({ dialog: 'prefs' }) },
        { separator: true },
        { label: 'Exit', shortcut: 'Alt+F4', action: () => void api().windowControl('quit') },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: history.undoLabel ? `Undo ${history.undoLabel}` : 'Undo', shortcut: 'Ctrl+Z', disabled: !history.canUndo, action: A.undo },
        { label: history.redoLabel ? `Redo ${history.redoLabel}` : 'Redo', shortcut: 'Ctrl+Y', disabled: !history.canRedo, action: A.redo },
        { separator: true },
        { label: 'Clear Layer / Mask', disabled: !layer, action: () => layer && A.clearLayer(layer.id) },
        { label: 'Clear Undo History', disabled: !history.canUndo && !history.canRedo, action: () => history.clear() },
        { separator: true },
        { header: 'Tools' },
        ...(['paint', 'erase', 'fill', 'picker'] as ToolId[]).map((t) => ({
          label: { paint: 'Paint Brush', erase: 'Eraser', fill: 'Fill (Polygon / UV Island)', picker: 'Color Picker' }[t],
          shortcut: { paint: 'B', erase: 'E', fill: 'G', picker: 'I' }[t],
          checked: s.tool === t,
          action: () => A.setTool(t),
        })),
      ],
    },
    {
      label: 'Layer',
      items: [
        { label: 'New Paint Layer', shortcut: 'Ctrl+Shift+N', disabled: !hasDoc, action: A.addPaintLayer },
        { label: 'New Fill Layer (selected material)', shortcut: 'Ctrl+Shift+F', disabled: !hasDoc, action: () => A.addFillLayer() },
        { label: 'New Folder', disabled: !hasDoc, action: A.addFolder },
        { separator: true },
        { label: 'Duplicate Layer', shortcut: 'Ctrl+J', disabled: !layer, action: () => layer && A.duplicateLayer(layer.id) },
        { label: 'Delete Layer', shortcut: 'Del', disabled: !layer, action: () => layer && A.deleteLayer(layer.id) },
        { label: 'Group into Folder', shortcut: 'Ctrl+G', disabled: !layer, action: () => layer && A.groupIntoFolder(layer.id) },
        { label: 'Move Up', shortcut: 'Ctrl+]', disabled: !layer, action: () => layer && A.moveLayerStep(layer.id, -1) },
        { label: 'Move Down', shortcut: 'Ctrl+[', disabled: !layer, action: () => layer && A.moveLayerStep(layer.id, 1) },
        { separator: true },
        { label: 'Add White Mask', disabled: !layer || !!layer.mask, action: () => layer && A.addMask(layer.id, 'white') },
        { label: 'Add Black Mask', disabled: !layer || !!layer.mask, action: () => layer && A.addMask(layer.id, 'black') },
        { label: 'Add Mask from Ambient Occlusion', disabled: !layer || !!layer.mask, action: () => layer && A.addMask(layer.id, 'ao') },
        { label: 'Invert Mask', disabled: !layer?.mask, action: () => layer && A.invertMaskPixels(layer.id) },
        { label: 'Remove Mask', disabled: !layer?.mask, action: () => layer && A.removeMask(layer.id) },
        { label: 'Move / Resize Sticker', shortcut: 'T', disabled: !(layer?.type === 'paint' && layer.sticker), action: () => layer && void editSticker(layer.id) },
        { label: 'Paint on Mask', shortcut: 'M', checked: s.paintTarget === 'mask', disabled: !layer?.mask, action: () => setState({ paintTarget: s.paintTarget === 'mask' ? 'content' : 'mask' }) },
      ],
    },
    {
      label: 'Material',
      items: [
        { label: 'Apply Selected Material as Fill Layer', disabled: !hasDoc, action: () => A.addFillLayer() },
        { label: 'New Custom Material…', action: () => A.newCustomMaterial() },
        { label: 'Import Materials…', action: () => void A.importMaterials() },
        { separator: true },
        { label: 'Bake Ambient Occlusion', disabled: !hasDoc, action: () => void A.bakeAOActive() },
      ],
    },
    {
      label: 'View',
      items: [
        ...DISPLAY_MODES.map((m) => ({ label: m.label, shortcut: m.key, checked: s.view.displayMode === m.id, action: () => setDisplay(m.id) })),
        { separator: true },
        { label: 'Show Grid', checked: s.view.showGrid, action: () => toggleView('showGrid') },
        { label: 'Show Wireframe', shortcut: 'W', checked: s.view.wireframe, action: () => toggleView('wireframe') },
        { separator: true },
        { label: 'Frame Model', shortcut: 'F', action: () => runtime.viewport?.frame() },
        { label: 'Reset Camera', shortcut: 'Home', action: () => runtime.viewport?.resetCamera() },
        {
          label: 'Camera Views',
          submenu: (['front', 'back', 'left', 'right', 'top', 'bottom'] as const).map((v) => ({ label: v[0].toUpperCase() + v.slice(1), action: () => runtime.viewport?.setCameraView(v) })),
        },
        { separator: true },
        { label: 'Toggle Full Screen', shortcut: 'F11', action: () => void api().windowControl('fullscreen') },
      ],
    },
    {
      label: 'Window',
      items: [
        ...(Object.keys(PANEL_TITLES) as PanelId[]).map((p) => ({ label: PANEL_TITLES[p], checked: panelVisible(p), action: () => togglePanel(p) })),
        { separator: true },
        { label: 'Left Sidebar', checked: s.layout.leftVisible, shortcut: 'Ctrl+1', action: () => setState((st) => ({ layout: { ...st.layout, leftVisible: !st.layout.leftVisible } })) },
        { label: 'Right Sidebar', checked: s.layout.rightVisible, shortcut: 'Ctrl+2', action: () => setState((st) => ({ layout: { ...st.layout, rightVisible: !st.layout.rightVisible } })) },
        { label: 'Bottom Panel', checked: s.layout.bottomVisible, shortcut: 'Ctrl+3', action: () => setState((st) => ({ layout: { ...st.layout, bottomVisible: !st.layout.bottomVisible } })) },
        { separator: true },
        { label: 'Reset Workspace Layout', action: A.resetLayout },
        { label: 'Toggle Developer Tools', shortcut: 'Ctrl+Shift+I', action: () => void api().windowControl('devtools') },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'Welcome Screen', action: () => setState({ dialog: 'start' }) },
        s.update?.status === 'downloaded'
          ? { label: `Restart & Install Update ${s.update.version}`, action: () => void A.installUpdate() }
          : { label: s.update?.status === 'downloading' ? `Downloading Update ${s.update.version ?? ''}…` : 'Check for Updates…', disabled: s.update?.status === 'downloading' || s.update?.status === 'checking', action: () => void A.checkForUpdates() },
        { label: 'Keyboard Shortcuts', shortcut: 'F12', action: () => setState({ dialog: 'shortcuts' }) },
        { label: 'Open Log Folder', action: () => void api().paths().then((p) => api().showItemInFolder(p.logs + '\\substantia.log')) },
        { separator: true },
        { label: 'About Substantia', action: () => setState({ dialog: 'about' }) },
      ],
    },
  ];
}

export const SHORTCUTS: [string, string][] = [
  ['New / Open / Save project', 'Ctrl+N / Ctrl+O / Ctrl+S'],
  ['Save As', 'Ctrl+Shift+S'],
  ['Import model', 'Ctrl+I'],
  ['Export textures', 'Ctrl+Shift+E'],
  ['Undo / Redo', 'Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z)'],
  ['Paint / Eraser / Fill / Picker', 'B / E / G / I'],
  ['Brush size smaller / larger', '[ / ]'],
  ['Brush hardness lower / higher', 'Shift+[ / Shift+]'],
  ['Brush opacity', '1 … 0 (10% … 100%)'],
  ['Straight line from last stroke', 'Shift+Click'],
  ['Place image as sticker', 'Drag & drop an image, or Ctrl+V'],
  ['Sticker: apply / cancel', 'Enter / Esc'],
  ['Move a placed sticker (sticker layer selected)', 'T'],
  ['Toggle paint on mask', 'M'],
  ['Orbit camera', 'Right drag or Alt+Left drag'],
  ['Pan camera', 'Middle drag'],
  ['Zoom', 'Mouse wheel'],
  ['Rotate environment light', 'Shift+Right drag'],
  ['Frame model / Reset camera', 'F / Home'],
  ['Display modes', 'F1 … F9'],
  ['Wireframe', 'W'],
  ['New paint layer / fill layer', 'Ctrl+Shift+N / Ctrl+Shift+F'],
  ['Duplicate / Delete layer', 'Ctrl+J / Delete'],
  ['Group into folder', 'Ctrl+G'],
  ['Move layer up / down', 'Ctrl+] / Ctrl+['],
  ['Toggle sidebars', 'Ctrl+1 / Ctrl+2 / Ctrl+3'],
  ['Full screen', 'F11'],
];

/** Global keyboard handling. */
export function handleKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  const s = getState();
  if (s.busy) return;
  // While placing a sticker only Enter (apply) and Escape (cancel) are active, plus camera framing.
  if (s.sticker) {
    if (e.key === 'Enter') return void (e.preventDefault(), applySticker());
    if (e.key === 'Escape') return void (e.preventDefault(), cancelSticker());
    if (e.key.toLowerCase() === 'f' && !e.ctrlKey) return void (e.preventDefault(), runtime.viewport?.frame());
    return;
  }
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  const layer = activeLayer();
  const run = (fn: () => void) => {
    e.preventDefault();
    fn();
  };
  if (ctrl) {
    if (k === 'n' && e.shiftKey) return run(A.addPaintLayer);
    if (k === 'f' && e.shiftKey) return run(() => A.addFillLayer());
    if (k === 'n') return run(() => setState({ dialog: 'new', dialogPayload: null }));
    if (k === 'o') return run(() => void A.openProjectDialog());
    if (k === 's') return run(() => void A.saveProject(e.shiftKey));
    if (k === 'i' && e.shiftKey) return run(() => void api().windowControl('devtools'));
    if (k === 'i') return run(() => void A.importModelDialog());
    if (k === 'e' && e.shiftKey) return run(() => s.doc && setState({ dialog: 'export' }));
    if (k === 'z' && e.shiftKey) return run(A.redo);
    if (k === 'z') return run(A.undo);
    if (k === 'y') return run(A.redo);
    if (k === 'j' && layer) return run(() => A.duplicateLayer(layer.id));
    if (k === 'g' && layer) return run(() => A.groupIntoFolder(layer.id));
    if (k === ']' && layer) return run(() => A.moveLayerStep(layer.id, -1));
    if (k === '[' && layer) return run(() => A.moveLayerStep(layer.id, 1));
    if (k === ',') return run(() => setState({ dialog: 'prefs' }));
    if (k === '1') return run(() => setState((st) => ({ layout: { ...st.layout, leftVisible: !st.layout.leftVisible } })));
    if (k === '2') return run(() => setState((st) => ({ layout: { ...st.layout, rightVisible: !st.layout.rightVisible } })));
    if (k === '3') return run(() => setState((st) => ({ layout: { ...st.layout, bottomVisible: !st.layout.bottomVisible } })));
    return;
  }
  if (e.altKey) return;
  const fkey = DISPLAY_MODES.find((m) => m.key.toLowerCase() === k);
  if (fkey) return run(() => setDisplay(fkey.id));
  switch (k) {
    case 'b': return run(() => A.setTool('paint'));
    case 'e': return run(() => A.setTool('erase'));
    case 'g': return run(() => A.setTool('fill'));
    case 'i': return run(() => A.setTool('picker'));
    case 'f': return run(() => runtime.viewport?.frame());
    case 'home': return run(() => runtime.viewport?.resetCamera());
    case 'w': return run(() => toggleView('wireframe'));
    case 'm': return run(() => layer?.mask && setState({ paintTarget: s.paintTarget === 'mask' ? 'content' : 'mask' }));
    case 't': return run(() => {
      if (layer?.type === 'paint' && layer.sticker) void editSticker(layer.id);
      else toast('Select a sticker layer to move it (stickers are created by dropping an image on the model).', 'info');
    });
    case 'f11': return run(() => void api().windowControl('fullscreen'));
    case 'f12': return run(() => setState({ dialog: 'shortcuts' }));
    case 'delete': return run(() => layer && A.deleteLayer(layer.id));
    case '[':
    case '{':
      if (e.shiftKey) return run(() => setState((st) => ({ brush: { ...st.brush, hardness: Math.max(0, +(st.brush.hardness - 0.1).toFixed(2)) } })));
      return run(() => setState((st) => ({ brush: { ...st.brush, size: Math.max(1, Math.round(st.brush.size / 1.15)) } })));
    case ']':
    case '}':
      if (e.shiftKey) return run(() => setState((st) => ({ brush: { ...st.brush, hardness: Math.min(1, +(st.brush.hardness + 0.1).toFixed(2)) } })));
      return run(() => setState((st) => ({ brush: { ...st.brush, size: Math.min(1000, Math.round(st.brush.size * 1.15) + 1) } })));
  }
  if (/^[0-9]$/.test(k)) {
    const v = k === '0' ? 1 : Number(k) / 10;
    return run(() => setState((st) => ({ brush: { ...st.brush, opacity: v } })));
  }
}

export const primitiveIcon = (id: string) => createElement('span', null, PRIMITIVES.find((p) => p.id === id)?.label ?? id);
