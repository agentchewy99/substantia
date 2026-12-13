// Application actions: projects, models, layers, masks, materials, export and settings.
import { produce, type Draft } from 'immer';
import { engine } from '../engine/Engine';
import { history } from '../engine/History';
import { runtime } from '../engine/runtime';
import { createPrimitive, loadModelBundle, type ModelData, SUPPORTED_MODEL_EXT } from '../engine/model';
import { serializeProject, parseProject } from '../project/ProjectIO';
import { exportTextures, type ExportOptions } from '../engine/Exporter';
import { createRT } from '../engine/gpu';
import { BUILTIN_MATERIALS, cloneMaterial, defaultCustomMaterial, sanitizeMaterial } from '../core/materials';
import { materialById } from '../core/library';
import {
  CHANNELS,
  locateLayer,
  newId,
  walkLayers,
  findLayer,
  type BrushSettings,
  type Layer,
  type MaterialDef,
  type ModelSourceInfo,
  type PrimitiveId,
  type ProjectDoc,
  type TextureSetDoc,
  type ToolId,
} from '../core/types';
import type { ModelBundle, AutosaveInfo, UpdateState } from '../../../shared/api';
import {
  DEFAULT_BRUSH,
  DEFAULT_LAYOUT,
  DEFAULT_PAINT,
  DEFAULT_PREFS,
  DEFAULT_VIEW,
  activeLayer,
  activeSet,
  commit,
  getState,
  insertLayer,
  makeFillLayer,
  makeFolder,
  makePaintLayer,
  replaceDoc,
  setBusy,
  setLayerProps,
  setState,
  toast,
  uniqueLayerName,
  useStore,
  type BrushPreset,
  type Layout,
  type Prefs,
} from './store';

const api = () => window.api;
let modelBundle: ModelBundle | null = null;
let appVersion = '1.0.0';
let autosaveTimer: number | null = null;
let autosaving = false;

const PROJECT_FILTER = [{ name: 'Substantia Project', extensions: ['sproj'] }];
const MODEL_FILTER = [
  { name: '3D Models (OBJ, FBX, glTF, GLB)', extensions: SUPPORTED_MODEL_EXT },
  { name: 'All Files', extensions: ['*'] },
];
const IMAGE_FILTER = [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }];

function errMsg(e: unknown) {
  return (e as Error)?.message ?? String(e);
}

export async function showError(title: string, e: unknown) {
  const msg = errMsg(e);
  console.error(title, e);
  void api().logError(`${title}: ${msg}`);
  await api().messageBox({ type: 'error', title: 'Substantia', message: title, detail: msg });
}

function baseName(p: string) {
  return p.split(/[\\/]/).pop() ?? p;
}

export function bytesToDataURL(bytes: Uint8Array, mime: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(new Blob([bytes as BlobPart], { type: mime }));
  });
}

function mimeFor(path: string) {
  const ext = path.toLowerCase().split('.').pop();
  return ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : ext === 'bmp' ? 'image/bmp' : 'image/png';
}

export async function pickImageDataURL(title = 'Choose Image'): Promise<string | null> {
  const files = await api().openFile({ title, filters: IMAGE_FILTER });
  if (!files?.length) return null;
  try {
    const bytes = await api().readFile(files[0]);
    const url = await bytesToDataURL(bytes, mimeFor(files[0]));
    // Validate decodability
    await new Promise<void>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('The image could not be decoded.'));
      img.src = url;
    });
    return url;
  } catch (e) {
    await showError('Could not load image', e);
    return null;
  }
}

// =================================================================================================
// Startup, settings
// =================================================================================================
interface PersistedSettings {
  prefs?: Partial<Prefs>;
  layout?: Layout;
  brush?: Partial<BrushSettings>;
  paint?: typeof DEFAULT_PAINT;
  view?: Partial<typeof DEFAULT_VIEW>;
  customMaterials?: MaterialDef[];
  brushPresets?: BrushPreset[];
}

function validLayout(l: unknown): l is Layout {
  const x = l as Layout;
  return !!x && typeof x === 'object' && !!x.docks && ['left', 'rightTop', 'rightBottom', 'bottom'].every((k) => Array.isArray(x.docks[k as keyof Layout['docks']]?.panels));
}

function applySettings(s: PersistedSettings) {
  const st = getState();
  const custom = Array.isArray(s.customMaterials)
    ? s.customMaterials.map((m) => {
        try {
          return sanitizeMaterial(m, typeof m.id === 'string' ? m.id : newId('mat.'));
        } catch {
          return null;
        }
      }).filter((m): m is MaterialDef => !!m)
    : st.customMaterials;
  setState({
    prefs: { ...DEFAULT_PREFS, ...(s.prefs ?? {}) },
    layout: validLayout(s.layout) ? s.layout : JSON.parse(JSON.stringify(DEFAULT_LAYOUT)),
    brush: { ...DEFAULT_BRUSH, ...(s.brush ?? {}) },
    paint: s.paint && Array.isArray(s.paint.color) ? { ...DEFAULT_PAINT, ...s.paint, enabled: { ...DEFAULT_PAINT.enabled, ...(s.paint.enabled ?? {}) } } : st.paint,
    view: { ...DEFAULT_VIEW, ...(s.view ?? {}), displayMode: 'material' },
    customMaterials: custom,
    brushPresets: Array.isArray(s.brushPresets) ? s.brushPresets.filter((p) => p && p.brush && p.name) : [],
  });
  history.maxSteps = getState().prefs.undoSteps;
}

