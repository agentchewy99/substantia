import { useMemo, useState } from 'react';
import { Search, Plus, Upload, Download, Layers, Brush } from 'lucide-react';
import { useStore, setState, activeLayer, toast } from '../../state/store';
import * as A from '../../state/actions';
import { BUILTIN_MATERIALS, MATERIAL_CATEGORIES } from '../../core/materials';
import type { MaterialDef } from '../../core/types';
import { IconBtn, useContextMenu } from '../controls';
import { usePreview } from '../hooks';

export function MaterialsPanel() {
  const custom = useStore((s) => s.customMaterials);
  const selected = useStore((s) => s.selectedMaterialId);
  const [cat, setCat] = useState<string>('All');
  const [q, setQ] = useState('');
  const [menu, openMenu] = useContextMenu();
  const all = useMemo(() => [...BUILTIN_MATERIALS, ...custom], [custom]);
  const list = all.filter((m) => (cat === 'All' || m.category === cat) && (!q || m.name.toLowerCase().includes(q.toLowerCase())));
  const sel = all.find((m) => m.id === selected) ?? null;

  const itemMenu = (m: MaterialDef) => {
    const layer = activeLayer();
    return [
      { label: 'Apply to Model (new fill layer)', action: () => A.addFillLayer(m) },
      { label: 'Replace Material of Selected Fill Layer', disabled: layer?.type !== 'fill', action: () => layer && A.applyMaterialToFill(layer.id, m) },
      { label: 'Use as Brush Material', action: () => useAsBrush(m) },
      { separator: true },
      { label: 'Duplicate as Custom Material…', action: () => A.newCustomMaterial(m) },
      { label: 'Edit…', disabled: !!m.builtin, action: () => A.editCustomMaterial(m) },
      { label: 'Export Material…', action: () => void A.exportMaterial(m) },
      { label: 'Delete', disabled: !!m.builtin, action: () => void A.deleteCustomMaterial(m.id) },
    ];
  };

  return (
    <div>
      <div className="panel-toolbar">
        <IconBtn small icon={<Layers />} title="Apply selected material to the model as a fill layer" disabled={!sel} onClick={() => sel && A.addFillLayer(sel)} />
        <IconBtn small icon={<Brush />} title="Paint with the selected material" disabled={!sel} onClick={() => sel && useAsBrush(sel)} />
        <span className="grow" />
        <IconBtn small icon={<Plus />} title="New custom material" onClick={() => A.newCustomMaterial(sel?.builtin ? null : null)} />
        <IconBtn small icon={<Upload />} title="Import materials (.smat)" onClick={() => void A.importMaterials()} />
        <IconBtn small icon={<Download />} title="Export selected material" disabled={!sel} onClick={() => sel && void A.exportMaterial(sel)} />
      </div>
      <div className="search">
        <Search />
        <input type="text" placeholder="Search materials" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
      </div>
      <div className="chips">
        {['All', ...MATERIAL_CATEGORIES].map((c) => (
          <span key={c} className={`chip${cat === c ? ' on' : ''}`} onClick={() => setCat(c)}>
            {c}
          </span>
        ))}
      </div>
      <div className="mat-grid">
        {list.map((m) => (
          <MatItem
            key={m.id}
            def={m}
            selected={m.id === selected}
            onSelect={() => setState({ selectedMaterialId: m.id })}
            onApply={() => A.addFillLayer(m)}
            onMenu={(e) => {
              setState({ selectedMaterialId: m.id });
              openMenu(e, itemMenu(m));
            }}
          />
        ))}
        {!list.length && <div className="empty" style={{ gridColumn: '1 / -1' }}>{cat === 'Custom' ? 'No custom materials yet. Click + to create one.' : 'No materials match.'}</div>}
      </div>
      <div className="hint" style={{ padding: '0 10px 12px' }}>Double-click a material to apply it as a fill layer. Right-click for more options.</div>
      {menu}
    </div>
  );
}

function useAsBrush(m: MaterialDef) {
  setState((s) => ({ paint: { ...s.paint, source: 'material', materialId: m.id }, tool: 'paint' }));
  toast(`Brush now paints "${m.name}" in all enabled channels.`, 'info');
}

function MatItem(props: { def: MaterialDef; selected: boolean; onSelect: () => void; onApply: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const url = usePreview(props.def);
  return (
    <div
      className={`mat-item${props.selected ? ' sel' : ''}`}
      title={`${props.def.name} (${props.def.category})`}
      onClick={props.onSelect}
      onDoubleClick={props.onApply}
      onContextMenu={props.onMenu}
    >
      <div className="thumb">{url ? <img src={url} draggable={false} /> : <span className="muted">{'…'}</span>}</div>
      <div className="name">{props.def.name}</div>
    </div>
  );
}
