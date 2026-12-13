import { useEffect, useState, type ReactElement } from 'react';
import { Circle, Box, Cylinder, Donut, Infinity as InfinityIcon, Square, FolderOpen, FilePlus, FileBox, History as HistoryIcon, FolderInput } from 'lucide-react';
import { useStore, setState, getState, DEFAULT_PREFS } from '../state/store';
import * as A from '../state/actions';
import { Check, Modal, Row, Seg, Slider } from './controls';
import { PRIMITIVES } from '../engine/model';
import { EXPORT_MAPS, type ExportMap } from '../engine/Exporter';
import type { MaterialDef, PrimitiveId } from '../core/types';
import { MaterialFields } from './panels/MaterialFields';
import { usePreview } from './hooks';
import { SHORTCUTS } from './commands';
import { AppLogo } from './icons';
import { RESOLUTIONS } from './panels/TextureSetsPanel';
import type { AutosaveInfo } from '../../../shared/api';

const close = () => setState({ dialog: null, dialogPayload: null });
const PRIM_ICON: Record<PrimitiveId, ReactElement> = {
  sphere: <Circle />,
  cube: <Box />,
  cylinder: <Cylinder />,
  torus: <Donut />,
  torusKnot: <InfinityIcon />,
  plane: <Square />,
};

export function Dialogs() {
  const dialog = useStore((s) => s.dialog);
  switch (dialog) {
    case 'new':
      return <NewProjectDialog />;
    case 'export':
      return <ExportDialog />;
    case 'prefs':
      return <PreferencesDialog />;
    case 'materialEditor':
      return <MaterialEditorDialog />;
    case 'recovery':
      return <RecoveryDialog />;
    case 'start':
      return <StartDialog />;
    case 'shortcuts':
      return <ShortcutsDialog />;
    case 'about':
      return <AboutDialog />;
    default:
      return null;
  }
}

