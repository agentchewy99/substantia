import { X, ImagePlus } from 'lucide-react';
import { PATTERNS, type ImageMapKey, type MaterialDef, type PatternId } from '../../core/types';
import { ColorSwatch, Row, Slider } from '../controls';
import { pickImageDataURL } from '../../state/actions';

/** Editor for all material parameters. `commit` is true when an edit is final (end of drag / discrete change). */
export function MaterialFields(props: { def: MaterialDef; onChange: (d: MaterialDef, commit: boolean, key: string) => void; showName?: boolean }) {
  const d = props.def;
  const set = <K extends keyof MaterialDef>(k: K, v: MaterialDef[K], commit = true) => props.onChange({ ...d, [k]: v }, commit, String(k));
  const isImage = d.pattern === 'image';
  const slider = (k: 'roughnessA' | 'roughnessB' | 'metallicA' | 'metallicB' | 'detail' | 'contrast' | 'height' | 'normalStrength', label: string, max = 1) => (
    <Row label={label}>
      <Slider value={d[k]} max={max} onChange={(v) => set(k, v, false)} onCommit={(v) => set(k, v, true)} />
    </Row>
  );
  const imgKeys: { k: ImageMapKey; label: string }[] = [
    { k: 'baseColor', label: 'Base Color' },
    { k: 'roughness', label: 'Roughness' },
    { k: 'metallic', label: 'Metallic' },
    { k: 'height', label: 'Height' },
    { k: 'normal', label: 'Normal (GL)' },
  ];
  return (
    <>
      {props.showName && (
        <Row label="Name">
          <input type="text" value={d.name} style={{ flex: 1 }} onChange={(e) => set('name', e.target.value, false)} onBlur={(e) => set('name', e.target.value, true)} />
        </Row>
      )}
      <Row label="Pattern">
        <select value={d.pattern} style={{ flex: 1 }} onChange={(e) => set('pattern', e.target.value as PatternId)}>
          {PATTERNS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </Row>
      {isImage ? (
        <>
          {imgKeys.map(({ k, label }) => (
            <Row key={k} label={label}>
              <span className="img-slot">
                {d.images?.[k] ? <img src={d.images[k]} /> : <span className="muted">none</span>}
                <button
                  className="btn"
                  title="Load an image file"
                  onClick={async () => {
                    const url = await pickImageDataURL(`Choose ${label} map`);
                    if (url) set('images', { ...(d.images ?? {}), [k]: url });
                  }}
                >
                  <ImagePlus />
                </button>
                {d.images?.[k] && (
                  <button
                    className="btn"
                    title="Remove"
                    onClick={() => {
                      const next = { ...(d.images ?? {}) };
                      delete next[k];
                      set('images', next);
                    }}
                  >
                    <X />
                  </button>
                )}
              </span>
            </Row>
          ))}
          <Row label="Tint">
            <ColorSwatch value={d.colorA} onChange={(c) => set('colorA', c, false)} onCommit={(c) => set('colorA', c, true)} />
            <span className="hint">multiplies the base color map</span>
          </Row>
          <Row label="Rough. mult." title="0.5 = unchanged">
            <Slider value={d.roughnessA} onChange={(v) => set('roughnessA', v, false)} onCommit={(v) => set('roughnessA', v, true)} />
          </Row>
          <Row label="Metal mult." title="0.5 = unchanged">
            <Slider value={d.metallicA} onChange={(v) => set('metallicA', v, false)} onCommit={(v) => set('metallicA', v, true)} />
          </Row>
          <Row label="Repeats">
            <Slider value={d.scale} min={0.1} max={64} step={0.1} onChange={(v) => set('scale', v, false)} onCommit={(v) => set('scale', v, true)} />
          </Row>
          {slider('height', 'Height')}
          {slider('normalStrength', 'Normal str.', 4)}
        </>
      ) : (
        <>
          <Row label="Color A">
            <ColorSwatch value={d.colorA} onChange={(c) => set('colorA', c, false)} onCommit={(c) => set('colorA', c, true)} />
            <span className="hint" style={{ marginLeft: 'auto' }}>Color B</span>
            <ColorSwatch value={d.colorB} onChange={(c) => set('colorB', c, false)} onCommit={(c) => set('colorB', c, true)} />
          </Row>
          {slider('roughnessA', 'Roughness A')}
          {slider('roughnessB', 'Roughness B')}
          {slider('metallicA', 'Metallic A')}
          {slider('metallicB', 'Metallic B')}
          {d.pattern !== 'uniform' && (
            <>
              <Row label="Scale">
                <Slider value={d.scale} min={0.1} max={120} step={0.1} onChange={(v) => set('scale', v, false)} onCommit={(v) => set('scale', v, true)} />
              </Row>
              {slider('detail', 'Detail')}
              {slider('contrast', 'Contrast')}
              {slider('height', 'Height')}
              {slider('normalStrength', 'Normal str.', 4)}
              <Row label="Seed">
                <Slider value={d.seed} min={0} max={100} step={1} onChange={(v) => set('seed', v, false)} onCommit={(v) => set('seed', v, true)} />
              </Row>
            </>
          )}
        </>
      )}
    </>
  );
}
