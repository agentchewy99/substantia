import { Eye } from 'lucide-react';
import { useStore, setState, getState, activeLayer } from '../../state/store';
import { CHANNELS, CHANNEL_LABEL, type ChannelId, type PaintValues } from '../../core/types';
import { Check, ColorSwatch, Row, Seg, Slider } from '../controls';
import { setDisplay } from '../commands';
import { materialById } from '../../core/library';
import { usePreview } from '../hooks';

/** Bottom panel: per-channel brush values ("material controls") and channel views. */
export function ChannelsPanel() {
  const paint = useStore((s) => s.paint);
  const display = useStore((s) => s.view.displayMode);
  const paintTarget = useStore((s) => s.paintTarget);
  const maskValue = useStore((s) => s.maskValue);
  const tool = useStore((s) => s.tool);
  useStore((s) => s.activeLayerId);
  useStore((s) => s.doc);
  const layer = activeLayer();
  const onMask = !!layer?.mask && (paintTarget === 'mask' || layer.type !== 'paint');
  const set = (patch: Partial<PaintValues>) => setState((s) => ({ paint: { ...s.paint, ...patch } }));
  const enable = (c: ChannelId, v: boolean) => set({ enabled: { ...paint.enabled, [c]: v } });
  const mat = materialById(paint.materialId);
  const matUrl = usePreview(paint.source === 'material' ? mat : null);

  const card = (c: ChannelId, body: React.ReactNode) => (
    <div key={c} className={`chcard${paint.enabled[c] && !onMask ? '' : ' off'}`}>
      <div className="head">
        <Check checked={paint.enabled[c]} onChange={(v) => enable(c, v)} title={`Paint into ${CHANNEL_LABEL[c]}`} />
        <span>{CHANNEL_LABEL[c]}</span>
        <span className="sp" />
        <span className={`view${display === c ? ' on' : ''}`} title={`View ${CHANNEL_LABEL[c]} in the viewport`} onClick={() => setDisplay(display === c ? 'material' : c)}>
          <Eye />
        </span>
      </div>
      {paint.source === 'material' ? <div className="hint">from material</div> : body}
      {layer && !layer.channels[c] && <div className="hint" style={{ color: 'var(--warn)' }}>disabled on active layer</div>}
    </div>
  );

  return (
    <div className="channels">
      <div className="chcard source">
        <div className="head">{tool === 'erase' ? 'Eraser' : 'Brush Source'}</div>
        <Seg<'uniform' | 'material'>
          value={paint.source}
          onChange={(v) => set({ source: v, materialId: v === 'material' ? paint.materialId ?? useStoreSel() : paint.materialId })}
          options={[
            { id: 'uniform', label: 'Values' },
            { id: 'material', label: 'Material' },
          ]}
        />
        {paint.source === 'material' ? (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {matUrl && <img src={matUrl} style={{ width: 34, height: 34, borderRadius: 3 }} />}
            <span className="hint">{mat ? mat.name : 'Select a material in the Materials panel and choose "Use as Brush Material".'}</span>
          </div>
        ) : (
          <span className="hint">Paints the values set in each channel card.</span>
        )}
      </div>
      {onMask && (
        <div className="chcard mask-card">
          <div className="head">Mask Value</div>
          <Row label="Value">
            <Slider value={maskValue} onChange={(v) => setState({ maskValue: v })} />
          </Row>
          <div style={{ display: 'flex', gap: 4 }}>
            <button className="btn" style={{ flex: 1 }} onClick={() => setState({ maskValue: 1 })}>White</button>
            <button className="btn" style={{ flex: 1 }} onClick={() => setState({ maskValue: 0 })}>Black</button>
          </div>
          <span className="hint">Painting the mask of "{layer!.name}"</span>
        </div>
      )}
      {CHANNELS.map((c) => {
        switch (c) {
          case 'baseColor':
            return card(c, (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <ColorSwatch value={paint.color} onChange={(col) => set({ color: col })} />
                <span className="hint" style={{ fontFamily: 'var(--mono)' }}>
                  {paint.color.map((v) => Math.round(v * 255)).join(', ')}
                </span>
              </div>
            ));
          case 'roughness':
            return card(c, <Slider value={paint.roughness} onChange={(v) => set({ roughness: v })} />);
          case 'metallic':
            return card(c, <Slider value={paint.metallic} onChange={(v) => set({ metallic: v })} />);
          case 'height':
            return card(c, (
              <>
                <Slider value={paint.height} min={-1} max={1} onChange={(v) => set({ height: v })} />
                <span className="hint">+ raises, − carves</span>
              </>
            ));
          case 'normal':
            return card(c, (
              <>
                <Slider value={paint.normalTilt[0]} min={-1} max={1} title="Tilt X" format={(v) => `X ${v.toFixed(2)}`} onChange={(v) => set({ normalTilt: [v, paint.normalTilt[1]] })} />
                <Slider value={paint.normalTilt[1]} min={-1} max={1} title="Tilt Y" format={(v) => `Y ${v.toFixed(2)}`} onChange={(v) => set({ normalTilt: [paint.normalTilt[0], v] })} />
              </>
            ));
        }
      })}
    </div>
  );
}

function useStoreSel() {
  return getState().selectedMaterialId;
}
