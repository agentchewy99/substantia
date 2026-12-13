import { useEffect, useRef, useState } from 'react';
import { Save, ImagePlus, Trash2 } from 'lucide-react';
import { useStore, setState } from '../../state/store';
import * as A from '../../state/actions';
import { BRUSH_TYPES, type BrushSettings, type BrushType } from '../../core/types';
import { Check, IconBtn, Row, Section, Slider, useContextMenu } from '../controls';

/** Draws a CPU approximation of a brush tip for the preset list. */
function BrushTip(props: { brush: BrushSettings }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext('2d')!;
    const S = 46;
    c.width = S;
    c.height = S;
    const img = ctx.createImageData(S, S);
    const b = props.brush;
    const h = Math.min(0.995, b.hardness);
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const qx = (x - S / 2 + 0.5) / (S / 2 - 3);
        const qy = (y - S / 2 + 0.5) / (S / 2 - 3);
        const d = Math.hypot(qx, qy);
        const sm = (e0: number, e1: number, v: number) => {
          const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
          return t * t * (3 - 2 * t);
        };
        let a = 0;
        switch (b.type) {
          case 'round': a = 1 - sm(Math.max(h, 0.85), 1, d); break;
          case 'soft': a = 1 - sm(h * 0.9, 1, d); break;
          case 'airbrush': a = d < 1 ? Math.exp(-d * d * (3 + h * 8)) : 0; break;
          case 'square': a = 1 - sm(Math.max(h, 0.6), 1, Math.max(Math.abs(qx), Math.abs(qy))); break;
          case 'splatter': a = (1 - sm(h * 0.8, 1, d)) * (rnd() > 0.55 - (1 - d) * 0.3 ? 1 : 0); break;
          case 'spray': a = d < 1 && rnd() > 0.93 ? 1 : 0; break;
          case 'chalk': a = (1 - sm(Math.max(h, 0.5), 1, d)) * (rnd() > 0.4 ? 1 : 0.2); break;
          case 'alpha': a = d < 1 ? 0.6 : 0; break;
        }
        const i = (y * S + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 235;
        img.data[i + 3] = Math.round(a * b.flow * 255 + (a > 0 ? 30 : 0));
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [props.brush]);
  return <canvas ref={ref} />;
}

export function BrushesPanel() {
  const brush = useStore((s) => s.brush);
  const presets = useStore((s) => s.brushPresets);
  const [menu, openMenu] = useContextMenu();
  const [name, setName] = useState('');
  const set = (patch: Partial<BrushSettings>) => setState((s) => ({ brush: { ...s.brush, ...patch } }));
  const all = [...A.BUILTIN_BRUSH_PRESETS, ...presets];
  const sameAs = (p: BrushSettings) => p.type === brush.type && p.hardness === brush.hardness && p.flow === brush.flow && p.spacing === brush.spacing && p.size === brush.size;

  return (
    <div>
      <div className="brush-list">
        {all.map((p) => (
          <div
            key={p.id}
            className={`brush-item${sameAs(p.brush) ? ' sel' : ''}`}
            title={p.name}
            onClick={() => A.applyBrushPreset(p)}
            onContextMenu={(e) =>
              openMenu(e, [
                { label: 'Use Preset', action: () => A.applyBrushPreset(p) },
                { label: 'Delete Preset', disabled: !!p.builtin, action: () => A.deleteBrushPreset(p.id) },
              ])
            }
          >
            <BrushTip brush={p.brush} />
            <span className="name">{p.name}</span>
          </div>
        ))}
      </div>
      <Section title="Brush Properties">
        <Row label="Type">
          <select value={brush.type} style={{ flex: 1 }} onChange={(e) => set({ type: e.target.value as BrushType })}>
            {BRUSH_TYPES.map((t) => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
          </select>
          <IconBtn small icon={<ImagePlus />} title="Import a custom brush alpha image" onClick={() => void A.importBrushAlpha()} />
        </Row>
        {brush.type === 'alpha' && !brush.alphaImage && <div className="hint">Import a grayscale image to use as the brush alpha.</div>}
        {brush.type === 'alpha' && brush.alphaImage && (
          <Row label="Alpha">
            <img src={brush.alphaImage} style={{ width: 40, height: 40, borderRadius: 3, background: '#000' }} />
          </Row>
        )}
        <Row label="Size">
          <Slider value={brush.size} min={1} max={600} step={1} onChange={(v) => set({ size: v })} format={(v) => `${v}px`} />
        </Row>
        <Row label="Opacity">
          <Slider value={brush.opacity} onChange={(v) => set({ opacity: v })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row label="Flow">
          <Slider value={brush.flow} onChange={(v) => set({ flow: v })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row label="Hardness">
          <Slider value={brush.hardness} onChange={(v) => set({ hardness: v })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row label="Spacing">
          <Slider value={brush.spacing} min={0.02} max={2} onChange={(v) => set({ spacing: v })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row label="Angle">
          <Slider value={brush.angle} min={-180} max={180} step={1} onChange={(v) => set({ angle: v })} format={(v) => `${v}°`} />
        </Row>
        <Row label="Angle jitter">
          <Slider value={brush.angleJitter} onChange={(v) => set({ angleJitter: v })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row label="Size jitter">
          <Slider value={brush.sizeJitter} onChange={(v) => set({ sizeJitter: v })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Check label="Follow stroke direction" checked={brush.followPath} onChange={(v) => set({ followPath: v })} />
        <Check label="Pen pressure controls size" checked={brush.pressureSize} onChange={(v) => set({ pressureSize: v })} />
        <Check label="Pen pressure controls flow" checked={brush.pressureFlow} onChange={(v) => set({ pressureFlow: v })} />
        <Check label="Back-face culling (don't paint through)" checked={brush.backfaceCulling} onChange={(v) => set({ backfaceCulling: v })} />
        <Check label="Mirror symmetry (X axis)" checked={brush.symmetryX} onChange={(v) => set({ symmetryX: v })} />
      </Section>
      <Section title="Save Preset" defaultOpen={false}>
        <Row label="Name">
          <input type="text" value={name} placeholder="My brush" style={{ flex: 1 }} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          <IconBtn small icon={<Save />} title="Save current brush as a preset" onClick={() => (A.saveBrushPreset(name), setName(''))} />
        </Row>
        {presets.length > 0 && (
          <div className="hint">
            {presets.length} custom preset(s). Right-click a preset to delete it. <Trash2 size={11} />
          </div>
        )}
      </Section>
      {menu}
    </div>
  );
}
