import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { Download, ImagePlus, Loader2 } from 'lucide-react';
import { handleDroppedFiles, handlePaste } from '../state/stickers';
import { useStore, setState, type PanelId } from '../state/store';
import { initApp, installUpdate } from '../state/actions';
import { TitleBar } from './TitleBar';
import { Toolbar } from './Toolbar';
import { Dock, Splitter } from './Dock';
import { ViewportView } from './ViewportView';
import { Dialogs } from './Dialogs';
import { handleKey } from './commands';
import { MaterialsPanel } from './panels/MaterialsPanel';
import { BrushesPanel } from './panels/BrushesPanel';
import { TextureSetsPanel } from './panels/TextureSetsPanel';
import { LayersPanel } from './panels/LayersPanel';
import { PropertiesPanel } from './panels/PropertiesPanel';
import { DisplayPanel } from './panels/DisplayPanel';
import { HistoryPanel } from './panels/HistoryPanel';
import { ChannelsPanel } from './panels/ChannelsPanel';
import { engine } from '../engine/Engine';

function renderPanel(p: PanelId): ReactNode {
  switch (p) {
    case 'materials': return <MaterialsPanel />;
    case 'brushes': return <BrushesPanel />;
    case 'textureSets': return <TextureSetsPanel />;
    case 'layers': return <LayersPanel />;
    case 'properties': return <PropertiesPanel />;
    case 'display': return <DisplayPanel />;
    case 'history': return <HistoryPanel />;
    case 'channels': return <ChannelsPanel />;
  }
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    void window.api?.logError(`React error: ${error.stack}\n${info.componentStack}`);
  }
  override render() {
    if (this.state.error) {
      return (
        <div className="crash">
          <h2>Something went wrong in the interface</h2>
          <p className="muted">The error was written to the log file. Your autosaves are kept; you can reload the interface and recover your work.</p>
          <pre>{this.state.error.stack}</pre>
          <button className="btn primary" onClick={() => void window.api.windowControl('reload')}>Reload Interface</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function Layout() {
  const layout = useStore((s) => s.layout);
  const upd = (patch: Partial<typeof layout>) => setState((s) => ({ layout: { ...s.layout, ...patch } }));
  const hasRight = layout.docks.rightTop.panels.length + layout.docks.rightBottom.panels.length > 0;
  return (
    <div className="main">
      {layout.leftVisible && (
        <>
          <div className="side" style={{ width: layout.leftWidth, flex: `0 0 ${layout.leftWidth}px` }}>
            <Dock id="left" render={renderPanel} />
          </div>
          <Splitter dir="v" onDrag={(d) => upd({ leftWidth: Math.min(600, Math.max(180, useStore.getState().layout.leftWidth + d)) })} />
        </>
      )}
      <div className="center">
        <ViewportView />
        {layout.bottomVisible && (
          <>
            <Splitter dir="h" onDrag={(d) => upd({ bottomHeight: Math.min(500, Math.max(80, useStore.getState().layout.bottomHeight - d)) })} />
            <div className="bottom-wrap" style={{ height: layout.bottomHeight, flex: `0 0 ${layout.bottomHeight}px` }}>
              <Dock id="bottom" render={renderPanel} />
            </div>
          </>
        )}
      </div>
      {layout.rightVisible && hasRight && (
        <>
          <Splitter dir="v" onDrag={(d) => upd({ rightWidth: Math.min(700, Math.max(220, useStore.getState().layout.rightWidth - d)) })} />
          <div className="side" style={{ width: layout.rightWidth, flex: `0 0 ${layout.rightWidth}px` }} id="right-side">
            <Dock id="rightTop" style={{ flex: `${layout.rightSplit} 1 0` }} render={renderPanel} />
            <Splitter
              dir="h"
              onDrag={(d) => {
                const h = document.getElementById('right-side')?.clientHeight ?? 800;
                upd({ rightSplit: Math.min(0.85, Math.max(0.15, useStore.getState().layout.rightSplit + d / h)) });
              }}
            />
            <Dock id="rightBottom" style={{ flex: `${1 - layout.rightSplit} 1 0` }} render={renderPanel} />
          </div>
        </>
      )}
    </div>
  );
}

function StatusBar() {
  const doc = useStore((s) => s.doc);
  const stats = useStore((s) => s.modelStats);
  const path = useStore((s) => s.projectPath);
  const info = useStore((s) => s.cursorInfo);
  const tool = useStore((s) => s.tool);
  const set = doc?.textureSets.find((t) => t.id === useStore.getState().activeSetId);
  useStore((s) => s.historyTick);
  const mem = engine.ready ? engine.gpuMemoryEstimate() / 1048576 : 0;
  return (
    <div className="statusbar">
      <span>Tool: <b>{tool}</b></span>
      {set && <span>Texture set: <b>{set.name}</b> ({set.resolution}px)</span>}
      {stats && <span>Triangles: <b>{stats.triangles.toLocaleString()}</b></span>}
      <span>Texture memory: <b>{mem.toFixed(0)} MB</b></span>
      <span className="sp" />
      <UpdateStatus />
      {info && <span>{info}</span>}
      <span title={path ?? ''}>{path ?? 'Not saved yet'}</span>
    </div>
  );
}

function UpdateStatus() {
  const u = useStore((s) => s.update);
  if (!u) return null;
  if (u.status === 'checking') return <span>Checking for updates…</span>;
  if (u.status === 'downloading') return <span>Downloading update {u.version} · {Math.round(u.percent ?? 0)}%</span>;
  if (u.status === 'downloaded') {
    return (
      <span className="status-link" onClick={() => void installUpdate()} title="Restart Substantia and install the update">
        Update {u.version} ready — restart to install
      </span>
    );
  }
  return null;
}

/** Card shown once an update has been downloaded. */
function UpdateBanner() {
  const u = useStore((s) => s.update);
  const dismissed = useStore((s) => s.updateBannerDismissed);
  if (u?.status !== 'downloaded' || dismissed === u.version) return null;
  return (
    <div className="update-banner">
      <Download size={18} />
      <div className="txt">
        <b>Substantia {u.version} is ready</b>
        <span>Restart to install the update. You'll be asked to save your project first.</span>
      </div>
      <button className="btn primary" onClick={() => void installUpdate()}>Restart &amp; Update</button>
      <button className="btn" onClick={() => setState({ updateBannerDismissed: u.version ?? '' })}>Later</button>
    </div>
  );
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>
      ))}
    </div>
  );
}

