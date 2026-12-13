import { ImagePlus, Camera, RotateCcw } from 'lucide-react';
import { useStore, setState, DEFAULT_VIEW } from '../../state/store';
import * as A from '../../state/actions';
import { ENV_PRESETS } from '../../engine/Environments';
import { runtime } from '../../engine/runtime';
import type { ViewSettings } from '../../core/types';
import { Check, Row, Section, Seg, Slider, hexToRgb, rgbToHex, ColorSwatch } from '../controls';
import { DISPLAY_MODES } from '../commands';

export function DisplayPanel() {
  const v = useStore((s) => s.view);
  const set = (patch: Partial<ViewSettings>) => setState((s) => ({ view: { ...s.view, ...patch } }));
  const envs = [...ENV_PRESETS, ...(runtime.viewport?.customEnvironmentList ?? [])];
  return (
    <div>
      <Section title="Environment Lighting">
        <Row label="HDRI">
          <select value={v.environment} style={{ flex: 1 }} onChange={(e) => set({ environment: e.target.value })}>
            {envs.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
          <button className="btn" title="Import an .hdr or .exr environment map" onClick={() => void A.importEnvironment()}>
            <ImagePlus />
          </button>
        </Row>
        <Row label="Rotation">
          <Slider value={v.envRotation} min={-180} max={180} step={1} format={(x) => `${x}°`} onChange={(x) => set({ envRotation: x })} />
        </Row>
        <Row label="Intensity">
          <Slider value={v.envIntensity} min={0} max={4} onChange={(x) => set({ envIntensity: x })} />
        </Row>
        <Row label="Exposure">
          <Slider value={v.exposure} min={0.1} max={4} onChange={(x) => set({ exposure: x })} />
        </Row>
        <Row label="Tone mapping">
          <select value={v.toneMapping} style={{ flex: 1 }} onChange={(e) => set({ toneMapping: e.target.value as ViewSettings['toneMapping'] })}>
            <option value="agx">AgX</option>
            <option value="aces">ACES Filmic</option>
            <option value="neutral">Khronos Neutral</option>
            <option value="none">None (linear)</option>
          </select>
        </Row>
        <Row label="Background">
          <Seg<ViewSettings['background']>
            value={v.background}
            onChange={(x) => set({ background: x })}
            options={[
              { id: 'blurred', label: 'Blurred' },
              { id: 'environment', label: 'Sharp' },
              { id: 'color', label: 'Color' },
            ]}
          />
          {v.background === 'color' && <ColorSwatch value={hexToRgb(v.backgroundColor) ?? [0.16, 0.16, 0.18]} onChange={(c) => set({ backgroundColor: rgbToHex(c) })} />}
        </Row>
      </Section>
      <Section title="Viewport">
        <Row label="Display">
          <select value={v.displayMode} style={{ flex: 1 }} onChange={(e) => set({ displayMode: e.target.value as ViewSettings['displayMode'] })}>
            {DISPLAY_MODES.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
        </Row>
        <Row label="Field of view">
          <Slider value={v.fov} min={10} max={100} step={1} format={(x) => `${x}°`} onChange={(x) => set({ fov: x })} />
        </Row>
        <Row label="Height relief">
          <Slider value={v.bumpScale} min={0} max={5} onChange={(x) => set({ bumpScale: x })} title="Strength of the height channel shown as bump in the viewport" />
        </Row>
        <Row label="AO strength">
          <Slider value={v.aoIntensity} min={0} max={1} onChange={(x) => set({ aoIntensity: x })} />
        </Row>
        <Check label="Show grid" checked={v.showGrid} onChange={(x) => set({ showGrid: x })} />
        <Check label="Show wireframe" checked={v.wireframe} onChange={(x) => set({ wireframe: x })} />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => runtime.viewport?.frame()}>Frame Model</button>
          <button className="btn" onClick={() => runtime.viewport?.resetCamera()}><RotateCcw /> Reset Camera</button>
          <button className="btn" onClick={() => void A.saveScreenshot()}><Camera /> Screenshot</button>
          <button className="btn" onClick={() => set({ ...DEFAULT_VIEW, displayMode: v.displayMode })}>Reset Display</button>
        </div>
      </Section>
    </div>
  );
}