function collectSettings(): PersistedSettings {
  const s = getState();
  return { prefs: s.prefs, layout: s.layout, brush: s.brush, paint: s.paint, view: s.view, customMaterials: s.customMaterials, brushPresets: s.brushPresets };
}

let settingsTimer: number | null = null;
function persistSettingsSoon() {
  if (settingsTimer) clearTimeout(settingsTimer);
  settingsTimer = window.setTimeout(() => {
    void api().setSettings(collectSettings() as Record<string, unknown>);
  }, 800);
}

export async function initApp() {
  try {
    appVersion = await api().appVersion();
  } catch {
    /* ignore */
  }
  try {
    applySettings((await api().getSettings()) as PersistedSettings);
  } catch (e) {
    console.warn('settings', e);
  }
  setState({ recent: await api().getRecent().catch(() => []) });

  // persist settings on change
  useStore.subscribe((s, prev) => {
    if (s.prefs !== prev.prefs || s.layout !== prev.layout || s.brush !== prev.brush || s.paint !== prev.paint || s.view !== prev.view || s.customMaterials !== prev.customMaterials || s.brushPresets !== prev.brushPresets) {
      persistSettingsSoon();
    }
    if (s.prefs.undoSteps !== prev.prefs.undoSteps) history.maxSteps = s.prefs.undoSteps;
    if (s.prefs.autosaveMinutes !== prev.prefs.autosaveMinutes) restartAutosave();
    if (s.doc?.name !== prev.doc?.name || s.dirty !== prev.dirty || s.projectPath !== prev.projectPath) updateTitle();
  });

  api().onRequestClose(() => void requestQuit());
  api().onUpdaterState(onUpdateState);
  void api().updaterGet().then((u) => setState({ update: u }));
  api().onOpenFile((p) => void openProjectPath(p));
  restartAutosave();
  updateTitle();

  window.addEventListener('error', (e) => void api().logError(`window.error: ${e.message}`));
  window.addEventListener('unhandledrejection', (e) => void api().logError(`unhandledrejection: ${String(e.reason)}`));

  // Crash recovery, file association, or start screen
  const recovery = await api().recoveryCandidates().catch(() => [] as AutosaveInfo[]);
  const pending = await api().pendingOpenFile().catch(() => null);
  if (recovery.length) {
    setState({ dialog: 'recovery', dialogPayload: recovery });
  } else if (pending) {
    await openProjectPath(pending);
  } else {
    // Start with a sample project so the viewport is immediately usable.
    await newProject({ name: 'Untitled', source: { kind: 'primitive', primitive: 'sphere' }, resolution: getState().prefs.defaultResolution, normalFormat: 'opengl', autoUnwrap: false, template: 'paint' }, true);
    if (getState().prefs.showStartScreen) setState({ dialog: 'start' });
  }
}

function updateTitle() {
  const s = getState();
  const name = s.doc ? s.doc.name : 'No Project';
  void api().setTitle(`${name}${s.dirty ? ' *' : ''} - Substantia`);
}

export function restartAutosave() {
  if (autosaveTimer) clearInterval(autosaveTimer);
  const min = getState().prefs.autosaveMinutes;
  if (min > 0) autosaveTimer = window.setInterval(() => void autosave(), min * 60 * 1000);
}

export async function autosave(force = false) {
  const s = getState();
  if (!s.doc || !s.modelInfo || autosaving || s.busy || runtime.painter?.painting) return;
  if (!s.dirty && !force) return;
  autosaving = true;
  try {
    const data = await serializeProject(s.doc, s.modelInfo, modelBundle, s.view, appVersion);
    await api().autosaveWrite(s.doc.id, data, { projectName: s.doc.name, projectPath: s.projectPath });
    setState({ cursorInfo: `Autosaved at ${new Date().toLocaleTimeString()}` });
  } catch (e) {
    console.error('autosave', e);
    void api().logError(`autosave failed: ${errMsg(e)}`);
  } finally {
    autosaving = false;
  }
}

// -------------------------------------------------------------------------------------------------
// Updates
// -------------------------------------------------------------------------------------------------
function onUpdateState(u: UpdateState) {
  const prev = getState().update;
  setState({ update: u });
  if (u.status === 'downloading' && prev?.status !== 'downloading' && u.version) {
    toast(`Substantia ${u.version} is available and is being downloaded in the background.`, 'info', 5000);
  }
  if (!u.manual) return;
  if (u.status === 'not-available' && prev?.status === 'checking') toast(`You're up to date (version ${u.currentVersion}).`, 'success');
  if (u.status === 'error' && prev?.status !== 'error') toast(`Update check failed: ${u.message ?? 'unknown error'}`, 'error');
}

export async function checkForUpdates() {
  const u = await api().updaterCheck();
  setState({ update: u });
  if (u.status === 'disabled') toast(u.message ?? 'Updates are not available in this build.', 'info');
  if (u.status === 'downloaded') toast(`Version ${u.version} is downloaded and ready to install.`, 'info');
}

