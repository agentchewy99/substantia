import { Box, RefreshCw, Sun, Trash2 } from 'lucide-react';
import { useStore } from '../../state/store';
import * as A from '../../state/actions';
import { engine } from '../../engine/Engine';
import { Row, Section } from '../controls';

export const RESOLUTIONS = [256, 512, 1024, 2048, 4096];

export function TextureSetsPanel() {
  const doc = useStore((s) => s.doc);
  const activeSetId = useStore((s) => s.activeSetId);
  const modelInfo = useStore((s) => s.modelInfo);
  const stats = useStore((s) => s.modelStats);
  const aoBaked = useStore((s) => s.aoBaked);
  if (!doc) return <div className="empty">No project open.</div>;
  const active = doc.textureSets.find((t) => t.id === activeSetId);

  return (
    <div>
      <Section title="Texture Sets">
        {doc.textureSets.map((t) => (
          <div
            key={t.id}
            className={`layer${t.id === activeSetId ? ' sel' : ''}`}
            style={{ height: 34, borderRadius: 3 }}
            onClick={() => A.selectTextureSet(t.id)}
            title="Click to make this the active texture set (layers are per texture set)"
          >
            <span className="eye"><Box /></span>
            <span className="info">
              <span className="nm">{t.name}</span>
              <span className="sub">{t.resolution} × {t.resolution} · {countLayers(t.layers)} layer(s){aoBaked[t.id] ? ' · AO baked' : ''}</span>
            </span>
          </div>
        ))}
      </Section>
      {active && (
        <Section title={`Settings: ${active.name}`}>
          <Row label="Resolution" title="Changing the resolution resamples every layer of this texture set">
            <select
              value={active.resolution}
              style={{ flex: 1 }}
              onChange={async (e) => {
                const res = Number(e.target.value);
                const r = await window.api.messageBox({
                  type: 'question',
                  message: `Change "${active.name}" to ${res} × ${res}?`,
                  detail: 'All layer textures and masks are resampled. Undo history will be cleared.' + (res >= 4096 ? '\n\n4096 uses about 64 MB of video memory per layer channel.' : ''),
                  buttons: ['Change Resolution', 'Cancel'],
                  defaultId: 0,
                  cancelId: 1,
                });
                if (r === 0) A.changeResolution(active.id, res);
              }}
            >
              {RESOLUTIONS.map((r) => (
                <option key={r} value={r}>{r} × {r}</option>
              ))}
            </select>
          </Row>
          <Row label="Ambient occl.">
            <button className="btn" onClick={() => void A.bakeAOActive()}>
              <Sun /> {aoBaked[active.id] ? 'Rebake AO' : 'Bake AO'}
            </button>
            {aoBaked[active.id] && (
              <button className="btn" title="Remove baked AO" onClick={() => { const s = engine.sets.get(active.id); if (s) engine.clearAO(s); }}>
                <Trash2 />
              </button>
            )}
          </Row>
          <div className="hint">AO is baked on the GPU from 160 directions. It is shown in the viewport, used by AO masks and exported as the Ambient Occlusion / ORM maps.</div>
        </Section>
      )}
      <Section title="Mesh">
        <Row label="Source">{modelInfo ? <span title={modelInfo.name}>{modelInfo.name}</span> : '-'}</Row>
        <Row label="Triangles">{stats ? stats.triangles.toLocaleString() : '-'}</Row>
        <Row label="UVs">{stats?.unwrapped.length ? `auto-generated (${stats.unwrapped.length} set(s))` : 'from model'}</Row>
        <button className="btn" onClick={() => void A.reimportMesh()}>
          <RefreshCw /> Reimport Mesh…
        </button>
        <div className="hint">Reimport keeps the layers of texture sets whose material names still exist.</div>
      </Section>
    </div>
  );
}

function countLayers(ls: { type: string; children?: unknown[] }[]): number {
  let n = 0;
  for (const l of ls) {
    n++;
    if (l.type === 'folder') n += countLayers(l.children as never);
  }
  return n;
}