// -------------------------------------------------------------------------------------------------
function NewProjectDialog() {
  const payload = useStore((s) => s.dialogPayload) as { path?: string } | null;
  const prefs = useStore((s) => s.prefs);
  const [kind, setKind] = useState<'primitive' | 'file'>(payload?.path ? 'file' : 'primitive');
  const [prim, setPrim] = useState<PrimitiveId>('sphere');
  const [path, setPath] = useState<string | null>(payload?.path ?? null);
  const [name, setName] = useState(payload?.path ? payload.path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '') : 'Untitled');
  const [res, setRes] = useState(prefs.defaultResolution);
  const [normal, setNormal] = useState<'opengl' | 'directx'>('opengl');
  const [unwrap, setUnwrap] = useState(false);
  const [template, setTemplate] = useState<'paint' | 'fill' | 'empty'>('paint');
  const browse = async () => {
    const f = await window.api.openFile({ title: 'Choose 3D Model', filters: [{ name: '3D Models (OBJ, FBX, glTF, GLB)', extensions: ['obj', 'fbx', 'gltf', 'glb'] }] });
    if (f?.length) {
      setPath(f[0]);
      setKind('file');
      if (name === 'Untitled' || !name) setName(f[0].split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''));
    }
  };
  const create = async () => {
    if (kind === 'file' && !path) return;
    close();
    await A.newProject({
      name,
      source: kind === 'file' ? { kind: 'file', path: path! } : { kind: 'primitive', primitive: prim },
      resolution: res,
      normalFormat: normal,
      autoUnwrap: unwrap,
      template,
    });
  };
  return (
    <Modal
      title="New Project"
      onClose={close}
      width={560}
      footer={
        <>
          <button className="btn" onClick={close}>Cancel</button>
          <button className="btn primary" disabled={kind === 'file' && !path} onClick={() => void create()}>Create Project</button>
        </>
      }
    >
      <Row label="Project name">
        <input type="text" value={name} style={{ flex: 1 }} onChange={(e) => setName(e.target.value)} />
      </Row>
      <h4>Mesh</h4>
      <Seg<'primitive' | 'file'> value={kind} onChange={setKind} options={[{ id: 'primitive', label: 'Built-in Shape' }, { id: 'file', label: 'Import Model File' }]} />
      {kind === 'primitive' ? (
        <div className="prim-grid">
          {PRIMITIVES.map((p) => (
            <div key={p.id} className={`prim${prim === p.id ? ' on' : ''}`} onClick={() => setPrim(p.id)} onDoubleClick={() => void create()}>
              {PRIM_ICON[p.id]}
              {p.label}
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="filebox">
            <div className="path" title={path ?? ''}>{path ?? 'No file selected'}</div>
            <button className="btn" onClick={() => void browse()}><FolderOpen /> Browse…</button>
          </div>
          <div className="hint">Supported: OBJ, FBX, glTF (.gltf + .bin), GLB (incl. Draco / Meshopt). Each model material becomes a texture set.</div>
          <Check label="Generate new UVs automatically (ignore the model's UVs)" checked={unwrap} onChange={setUnwrap} />
          <div className="hint">Models without usable UVs are always unwrapped automatically.</div>
        </>
      )}
      <h4>Texture Settings</h4>
      <Row label="Resolution">
        <select value={res} style={{ flex: 1 }} onChange={(e) => setRes(Number(e.target.value))}>
          {RESOLUTIONS.map((r) => (
            <option key={r} value={r}>{r} × {r}{r === 4096 ? ' (high memory)' : ''}</option>
          ))}
        </select>
      </Row>
      <Row label="Normal format">
        <Seg<'opengl' | 'directx'> value={normal} onChange={setNormal} options={[{ id: 'opengl', label: 'OpenGL (Y+)' }, { id: 'directx', label: 'DirectX (Y−)' }]} />
      </Row>
      <Row label="Start with">
        <select value={template} style={{ flex: 1 }} onChange={(e) => setTemplate(e.target.value as typeof template)}>
          <option value="paint">One paint layer</option>
          <option value="fill">Base material fill + paint layer</option>
          <option value="empty">Empty layer stack</option>
        </select>
      </Row>
    </Modal>
  );
}

// -------------------------------------------------------------------------------------------------
function ExportDialog() {
  const doc = useStore((s) => s.doc);
  const prefs = useStore((s) => s.prefs);
  const [folder, setFolder] = useState<string | null>(null);
  const [maps, setMaps] = useState<ExportMap[]>(['baseColor', 'roughness', 'metallic', 'normal', 'height', 'ao']);
  const [format, setFormat] = useState<'png' | 'jpg'>('png');
  const [quality, setQuality] = useState(0.92);
  const [res, setRes] = useState<number | 'native'>('native');
  const [padding, setPadding] = useState(prefs.exportPadding);
  const [normalFmt, setNormalFmt] = useState<'opengl' | 'directx'>(doc?.normalFormat ?? 'opengl');
  const [fromHeight, setFromHeight] = useState(true);
  const [strength, setStrength] = useState(2);
  const [sets, setSets] = useState<string[]>(doc?.textureSets.map((t) => t.id) ?? []);
  const [result, setResult] = useState<string[] | null>(null);
  useEffect(() => {
    void window.api.paths().then((p) => setFolder((f) => f ?? `${p.documents}\\Substantia Exports\\${doc?.name ?? 'Project'}`));
  }, []);
  if (!doc) return null;
  const toggleMap = (m: ExportMap, on: boolean) => setMaps((x) => (on ? [...x, m] : x.filter((y) => y !== m)));
  const run = async () => {
    if (!folder) return;
    const files = await A.runExport({
      folder,
      projectName: doc.name,
      setIds: sets,
      maps: EXPORT_MAPS.map((m) => m.id).filter((m) => maps.includes(m)),
      format,
      jpgQuality: quality,
      resolution: res,
      padding,
      normalFormat: normalFmt,
      normalFromHeight: fromHeight,
      normalHeightStrength: strength,
    });
    if (files) setResult(files);
  };
  return (
    <Modal
      title="Export Textures"
      onClose={close}
      width={600}
      footer={
        result ? (
          <>
            <span className="sp" />
            <button className="btn" onClick={() => void window.api.showItemInFolder(result[0])}><FolderOpen /> Show in Explorer</button>
            <button className="btn primary" onClick={close}>Done</button>
          </>
        ) : (
          <>
            <button className="btn" onClick={close}>Cancel</button>
            <button className="btn primary" disabled={!folder || !maps.length || !sets.length} onClick={() => void run()}>Export</button>
          </>
        )
      }
    >
      {result ? (
        <>
          <div>Exported {result.length} file(s):</div>
          <div style={{ maxHeight: 260, overflow: 'auto', fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text2)' }}>
            {result.map((f) => (
              <div key={f}>{f}</div>
            ))}
          </div>
        </>
      ) : (
        <>
          <Row label="Output folder">
            <div className="filebox" style={{ flex: 1 }}>
              <div className="path" title={folder ?? ''}>{folder ?? '…'}</div>
              <button className="btn" onClick={async () => { const f = await window.api.chooseFolder({ title: 'Export Folder', defaultPath: folder ?? undefined }); if (f) setFolder(f); }}>
                <FolderInput /> Choose…
              </button>
            </div>
          </Row>
          <h4>Maps</h4>
          <div className="checklist">
            {EXPORT_MAPS.map((m) => (
              <Check key={m.id} label={m.label} checked={maps.includes(m.id)} onChange={(v) => toggleMap(m.id, v)} />
            ))}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn" onClick={() => setMaps(['baseColor', 'roughness', 'metallic', 'normal', 'height', 'ao'])}>All Maps</button>
            <button className="btn" onClick={() => setMaps(['baseColor', 'normal', 'orm'])}>Packed (BaseColor + Normal + ORM)</button>
            <button className="btn" onClick={() => setMaps([])}>None</button>
          </div>
          {doc.textureSets.length > 1 && (
            <>
              <h4>Texture Sets</h4>
              <div className="checklist">
                {doc.textureSets.map((t) => (
                  <Check key={t.id} label={t.name} checked={sets.includes(t.id)} onChange={(v) => setSets((x) => (v ? [...x, t.id] : x.filter((y) => y !== t.id)))} />
                ))}
              </div>
            </>
          )}
          <h4>Options</h4>
          <Row label="Format">
            <Seg<'png' | 'jpg'> value={format} onChange={setFormat} options={[{ id: 'png', label: 'PNG (lossless)' }, { id: 'jpg', label: 'JPG' }]} />
            {format === 'jpg' && <Slider value={quality} min={0.5} max={1} onChange={setQuality} format={(v) => `Q ${Math.round(v * 100)}`} />}
          </Row>
          <Row label="Resolution">
            <select value={String(res)} style={{ flex: 1 }} onChange={(e) => setRes(e.target.value === 'native' ? 'native' : Number(e.target.value))}>
              <option value="native">Texture set resolution</option>
              {[512, 1024, 2048, 4096].map((r) => (
                <option key={r} value={r}>{r} × {r}</option>
              ))}
            </select>
          </Row>
          <Row label="Edge padding">
            <Slider value={padding} min={0} max={64} step={1} format={(v) => `${v}px`} onChange={setPadding} />
          </Row>
          <Row label="Normal format">
            <Seg<'opengl' | 'directx'> value={normalFmt} onChange={setNormalFmt} options={[{ id: 'opengl', label: 'OpenGL (Y+)' }, { id: 'directx', label: 'DirectX (Y−)' }]} />
          </Row>
          <Check label="Bake height detail into the normal map" checked={fromHeight} onChange={setFromHeight} />
          {fromHeight && (
            <Row label="Height → normal">
              <Slider value={strength} min={0} max={10} step={0.1} onChange={setStrength} />
            </Row>
          )}
          <div className="hint">Files are named ProjectName_TextureSet_Map.{format}. AO is baked automatically if it has not been baked yet.</div>
        </>
      )}
    </Modal>
  );
}

// -------------------------------------------------------------------------------------------------
function PreferencesDialog() {
  const prefs = useStore((s) => s.prefs);
  const set = (patch: Partial<typeof prefs>) => setState((s) => ({ prefs: { ...s.prefs, ...patch } }));
  return (
    <Modal title="Preferences" onClose={close} width={500} footer={<><button className="btn" onClick={() => set({ ...DEFAULT_PREFS })}>Restore Defaults</button><span className="sp" /><button className="btn primary" onClick={close}>Close</button></>}>
      <h4>Project</h4>
      <Row label="Autosave every">
        <Slider value={prefs.autosaveMinutes} min={0} max={30} step={1} format={(v) => (v === 0 ? 'Off' : `${v} min`)} onChange={(v) => set({ autosaveMinutes: v })} />
      </Row>
      <Row label="Default res.">
        <select value={prefs.defaultResolution} style={{ flex: 1 }} onChange={(e) => set({ defaultResolution: Number(e.target.value) })}>
          {RESOLUTIONS.map((r) => (
            <option key={r} value={r}>{r} × {r}</option>
          ))}
        </select>
      </Row>
      <Check label="Show the welcome screen at startup" checked={prefs.showStartScreen} onChange={(v) => set({ showStartScreen: v })} />
      <h4>Performance</h4>
      <Row label="Undo steps">
        <Slider value={prefs.undoSteps} min={5} max={200} step={1} onChange={(v) => set({ undoSteps: v })} />
      </Row>
      <Row label="Viewport padding" title="Edge padding texels used in the viewport (hides UV seams)">
        <Slider value={prefs.viewportDilation} min={0} max={16} step={1} format={(v) => `${v}px`} onChange={(v) => set({ viewportDilation: v })} />
      </Row>
      <Row label="Export padding">
        <Slider value={prefs.exportPadding} min={0} max={64} step={1} format={(v) => `${v}px`} onChange={(v) => set({ exportPadding: v })} />
      </Row>
      <h4>Settings Files</h4>
      <div style={{ display: 'flex', gap: 6 }}>
        <button className="btn" onClick={() => void A.importSettings()}>Import Settings…</button>
        <button className="btn" onClick={() => void A.exportSettings()}>Export Settings…</button>
        <button className="btn" onClick={A.resetLayout}>Reset Workspace</button>
      </div>
    </Modal>
  );
}

// -------------------------------------------------------------------------------------------------
function MaterialEditorDialog() {
  const editing = useStore((s) => s.editingMaterial);
  const [def, setDef] = useState<MaterialDef | null>(editing);
  const url = usePreview(def);
  if (!def) return null;
  const isNew = !getState().customMaterials.some((m) => m.id === def.id);
  return (
    <Modal
      title={isNew ? 'New Custom Material' : `Edit Material: ${def.name}`}
      onClose={close}
      width={640}
      footer={
        <>
          <button className="btn" onClick={() => void A.exportMaterial(def)}>Export…</button>
          <span className="sp" />
          <button className="btn" onClick={close}>Cancel</button>
          <button className="btn primary" onClick={() => (A.saveCustomMaterial(def), close())}>Save to Library</button>
        </>
      }
    >
      <div className="mat-edit">
        <div className="preview">
          {url ? <img src={url} /> : <div className="ph" />}
          <div className="hint" style={{ textAlign: 'center' }}>Live preview (rendered with the same GPU material used for painting and fill layers).</div>
        </div>
        <div className="fields">
          <MaterialFields def={def} showName onChange={(d) => setDef(d)} />
        </div>
      </div>
    </Modal>
  );
}

// -------------------------------------------------------------------------------------------------
function RecoveryDialog() {
  const list = (useStore((s) => s.dialogPayload) as AutosaveInfo[] | null) ?? [];
  const discard = async () => {
    for (const a of list) await window.api.autosaveRemove(a.id);
    close();
    await A.newProject({ name: 'Untitled', source: { kind: 'primitive', primitive: 'sphere' }, resolution: getState().prefs.defaultResolution, normalFormat: 'opengl', autoUnwrap: false, template: 'paint' }, true);
  };
  return (
    <Modal title="Recover Unsaved Work" onClose={() => void discard()} width={520} footer={<><button className="btn danger" onClick={() => void discard()}>Discard Autosaves</button></>}>
      <div>Substantia did not shut down normally. The following autosaved projects can be recovered:</div>
      {list.map((a) => (
        <div key={a.id} className="big-action" onClick={() => void A.recoverAutosave(a)}>
          <HistoryIcon />
          <div>
            <div className="t">{a.projectName}</div>
            <div className="d">Autosaved {new Date(a.time).toLocaleString()} · {(a.size / 1048576).toFixed(1)} MB{a.projectPath ? ` · ${a.projectPath}` : ' · never saved'}</div>
          </div>
        </div>
      ))}
    </Modal>
  );
}

// -------------------------------------------------------------------------------------------------
function StartDialog() {
  const recent = useStore((s) => s.recent);
  const prefs = useStore((s) => s.prefs);
  return (
    <Modal title="Welcome to Substantia" onClose={close} width={720} footer={<><Check label="Show at startup" checked={prefs.showStartScreen} onChange={(v) => setState((s) => ({ prefs: { ...s.prefs, showStartScreen: v } }))} /><span className="sp" /><button className="btn primary" onClick={close}>Start Painting</button></>}>
      <div className="start-hero">
        <div className="col">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
            <AppLogo size={44} />
            <div>
              <div style={{ fontSize: 17, fontWeight: 600 }}>Substantia</div>
              <div className="muted">PBR texture painting &amp; material authoring</div>
            </div>
          </div>
          <div className="big-action" onClick={() => setState({ dialog: 'new', dialogPayload: null })}>
            <FilePlus />
            <div><div className="t">New Project</div><div className="d">Start from a built-in shape or import a model</div></div>
          </div>
          <div className="big-action" onClick={() => (close(), void A.importModelDialog())}>
            <FileBox />
            <div><div className="t">Import 3D Model</div><div className="d">OBJ, FBX, glTF or GLB</div></div>
          </div>
          <div className="big-action" onClick={() => (close(), void A.openProjectDialog())}>
            <FolderOpen />
            <div><div className="t">Open Project</div><div className="d">Open a .sproj file</div></div>
          </div>
        </div>
        <div className="col">
          <h4>Recent Projects</h4>
          {recent.length === 0 && <div className="muted">No recent projects yet.</div>}
          {recent.map((p) => (
            <div key={p} className="recent-item" onClick={() => (close(), void A.openProjectPath(p))}>
              <span>{p.split(/[\\/]/).pop()}</span>
              <span className="p">{p}</span>
            </div>
          ))}
          <h4 style={{ marginTop: 12 }}>Quick Tips</h4>
          <div className="hint">Paint with the left mouse button, orbit with the right button, pan with the middle button. Double-click a material to apply it as a fill layer. Press F12 for all shortcuts.</div>
        </div>
      </div>
    </Modal>
  );
}

function ShortcutsDialog() {
  return (
    <Modal title="Keyboard Shortcuts" onClose={close} width={560}>
      <div className="shortcut-table">
        {SHORTCUTS.map(([a, k]) => (
          <div key={a} style={{ display: 'contents' }}>
            <span>{a}</span>
            <span className="kbd">{k}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}

function AboutDialog() {
  const [ver, setVer] = useState('');
  const update = useStore((s) => s.update);
  useEffect(() => void window.api.appVersion().then(setVer), []);
  const updateLabel =
    update?.status === 'checking' ? 'Checking…'
    : update?.status === 'downloading' ? `Downloading ${update.version} (${Math.round(update.percent ?? 0)}%)`
    : update?.status === 'downloaded' ? `Restart & Install ${update.version}`
    : 'Check for Updates';
  return (
    <Modal
      title="About"
      onClose={close}
      width={440}
      footer={
        <>
          <button
            className="btn"
            disabled={update?.status === 'checking' || update?.status === 'downloading'}
            onClick={() => void (update?.status === 'downloaded' ? A.installUpdate() : A.checkForUpdates())}
          >
            {updateLabel}
          </button>
          <span className="sp" />
          <button className="btn primary" onClick={close}>OK</button>
        </>
      }
    >
      <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
        <AppLogo size={56} />
        <div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Substantia</div>
          <div className="muted">Version {ver}</div>
        </div>
      </div>
      <div className="hint">
        A desktop PBR texture painting application. Built with Electron, React, Three.js and TypeScript. Projects, textures and materials are stored locally; the application works fully offline.
      </div>
    </Modal>
  );
}