/** Saves/discards the open project as the user chooses, then installs the downloaded update and restarts. */
export async function installUpdate() {
  if (getState().update?.status !== 'downloaded') return;
  if (!(await confirmDiscard())) return;
  const id = getState().doc?.id;
  if (id) await api().autosaveRemove(id).catch(() => undefined);
  setBusy('Installing update and restarting…');
  await api().updaterInstall();
}

export async function requestQuit() {
  if (!(await confirmDiscard())) return;
  const id = getState().doc?.id;
  if (id) await api().autosaveRemove(id).catch(() => undefined);
  await api().confirmClose();
}

/** Asks to save unsaved changes. Returns false when the user cancels. */
export async function confirmDiscard(): Promise<boolean> {
  const s = getState();
  if (!s.doc || !s.dirty) return true;
  const r = await api().messageBox({
    type: 'question',
    message: `Save changes to "${s.doc.name}" before closing it?`,
    detail: 'Your changes will be lost if you don’t save them.',
    buttons: ['Save', 'Don’t Save', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
  });
  if (r === 2) return false;
  if (r === 0) return saveProject(false);
  await api().autosaveRemove(s.doc.id).catch(() => undefined);
  return true;
}

// =================================================================================================
// Projects
// =================================================================================================
export interface NewProjectOptions {
  name: string;
  source: { kind: 'primitive'; primitive: PrimitiveId } | { kind: 'file'; path: string };
  resolution: number;
  normalFormat: 'opengl' | 'directx';
  autoUnwrap: boolean;
  template: 'paint' | 'fill' | 'empty';
}

function installProject(
  doc: ProjectDoc,
  model: ModelData,
  info: ModelSourceInfo,
  bundle: ModelBundle | null,
  path: string | null,
  textures?: Map<string, { size: number; rgba: Uint8Array }>,
  ao?: Map<string, { size: number; rgba: Uint8Array }>,
  dirty = false,
) {
  history.clear();
  engine.model = null;
  engine.disposeAllResources();
  modelBundle = bundle;
  replaceDoc(doc, dirty);
  const firstSet = doc.textureSets[0];
  setState({
    modelInfo: info,
    modelStats: { triangles: model.triangles, unwrapped: model.unwrappedSets },
    projectPath: path,
    activeSetId: firstSet.id,
    activeLayerId: firstSet.layers[0]?.id ?? null,
    paintTarget: 'content',
    aoBaked: {},
  });
  engine.setModel(model);
  if (textures) for (const [key, t] of textures) engine.setResourceData(key, t.size, t.rgba);
  if (ao) {
    for (const [setId, a] of ao) {
      const set = engine.sets.get(setId);
      if (!set) continue;
      set.ao = createRT(a.size, { mip: true });
      // Upload into a plain texture and copy with a render pass so the mip chain is regenerated.
      const tmp = createRT(a.size);
      engine.gpu.write(tmp, a.rgba);
      engine.gpu.copy(tmp.texture, set.ao);
      tmp.dispose();
      set.bindOutputs();
      setState((s) => ({ aoBaked: { ...s.aoBaked, [setId]: true } }));
    }
  }
  engine.markAllDirty();
  runtime.viewport?.rebuildUVLines();
  runtime.viewport?.frame();
  runtime.viewport?.applyDisplayMode();
  const firstGpuSet = engine.sets.get(firstSet.id);
  if (firstGpuSet) void runtime.painter?.warmUp(firstGpuSet);
}

async function loadModelFromSource(source: NewProjectOptions['source'], autoUnwrap: boolean): Promise<{ model: ModelData; info: ModelSourceInfo; bundle: ModelBundle | null }> {
  if (source.kind === 'primitive') {
    const model = createPrimitive(source.primitive);
    return { model, info: { kind: 'primitive', primitive: source.primitive, name: model.name, autoUnwrap: false }, bundle: null };
  }
  const bundle = await api().readModelBundle(source.path);
  const model = await loadModelBundle(bundle, autoUnwrap);
  return { model, info: { kind: 'file', name: bundle.name, autoUnwrap }, bundle };
}

function defaultLayers(template: NewProjectOptions['template']): Layer[] {
  if (template === 'empty') return [];
  if (template === 'fill') {
    const base = makeFillLayer('Base Material', BUILTIN_MATERIALS.find((m) => m.id === 'builtin.plastic.matte')!);
    return [makePaintLayer('Layer 1'), base];
  }
  return [makePaintLayer('Layer 1')];
}

export async function newProject(opts: NewProjectOptions, skipConfirm = false): Promise<boolean> {
  if (!skipConfirm && !(await confirmDiscard())) return false;
  setBusy('Loading model…');
  try {
    await new Promise((r) => setTimeout(r, 20));
    const { model, info, bundle } = await loadModelFromSource(opts.source, opts.autoUnwrap);
    if (model.unwrappedSets.length && opts.source.kind === 'file') {
      toast(`Generated UVs automatically for: ${model.unwrappedSets.join(', ')}`, 'info', 6000);
    }
    const doc: ProjectDoc = {
      id: newId('P'),
      name: opts.name.trim() || model.name || 'Untitled',
      created: Date.now(),
      normalFormat: opts.normalFormat,
      textureSets: model.setNames.map((n) => ({ id: newId('T'), name: n, resolution: opts.resolution, layers: defaultLayers(opts.template) })),
    };
    installProject(doc, model, info, bundle, null);
    if (opts.source.kind === 'file') toast(`Imported ${info.name}: ${model.triangles.toLocaleString()} triangles, ${model.setNames.length} texture set(s).`, 'success');
    return true;
  } catch (e) {
    await showError('Could not create the project', e);
    return false;
  } finally {
    setBusy(null);
  }
}

export async function importModelDialog() {
  const files = await api().openFile({ title: 'Import 3D Model', filters: MODEL_FILTER });
  if (!files?.length) return;
  setState({ dialog: 'new', dialogPayload: { path: files[0] } });
}

export async function openProjectDialog() {
  const files = await api().openFile({ title: 'Open Project', filters: PROJECT_FILTER });
  if (files?.length) await openProjectPath(files[0]);
}

export async function openProjectPath(path: string, fromRecovery?: AutosaveInfo) {
  if (!fromRecovery && !(await confirmDiscard())) return;
  setBusy(fromRecovery ? 'Recovering project…' : 'Opening project…');
  try {
    if (!(await api().fileExists(path))) {
      await api().removeRecent(path).then((r) => setState({ recent: r }));
      throw new Error(`The file does not exist:\n${path}`);
    }
    const data = await api().readFile(path);
    await new Promise((r) => setTimeout(r, 10));
    const loaded = parseProject(data);
    const m = loaded.manifest;
    let model: ModelData;
    if (m.model.kind === 'primitive') model = createPrimitive(m.model.primitive ?? 'sphere');
    else model = await loadModelBundle(loaded.bundle!, m.model.autoUnwrap);
    const missing = m.doc.textureSets.filter((t) => !model.setNames.includes(t.name));
    if (missing.length) toast(`Texture sets without geometry: ${missing.map((t) => t.name).join(', ')}`, 'warning', 6000);
    const projectPath = fromRecovery ? fromRecovery.projectPath : path;
    installProject(m.doc, model, m.model, loaded.bundle, projectPath, loaded.textures, loaded.ao, !!fromRecovery);
    if (m.view) setState((s) => ({ view: { ...s.view, ...m.view, displayMode: 'material' } }));
    if (!fromRecovery) {
      setState({ recent: await api().addRecent(path) });
      toast(`Opened ${baseName(path)}`, 'success');
    } else {
      toast('Project recovered from autosave. Save it to keep the recovered work.', 'success', 6000);
    }
  } catch (e) {
    await showError(fromRecovery ? 'Could not recover the project' : 'Could not open the project', e);
  } finally {
    setBusy(null);
  }
}

export async function recoverAutosave(info: AutosaveInfo) {
  setState({ dialog: null });
  await openProjectPath(info.file, info);
}

export async function saveProject(saveAs = false): Promise<boolean> {
  const s = getState();
  if (!s.doc || !s.modelInfo) return false;
  let path = s.projectPath;
  if (saveAs || !path) {
    const docs = (await api().paths().catch(() => null))?.documents;
    path = await api().saveFile({
      title: 'Save Project',
      filters: PROJECT_FILTER,
      defaultPath: `${docs ? docs + '\\' : ''}${s.doc.name.replace(/[<>:"/\\|?*]/g, '_')}.sproj`,
    });
    if (!path) return false;
    if (!path.toLowerCase().endsWith('.sproj')) path += '.sproj';
  }
  setBusy('Saving project…', 0);
  try {
    const name = baseName(path).replace(/\.sproj$/i, '');
    let doc = s.doc;
    if (doc.name !== name) {
      doc = produce(doc, (d) => {
        d.name = name;
      });
      replaceDoc(doc, true);
    }
    const data = await serializeProject(doc, s.modelInfo, modelBundle, s.view, appVersion, (f) => setBusy('Saving project…', f));
    await api().writeFile(path, data);
    setState({ projectPath: path, dirty: false, recent: await api().addRecent(path) });
    await api().autosaveRemove(doc.id).catch(() => undefined);
    toast(`Saved ${baseName(path)} (${(data.byteLength / 1048576).toFixed(1)} MB)`, 'success');
    return true;
  } catch (e) {
    await showError('Could not save the project', e);
    return false;
  } finally {
    setBusy(null);
  }
}

export async function reimportMesh() {
  const s = getState();
  if (!s.doc) return;
  const files = await api().openFile({ title: 'Reimport Mesh (keeps layers of matching texture sets)', filters: MODEL_FILTER });
  if (!files?.length) return;
  setBusy('Reimporting mesh…');
  try {
    const bundle = await api().readModelBundle(files[0]);
    const model = await loadModelBundle(bundle, s.modelInfo?.autoUnwrap ?? false);
    const old = s.doc;
    const res = old.textureSets[0]?.resolution ?? s.prefs.defaultResolution;
    const sets: TextureSetDoc[] = model.setNames.map((n) => old.textureSets.find((t) => t.name === n) ?? { id: newId('T'), name: n, resolution: res, layers: [makePaintLayer('Layer 1')] });
    const dropped = old.textureSets.filter((t) => !model.setNames.includes(t.name));
    const doc = produce(old, (d) => {
      d.textureSets = sets as Draft<TextureSetDoc>[];
    });
    history.clear();
    modelBundle = bundle;
    engine.model = null;
    replaceDoc(doc, true);
    setState({ modelInfo: { kind: 'file', name: bundle.name, autoUnwrap: s.modelInfo?.autoUnwrap ?? false }, modelStats: { triangles: model.triangles, unwrapped: model.unwrappedSets }, activeSetId: sets[0].id, activeLayerId: sets[0].layers[0]?.id ?? null, aoBaked: {} });
    engine.setModel(model);
    engine.gc();
    runtime.viewport?.rebuildUVLines();
    runtime.viewport?.frame();
    toast(`Mesh reimported.${dropped.length ? ` Removed texture sets: ${dropped.map((d) => d.name).join(', ')}` : ''}`, dropped.length ? 'warning' : 'success', 6000);
  } catch (e) {
    await showError('Could not reimport the mesh', e);
  } finally {
    setBusy(null);
  }
}

export async function runExport(opts: ExportOptions): Promise<string[] | null> {
  setBusy('Exporting textures…', 0);
  try {
    const files = await exportTextures(opts, (label, f) => setBusy(`Exporting ${label}…`, f));
    engine.markAllDirty();
    toast(`Exported ${files.length} texture file(s).`, 'success');
    return files;
  } catch (e) {
    await showError('Texture export failed', e);
    return null;
  } finally {
    setBusy(null);
  }
}

export async function bakeAOActive() {
  const set = engine.sets.get(getState().activeSetId ?? '');
  if (!set) return;
  setBusy('Baking ambient occlusion…', 0);
  try {
    await engine.bakeAO(set, 160, (f) => setBusy('Baking ambient occlusion…', f));
    setState({ dirty: true });
    runtime.viewport?.applyDisplayMode();
    toast('Ambient occlusion baked.', 'success');
  } catch (e) {
    await showError('AO bake failed', e);
  } finally {
    setBusy(null);
  }
}

export function changeResolution(setId: string, res: number) {
  const doc = getState().doc;
  if (!doc) return;
  engine.changeResolution(setId, res);
  replaceDoc(
    produce(doc, (d) => {
      const t = d.textureSets.find((x) => x.id === setId);
      if (t) t.resolution = res;
    }),
    true,
  );
  runtime.viewport?.applyDisplayMode();
  toast(`Texture set resolution set to ${res} × ${res}. Undo history was cleared.`, 'info');
}

// =================================================================================================
// Layers
// =================================================================================================
export function addPaintLayer() {
  const set = activeSet();
  if (!set) return;
  insertLayer(makePaintLayer(uniqueLayerName(set, 'Layer')), 'Add Paint Layer');
}

export function addFillLayer(def?: MaterialDef | null) {
  const set = activeSet();
  if (!set) return;
  const m = def ?? materialById(getState().selectedMaterialId) ?? BUILTIN_MATERIALS[0];
  insertLayer(makeFillLayer(uniqueLayerName(set, m.name), m), 'Add Fill Layer');
}

export function addFolder() {
  const set = activeSet();
  if (!set) return;
  insertLayer(makeFolder(uniqueLayerName(set, 'Folder')), 'Add Folder');
}

export function groupIntoFolder(id: string) {
  const set = activeSet();
  if (!set) return;
  const folder = makeFolder(uniqueLayerName(set, 'Folder'));
  commit('Group into Folder', (d) => {
    const ts = d.textureSets.find((t) => t.id === set.id)!;
    const loc = locateLayer(ts.layers as Layer[], id);
    if (!loc) return;
    const [layer] = loc.list.splice(loc.index, 1);
    (folder as Layer & { children: Layer[] }).children = [layer as Layer];
    loc.list.splice(loc.index, 0, folder as Draft<Layer>);
  });
  setState({ activeLayerId: folder.id });
}

export function deleteLayer(id: string) {
  const set = activeSet();
  if (!set) return;
  const loc = locateLayer(set.layers, id);
  if (!loc) return;
  const neighbor = loc.list[loc.index + 1] ?? loc.list[loc.index - 1] ?? loc.parent ?? null;
  commit('Delete Layer', (d) => {
    const ts = d.textureSets.find((t) => t.id === set.id)!;
    const l = locateLayer(ts.layers as Layer[], id);
    if (l) l.list.splice(l.index, 1);
  });
  setState({ activeLayerId: neighbor?.id ?? null });
}

function cloneWithNewIds(layer: Layer, idMap: Map<string, string>): Layer {
  const c = JSON.parse(JSON.stringify(layer)) as Layer;
  const walk = (l: Layer) => {
    const nid = newId('L');
    idMap.set(l.id, nid);
    l.id = nid;
    if (l.mask) {
      const mid = newId('M');
      idMap.set(l.mask.id, mid);
      l.mask.id = mid;
    }
    if (l.type === 'folder') l.children.forEach(walk);
  };
  walk(c);
  return c;
}

export function duplicateLayer(id: string) {
  const set = activeSet();
  if (!set) return;
  const src = findLayer(set.layers, id);
  if (!src) return;
  const idMap = new Map<string, string>();
  const copy = cloneWithNewIds(src, idMap);
  copy.name = uniqueLayerName(set, `${src.name} copy`);
  engine.copyResources(idMap);
  commit('Duplicate Layer', (d) => {
    const ts = d.textureSets.find((t) => t.id === set.id)!;
    const loc = locateLayer(ts.layers as Layer[], id);
    if (loc) loc.list.splice(loc.index, 0, copy as Draft<Layer>);
  });
  setState({ activeLayerId: copy.id });
}

export function renameLayer(id: string, name: string) {
  const n = name.trim();
  if (!n) return;
  setLayerProps(id, { name: n.slice(0, 64) }, 'Rename Layer');
}

function isDescendant(layer: Layer, id: string): boolean {
  let hit = false;
  if (layer.type === 'folder') walkLayers(layer.children, (l) => (hit = hit || l.id === id));
  return hit;
}

/** Moves a layer above/below a target layer, or inside a folder target. */
export function moveLayer(id: string, targetId: string, where: 'above' | 'below' | 'inside') {
  const set = activeSet();
  if (!set || id === targetId) return;
  const moving = findLayer(set.layers, id);
  if (!moving || isDescendant(moving, targetId)) return;
  commit('Move Layer', (d) => {
    const ts = d.textureSets.find((t) => t.id === set.id)!;
    const from = locateLayer(ts.layers as Layer[], id);
    if (!from) return;
    const [layer] = from.list.splice(from.index, 1);
    if (where === 'inside') {
      const target = findLayer(ts.layers as Layer[], targetId);
      if (target && target.type === 'folder') {
        target.children.unshift(layer as Layer);
        target.expanded = true;
        return;
      }
    }
    const to = locateLayer(ts.layers as Layer[], targetId);
    if (!to) {
      ts.layers.unshift(layer);
      return;
    }
    to.list.splice(where === 'above' ? to.index : to.index + 1, 0, layer as Layer);
  });
}

export function moveLayerStep(id: string, dir: -1 | 1) {
  const set = activeSet();
  if (!set) return;
  const loc = locateLayer(set.layers, id);
  if (!loc) return;
  const target = loc.list[loc.index + dir];
  if (target) moveLayer(id, target.id, dir < 0 ? 'above' : 'below');
  else if (loc.parent && dir < 0) moveLayer(id, loc.parent.id, 'above');
  else if (loc.parent && dir > 0) moveLayer(id, loc.parent.id, 'below');
}

export function addMask(id: string, kind: 'white' | 'black' | 'ao') {
  const set = activeSet();
  const layer = set ? findLayer(set.layers, id) : null;
  const gpuSet = set ? engine.sets.get(set.id) : null;
  if (!set || !layer || !gpuSet) return;
  if (layer.mask) {
    toast('The layer already has a mask.', 'info');
    return;
  }
  const maskId = newId('M');
  const rt = engine.ensureMask(maskId, set.resolution, kind === 'black' ? 0 : 1);
  if (kind === 'ao') {
    if (!gpuSet.ao) {
      toast('Bake ambient occlusion first (Texture Sets panel > Bake AO).', 'warning');
    } else engine.gpu.copy(gpuSet.ao.texture, rt);
  }
  setLayerProps(id, { mask: { id: maskId, enabled: true, inverted: false } }, 'Add Mask');
  setState({ paintTarget: 'mask' });
}

export function removeMask(id: string) {
  setLayerProps(id, { mask: null }, 'Remove Mask');
  setState({ paintTarget: 'content' });
}

export function clearLayer(id: string) {
  const layer = activeLayer();
  const s = getState();
  if (!layer || layer.id !== id) return;
  if (s.paintTarget === 'mask' && layer.mask) {
    const key = layer.mask.id;
    engine.textureOp('Clear Mask', [key], () => engine.gpu.fill(engine.getResource(key)!, 1, 1, 1, 1));
    return;
  }
  if (layer.type !== 'paint') {
    toast('Only paint layers have pixels to clear.', 'info');
    return;
  }
  const keys = CHANNELS.map((c) => engine.channelKey(id, c)).filter((k) => engine.getResource(k));
  engine.textureOp('Clear Layer', keys, () => {
    for (const k of keys) engine.gpu.fill(engine.getResource(k)!, 0, 0, 0, 0);
  });
}

export function fillMask(id: string, value: number) {
  const set = activeSet();
  const layer = set ? findLayer(set.layers, id) : null;
  if (!layer?.mask) return;
  const key = layer.mask.id;
  engine.textureOp(value > 0.5 ? 'Fill Mask White' : 'Fill Mask Black', [key], () => engine.gpu.fill(engine.getResource(key)!, value, value, value, 1));
}

export function invertMaskPixels(id: string) {
  const set = activeSet();
  const layer = set ? findLayer(set.layers, id) : null;
  if (!layer?.mask) return;
  const key = layer.mask.id;
  engine.textureOp('Invert Mask', [key], () => {
    const rt = engine.getResource(key)!;
    const tmp = engine.gpu.acquire(rt.width);
    engine.gpu.copy(rt.texture, tmp);
    engine.gpu.copy(tmp.texture, rt, { mul: [-1, -1, -1, 0], add: [1, 1, 1, 1] });
    engine.gpu.release(tmp);
  });
}

export function maskFromAO(id: string) {
  const set = activeSet();
  const layer = set ? findLayer(set.layers, id) : null;
  const gpuSet = set ? engine.sets.get(set.id) : null;
  if (!layer?.mask || !gpuSet) return;
  if (!gpuSet.ao) {
    toast('Bake ambient occlusion first (Texture Sets panel > Bake AO).', 'warning');
    return;
  }
  const key = layer.mask.id;
  engine.textureOp('Mask from AO', [key], () => engine.gpu.copy(gpuSet.ao!.texture, engine.getResource(key)!));
}

export function selectLayer(id: string, target: 'content' | 'mask' = 'content') {
  setState({ activeLayerId: id, paintTarget: target });
  runtime.viewport?.applyDisplayMode();
}

export function selectTextureSet(id: string) {
  const doc = getState().doc;
  const ts = doc?.textureSets.find((t) => t.id === id);
  if (!ts) return;
  setState({ activeSetId: id, activeLayerId: ts.layers[0]?.id ?? null, paintTarget: 'content' });
  runtime.viewport?.rebuildUVLines();
  runtime.viewport?.applyDisplayMode();
}

export function setTool(tool: ToolId) {
  setState({ tool });
}

// =================================================================================================
// Materials
// =================================================================================================
export function applyMaterialToFill(layerId: string, def: MaterialDef) {
  setLayerProps(layerId, (l) => {
    if (l.type === 'fill') {
      l.material = cloneMaterial(def);
    }
  }, 'Change Fill Material');
}

export function newCustomMaterial(base?: MaterialDef | null) {
  const id = newId('mat.');
  const def = base ? { ...cloneMaterial(base), id, builtin: false, category: 'Custom', name: `${base.name} (Custom)` } : defaultCustomMaterial(id);
  setState({ editingMaterial: def, dialog: 'materialEditor' });
}

export function editCustomMaterial(def: MaterialDef) {
  setState({ editingMaterial: cloneMaterial(def), dialog: 'materialEditor' });
}

export function saveCustomMaterial(def: MaterialDef) {
  const m = { ...cloneMaterial(def), builtin: false, category: 'Custom' };
  setState((s) => {
    const i = s.customMaterials.findIndex((x) => x.id === m.id);
    const list = [...s.customMaterials];
    if (i >= 0) list[i] = m;
    else list.push(m);
    return { customMaterials: list, selectedMaterialId: m.id };
  });
  toast(`Material "${m.name}" saved to the library.`, 'success');
}

export async function deleteCustomMaterial(id: string) {
  const m = getState().customMaterials.find((x) => x.id === id);
  if (!m) return;
  const r = await api().messageBox({ type: 'question', message: `Delete the material "${m.name}" from the library?`, detail: 'Fill layers that already use it keep their own copy.', buttons: ['Delete', 'Cancel'], defaultId: 1, cancelId: 1 });
  if (r !== 0) return;
  setState((s) => ({ customMaterials: s.customMaterials.filter((x) => x.id !== id), selectedMaterialId: s.selectedMaterialId === id ? BUILTIN_MATERIALS[0].id : s.selectedMaterialId }));
}

export async function exportMaterial(def: MaterialDef) {
  const path = await api().saveFile({ title: 'Export Material', filters: [{ name: 'Substantia Material', extensions: ['smat'] }], defaultPath: `${def.name.replace(/[<>:"/\\|?*]/g, '_')}.smat` });
  if (!path) return;
  try {
    const { id: _id, builtin: _b, ...rest } = def;
    void _id;
    void _b;
    await api().writeFile(path, JSON.stringify({ format: 'substantia-material', version: 1, material: rest }, null, 2));
    toast(`Exported material to ${baseName(path)}`, 'success');
  } catch (e) {
    await showError('Could not export the material', e);
  }
}

export async function importMaterials() {
  const files = await api().openFile({ title: 'Import Materials', filters: [{ name: 'Substantia Material', extensions: ['smat', 'json'] }], multi: true });
  if (!files?.length) return;
  const added: MaterialDef[] = [];
  for (const f of files) {
    try {
      const text = new TextDecoder().decode(await api().readFile(f));
      const json = JSON.parse(text) as { format?: string; material?: unknown };
      if (json.format !== 'substantia-material' || !json.material) throw new Error('Not a Substantia material file.');
      added.push(sanitizeMaterial(json.material, newId('mat.')));
    } catch (e) {
      await showError(`Could not import ${baseName(f)}`, e);
    }
  }
  if (added.length) {
    setState((s) => ({ customMaterials: [...s.customMaterials, ...added], selectedMaterialId: added[0].id }));
    toast(`Imported ${added.length} material(s).`, 'success');
  }
}

export function saveFillLayerAsMaterial(layerId: string) {
  const layer = activeSet() ? findLayer(activeSet()!.layers, layerId) : null;
  if (!layer || layer.type !== 'fill') return;
  newCustomMaterial({ ...layer.material, name: layer.name });
}

// =================================================================================================
// Brushes
// =================================================================================================
export const BUILTIN_BRUSH_PRESETS: BrushPreset[] = [
  { id: 'b.hard', name: 'Basic Hard', builtin: true, brush: { ...DEFAULT_BRUSH, type: 'round', hardness: 0.95, flow: 1, spacing: 0.08 } },
  { id: 'b.soft', name: 'Basic Soft', builtin: true, brush: { ...DEFAULT_BRUSH, type: 'soft', hardness: 0.3, flow: 0.5, spacing: 0.1 } },
  { id: 'b.air', name: 'Airbrush', builtin: true, brush: { ...DEFAULT_BRUSH, type: 'airbrush', hardness: 0.2, flow: 0.12, spacing: 0.05, size: 120 } },
  { id: 'b.square', name: 'Square', builtin: true, brush: { ...DEFAULT_BRUSH, type: 'square', hardness: 0.9, flow: 1, spacing: 0.1 } },
  { id: 'b.splat', name: 'Splatter', builtin: true, brush: { ...DEFAULT_BRUSH, type: 'splatter', hardness: 0.6, flow: 1, spacing: 0.6, angleJitter: 1, sizeJitter: 0.4, size: 110 } },
  { id: 'b.spray', name: 'Spray Dots', builtin: true, brush: { ...DEFAULT_BRUSH, type: 'spray', hardness: 0.5, flow: 1, spacing: 0.35, angleJitter: 1, size: 90 } },
  { id: 'b.chalk', name: 'Chalk', builtin: true, brush: { ...DEFAULT_BRUSH, type: 'chalk', hardness: 0.7, flow: 0.8, spacing: 0.1 } },
  { id: 'b.liner', name: 'Fine Liner', builtin: true, brush: { ...DEFAULT_BRUSH, type: 'round', hardness: 0.9, flow: 1, spacing: 0.05, size: 8, pressureSize: true } },
];

export function applyBrushPreset(p: BrushPreset) {
  setState((s) => ({ brush: { ...p.brush, alphaImage: p.brush.type === 'alpha' ? p.brush.alphaImage : s.brush.alphaImage } }));
}

export function saveBrushPreset(name: string) {
  const p: BrushPreset = { id: newId('bp.'), name: name.trim() || 'Brush Preset', brush: { ...getState().brush } };
  setState((s) => ({ brushPresets: [...s.brushPresets, p] }));
  toast(`Brush preset "${p.name}" saved.`, 'success');
}

export function deleteBrushPreset(id: string) {
  setState((s) => ({ brushPresets: s.brushPresets.filter((p) => p.id !== id) }));
}

export async function importBrushAlpha() {
  const url = await pickImageDataURL('Import Brush Alpha (grayscale image)');
  if (!url) return;
  setState((s) => ({ brush: { ...s.brush, type: 'alpha', alphaImage: url } }));
  toast('Custom brush alpha loaded.', 'success');
}

// =================================================================================================
// Environment, settings, misc
// =================================================================================================
export async function importEnvironment() {
  const files = await api().openFile({ title: 'Import HDR Environment', filters: [{ name: 'HDR Images', extensions: ['hdr', 'exr'] }] });
  if (!files?.length || !runtime.viewport) return;
  setBusy('Loading environment…');
  try {
    const data = await api().readFile(files[0]);
    const id = await runtime.viewport.loadCustomEnvironment(baseName(files[0]), data);
    setState((s) => ({ view: { ...s.view, environment: id } }));
    toast(`Environment ${baseName(files[0])} loaded.`, 'success');
  } catch (e) {
    await showError('Could not load the environment', e);
  } finally {
    setBusy(null);
  }
}

export async function exportSettings() {
  const path = await api().saveFile({ title: 'Export Settings', filters: [{ name: 'Substantia Settings', extensions: ['json'] }], defaultPath: 'substantia-settings.json' });
  if (!path) return;
  try {
    await api().writeFile(path, JSON.stringify({ format: 'substantia-settings', version: 1, ...collectSettings() }, null, 2));
    toast('Settings exported.', 'success');
  } catch (e) {
    await showError('Could not export settings', e);
  }
}

export async function importSettings() {
  const files = await api().openFile({ title: 'Import Settings', filters: [{ name: 'Substantia Settings', extensions: ['json'] }] });
  if (!files?.length) return;
  try {
    const json = JSON.parse(new TextDecoder().decode(await api().readFile(files[0]))) as PersistedSettings & { format?: string };
    if (json.format !== 'substantia-settings') throw new Error('Not a Substantia settings file.');
    applySettings(json);
    restartAutosave();
    toast('Settings imported.', 'success');
  } catch (e) {
    await showError('Could not import settings', e);
  }
}

export function resetLayout() {
  setState({ layout: JSON.parse(JSON.stringify(DEFAULT_LAYOUT)) });
}

export async function saveScreenshot() {
  if (!runtime.viewport) return;
  const path = await api().saveFile({ title: 'Save Viewport Screenshot', filters: [{ name: 'PNG Image', extensions: ['png'] }], defaultPath: `${getState().doc?.name ?? 'screenshot'}.png` });
  if (!path) return;
  const url = runtime.viewport.screenshot();
  const bin = atob(url.split(',')[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  await api().writeFile(path, bytes);
  toast(`Screenshot saved to ${baseName(path)}`, 'success');
}

export function undo() {
  if (runtime.painter?.painting) return;
  history.undo();
}

export function redo() {
  if (runtime.painter?.painting) return;
  history.redo();
}
