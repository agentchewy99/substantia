import type { ReactElement } from 'react';
import { Brush, Eraser, PaintBucket, Pipette, Undo2, Redo2, Save, FolderOpen, FilePlus, Download, Grid3x3, Box, Focus, FlipHorizontal2, Layers2, SquareDashed } from 'lucide-react';
import { useStore, setState } from '../state/store';
import * as A from '../state/actions';
import { history } from '../engine/History';
import { runtime } from '../engine/runtime';
import { IconBtn, Slider, Seg } from './controls';
import { DISPLAY_MODES, setDisplay } from './commands';
import { ENV_PRESETS } from '../engine/Environments';
import type { FillMode, ToolId } from '../core/types';

const TOOLS: { id: ToolId; icon: ReactElement; title: string }[] = [
  { id: 'paint', icon: <Brush />, title: 'Paint (B)' },
  { id: 'erase', icon: <Eraser />, title: 'Eraser (E)' },
  { id: 'fill', icon: <PaintBucket />, title: 'Fill: mesh part / UV island / triangle (G)' },
  { id: 'picker', icon: <Pipette />, title: 'Color picker (I)' },
];

export function Toolbar() {
  const tool = useStore((s) => s.tool);
  const brush = useStore((s) => s.brush);
  const fillMode = useStore((s) => s.fillMode);
  const view = useStore((s) => s.view);
  const paintTarget = useStore((s) => s.paintTarget);
  const hasDoc = useStore((s) => !!s.doc);
  useStore((s) => s.historyTick);
  const setBrush = (patch: Partial<typeof brush>) => setState((s) => ({ brush: { ...s.brush, ...patch } }));
  const envs = [...ENV_PRESETS, ...(runtime.viewport?.customEnvironmentList ?? [])];

  return (
    <div className="toolbar">
      <div className="group hide-narrow">
        <IconBtn icon={<FilePlus />} title="New project (Ctrl+N)" onClick={() => setState({ dialog: 'new', dialogPayload: null })} />
        <IconBtn icon={<FolderOpen />} title="Open project (Ctrl+O)" onClick={() => void A.openProjectDialog()} />
        <IconBtn icon={<Save />} title="Save project (Ctrl+S)" disabled={!hasDoc} onClick={() => void A.saveProject(false)} />
      </div>
      <div className="group">
        <IconBtn icon={<Undo2 />} title={`Undo ${history.undoLabel ?? ''} (Ctrl+Z)`} disabled={!history.canUndo} onClick={A.undo} />
        <IconBtn icon={<Redo2 />} title={`Redo ${history.redoLabel ?? ''} (Ctrl+Y)`} disabled={!history.canRedo} onClick={A.redo} />
      </div>
      <div className="group">
        {TOOLS.map((t) => (
          <IconBtn key={t.id} icon={t.icon} title={t.title} active={tool === t.id} onClick={() => A.setTool(t.id)} />
        ))}
      </div>
      {tool === 'fill' ? (
        <div className="group">
          <span className="muted" style={{ marginRight: 4 }}>Fill</span>
          <Seg<FillMode>
            value={fillMode}
            onChange={(v) => setState({ fillMode: v })}
            options={[
              { id: 'mesh', label: 'Mesh', title: 'Fill every triangle of the texture set' },
              { id: 'island', label: 'UV Island', title: 'Fill the UV island under the cursor' },
              { id: 'triangle', label: 'Triangle', title: 'Fill the triangle under the cursor' },
            ]}
          />
          <span className="mini-slider" title="Fill opacity">
            <span className="ml">Opacity</span>
            <span className="ts">
              <Slider value={brush.opacity} onChange={(v) => setBrush({ opacity: v })} format={(v) => `${Math.round(v * 100)}%`} />
            </span>
          </span>
        </div>
      ) : (
        <div className="group">
          <span className="mini-slider" title="Brush size in screen pixels ([ / ])">
            <span className="ml">Size</span>
            <span className="ts">
              <Slider value={brush.size} min={1} max={600} step={1} onChange={(v) => setBrush({ size: v })} format={(v) => `${v}px`} />
            </span>
          </span>
          <span className="mini-slider" title="Opacity: maximum opacity of a stroke (number keys)">
            <span className="ml">Opacity</span>
            <span className="ts">
              <Slider value={brush.opacity} onChange={(v) => setBrush({ opacity: v })} format={(v) => `${Math.round(v * 100)}%`} />
            </span>
          </span>
          <span className="mini-slider" title="Flow: how much each dab adds">
            <span className="ml">Flow</span>
            <span className="ts">
              <Slider value={brush.flow} onChange={(v) => setBrush({ flow: v })} format={(v) => `${Math.round(v * 100)}%`} />
            </span>
          </span>
          <span className="mini-slider hide-narrow" title="Hardness (Shift+[ / Shift+])">
            <span className="ml">Hardness</span>
            <span className="ts">
              <Slider value={brush.hardness} onChange={(v) => setBrush({ hardness: v })} format={(v) => `${Math.round(v * 100)}%`} />
            </span>
          </span>
          <IconBtn icon={<FlipHorizontal2 />} title="Mirror symmetry (X axis)" active={brush.symmetryX} onClick={() => setBrush({ symmetryX: !brush.symmetryX })} />
        </div>
      )}
      <div className="group">
        <IconBtn
          icon={paintTarget === 'mask' ? <SquareDashed /> : <Layers2 />}
          label={paintTarget === 'mask' ? 'Mask' : 'Layer'}
          title="Paint target: layer content or layer mask (M)"
          active={paintTarget === 'mask'}
          onClick={() => setState((s) => ({ paintTarget: s.paintTarget === 'mask' ? 'content' : 'mask' }))}
        />
      </div>
      <div className="spacer" />
      <div className="group">
        <select value={view.displayMode} title="Viewport display mode (F1-F9)" onChange={(e) => setDisplay(e.target.value as typeof view.displayMode)}>
          {DISPLAY_MODES.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>
        <select className="env" value={view.environment} title="Lighting environment" onChange={(e) => setState((s) => ({ view: { ...s.view, environment: e.target.value } }))}>
          {envs.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>
        <IconBtn icon={<Grid3x3 />} title="Show grid" active={view.showGrid} onClick={() => setState((s) => ({ view: { ...s.view, showGrid: !s.view.showGrid } }))} />
        <IconBtn icon={<Box />} title="Show wireframe (W)" active={view.wireframe} onClick={() => setState((s) => ({ view: { ...s.view, wireframe: !s.view.wireframe } }))} />
        <IconBtn icon={<Focus />} title="Frame model (F)" onClick={() => runtime.viewport?.frame()} />
      </div>
      <div className="group">
        <IconBtn icon={<Download />} label="Export" title="Export textures (Ctrl+Shift+E)" disabled={!hasDoc} onClick={() => setState({ dialog: 'export' })} />
      </div>
    </div>
  );
}