function Busy() {
  const busy = useStore((s) => s.busy);
  const progress = useStore((s) => s.progress);
  if (!busy) return null;
  return (
    <div className="busy">
      <div className="box">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Loader2 className="spin" size={16} /> {busy}
        </div>
        <div className={`progress${progress === null ? ' indet' : ''}`}>
          <div style={progress === null ? undefined : { width: `${Math.round(progress * 100)}%` }} />
        </div>
      </div>
    </div>
  );
}

/** Full-window hint while files are dragged over the app; handles the drop. */
function useFileDrop(): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const overFn = (e: DragEvent) => {
      // Always prevent the default, otherwise the window would navigate to the dropped file.
      e.preventDefault();
      if (e.dataTransfer && hasFiles(e)) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) void handleDroppedFiles(files, e.clientX, e.clientY);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overFn);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overFn);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', handlePaste);
    };
  }, []);
  return over;
}

export function App() {
  const dragOver = useFileDrop();
  useEffect(() => {
    window.addEventListener('keydown', handleKey);
    // Initialise once the viewport (and the WebGL engine) has mounted.
    const t = setTimeout(() => void initApp(), 0);
    return () => {
      window.removeEventListener('keydown', handleKey);
      clearTimeout(t);
    };
  }, []);
  return (
    <ErrorBoundary>
      <div className="app">
        <TitleBar />
        <Toolbar />
        <Layout />
        <StatusBar />
      </div>
      <Dialogs />
      {dragOver && (
        <div className="drop-hint">
          <div className="box">
            <ImagePlus size={30} />
            <b>Drop an image to place it on the model as a sticker</b>
            <span>Models (OBJ, FBX, glTF, GLB) and .sproj projects can be dropped too</span>
          </div>
        </div>
      )}
      <UpdateBanner />
      <Toasts />
      <Busy />
    </ErrorBoundary>
  );
}
