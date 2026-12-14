import { Eraser, FlipVertical2, Sun, Trash2, Save, Square, SquareDashed, Move } from 'lucide-react';
import { editSticker } from '../../state/stickers';
import { useStore, setLayerProps, setState } from '../../state/store';
import * as A from '../../state/actions';
import { BLEND_MODES, CHANNELS, CHANNEL_LABEL, type BlendMode, type Layer, type MaterialDef, type Projection } from '../../core/types';
import { Check, Row, Section, Seg, Slider } from '../controls';
import { MaterialFields } from './MaterialFields';
import { usePreview } from '../hooks';
import { BUILTIN_MATERIALS } from '../../core/materials';

export function PropertiesPanel() {
  const doc = useStore((s) => s.doc);
  const activeSetId = useStore((s) => s.activeSetId);
  const activeId = useStore((s) => s.activeLayerId);
  const paintTarget = useStore((s) => s.paintTarget);
  const custom = useStore((s) => s.customMaterials);
  const set = doc?.textureSets.find((t) => t.id === activeSetId);
  const layer = set && activeId ? find(set.layers, activeId) : null;
  if (!layer) return <div className="empty">Select a layer to edit its properties.</div>;
  const id = layer.id;

  return (
    <div>
      <Section title="Layer">
        <Row label="Name">
          <input key={id} type="text" defaultValue={layer.name} style={{ flex: 1 }} onBlur={(e) => e.target.value !== layer.name && A.renameLayer(id, e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        </Row>
        <Row label="Type">
          <span className="muted">{layer.type === 'paint' ? 'Paint layer' : layer.type === 'fill' ? 'Fill layer (procedural material)' : 'Folder'}</span>
        </Row>
        <Row label="Blend mode">
          <select value={layer.blend} style={{ flex: 1 }} onChange={(e) => setLayerProps(id, { blend: e.target.value as BlendMode }, 'Blend Mode')}>
            {BLEND_MODES.map((b) => (
              <option key={b.id} value={b.id}>{b.label}</option>
            ))}
          </select>
        </Row>
        <Row label="Opacity">
          <Slider value={layer.opacity} onChange={(v) => setLayerProps(id, { opacity: v }, 'Layer Opacity', `opacity:${id}`)} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
        <Row label="Visible">
          <Check checked={layer.visible} onChange={(v) => setLayerProps(id, { visible: v }, v ? 'Show Layer' : 'Hide Layer')} />
        </Row>
        <div className="lbl muted" style={{ marginTop: 2 }}>Affected channels</div>
        <div className="checklist">
          {CHANNELS.map((c) => (
            <Check key={c} label={CHANNEL_LABEL[c]} checked={layer.channels[c]} onChange={(v) => setLayerProps(id, (l) => void (l.channels[c] = v), `${v ? 'Enable' : 'Disable'} ${CHANNEL_LABEL[c]}`)} />
          ))}
        </div>
        <Check
          label="Combine normals (detail blending)"
          title="When off, this layer's normal replaces the normals below it"
          checked={layer.normalCombine}
          onChange={(v) => setLayerProps(id, { normalCombine: v }, 'Normal Blending')}
        />
        {layer.type === 'paint' && (
          <button className="btn" onClick={() => (A.selectLayer(id, 'content'), A.clearLayer(id))}>
            <Eraser /> Clear Layer Pixels
          </button>
        )}
      </Section>

      {layer.type === 'fill' && <FillSection layer={layer} custom={custom} />}

      {layer.type === 'paint' && layer.sticker && (
        <Section title="Sticker">
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <img src={layer.sticker.image} style={{ width: 56, height: 56, objectFit: 'contain', background: 'var(--bg1)', borderRadius: 4 }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
              <button className="btn primary" onClick={() => void editSticker(id)} title="Show the sticker handles again (T)">
                <Move /> Move / Resize Sticker
              </button>
              <span className="hint">Re-opens the placement from the view it was projected from. Moving re-projects the image, so use a mask (not the eraser) to hide parts permanently.</span>
            </div>
          </div>
        </Section>
      )}

      <Section title="Mask">
        {!layer.mask ? (
          <>
            <div className="hint">Masks control where the layer is visible. Paint white to reveal and black (or the eraser) to hide.</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button className="btn" onClick={() => A.addMask(id, 'white')}><Square /> White Mask</button>
              <button className="btn" onClick={() => A.addMask(id, 'black')}><SquareDashed /> Black Mask</button>
              <button className="btn" onClick={() => A.addMask(id, 'ao')}><Sun /> From AO</button>
            </div>
          </>
        ) : (
          <>
            <Row label="Paint target">
              <Seg<'content' | 'mask'>
                value={paintTarget}
                onChange={(v) => setState({ paintTarget: v })}
                options={[
                  { id: 'content', label: 'Layer' },
                  { id: 'mask', label: 'Mask' },
                ]}
              />
            </Row>
            <Row label="Enabled">
              <Check checked={layer.mask.enabled} onChange={(v) => setLayerProps(id, (l) => void (l.mask && (l.mask.enabled = v)), 'Toggle Mask')} />
            </Row>
            <Row label="Invert">
              <Check checked={layer.mask.inverted} onChange={(v) => setLayerProps(id, (l) => void (l.mask && (l.mask.inverted = v)), 'Invert Mask Display')} />
            </Row>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button className="btn" onClick={() => A.fillMask(id, 1)}><Square /> Fill White</button>
              <button className="btn" onClick={() => A.fillMask(id, 0)}><SquareDashed /> Fill Black</button>
              <button className="btn" onClick={() => A.invertMaskPixels(id)}><FlipVertical2 /> Invert Pixels</button>
              <button className="btn" onClick={() => A.maskFromAO(id)}><Sun /> From AO</button>
              <button className="btn danger" onClick={() => A.removeMask(id)}><Trash2 /> Remove</button>
            </div>
          </>
        )}
      </Section>
    </div>
  );
}

function FillSection(props: { layer: Extract<Layer, { type: 'fill' }>; custom: MaterialDef[] }) {
  const { layer } = props;
  const id = layer.id;
  const url = usePreview(layer.material);
  const all = [...BUILTIN_MATERIALS, ...props.custom];
  const onMat = (d: MaterialDef, _commit: boolean, key: string) =>
    setLayerProps(id, (l) => {
      if (l.type === 'fill') l.material = d;
    }, 'Edit Fill Material', `mat:${id}:${key}`);
  return (
    <>
      <Section title="Fill Material">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <div style={{ width: 64, height: 64, borderRadius: 4, overflow: 'hidden', background: 'var(--bg1)', flex: '0 0 64px' }}>{url && <img src={url} style={{ width: 64, height: 64 }} />}</div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <select
              value=""
              onChange={(e) => {
                const m = all.find((x) => x.id === e.target.value);
                if (m) A.applyMaterialToFill(id, m);
              }}
            >
              <option value="">Replace with library material…</option>
              {all.map((m) => (
                <option key={m.id} value={m.id}>{m.category} / {m.name}</option>
              ))}
            </select>
            <button className="btn" onClick={() => A.saveFillLayerAsMaterial(id)}><Save /> Save to Library…</button>
          </div>
        </div>
        <MaterialFields def={layer.material} onChange={onMat} />
      </Section>
      <Section title="Placement">
        <Row label="Projection">
          <Seg<Projection>
            value={layer.projection}
            onChange={(v) => setLayerProps(id, (l) => void (l.type === 'fill' && (l.projection = v)), 'Fill Projection')}
            options={[
              { id: 'triplanar', label: 'Tri-planar / 3D', title: 'Seamless across UV seams' },
              { id: 'uv', label: 'UV', title: 'Follow the mesh UV layout' },
            ]}
          />
        </Row>
        <Row label="Tiling">
          <Slider value={layer.tiling} min={0.05} max={10} step={0.05} onChange={(v) => setLayerProps(id, (l) => void (l.type === 'fill' && (l.tiling = v)), 'Fill Tiling', `tiling:${id}`)} />
        </Row>
        <Row label="Rotation">
          <Slider value={layer.rotation} min={-180} max={180} step={1} format={(v) => `${v}°`} onChange={(v) => setLayerProps(id, (l) => void (l.type === 'fill' && (l.rotation = v)), 'Fill Rotation', `rot:${id}`)} />
        </Row>
        <Row label="Offset U">
          <Slider value={layer.offset[0]} min={-1} max={1} onChange={(v) => setLayerProps(id, (l) => void (l.type === 'fill' && (l.offset = [v, l.offset[1]])), 'Fill Offset', `offu:${id}`)} />
        </Row>
        <Row label="Offset V">
          <Slider value={layer.offset[1]} min={-1} max={1} onChange={(v) => setLayerProps(id, (l) => void (l.type === 'fill' && (l.offset = [l.offset[0], v])), 'Fill Offset', `offv:${id}`)} />
        </Row>
      </Section>
    </>
  );
}

function find(layers: Layer[], id: string): Layer | null {
  for (const l of layers) {
    if (l.id === id) return l;
    if (l.type === 'folder') {
      const r = find(l.children, id);
      if (r) return r;
    }
  }
  return null;
}
