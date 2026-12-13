import { useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useStore, setState, PANEL_TITLES, type DockId, type PanelId } from '../state/store';

let draggingPanel: PanelId | null = null;

function movePanel(panel: PanelId, to: DockId) {
  setState((s) => {
    const layout = JSON.parse(JSON.stringify(s.layout)) as typeof s.layout;
    for (const d of Object.keys(layout.docks) as DockId[]) {
      const dock = layout.docks[d];
      dock.panels = dock.panels.filter((p) => p !== panel);
      if (dock.active === panel) dock.active = dock.panels[0] ?? null;
    }
    layout.docks[to].panels.push(panel);
    layout.docks[to].active = panel;
    return { layout };
  });
}

export function Dock(props: { id: DockId; render: (p: PanelId) => ReactNode; style?: React.CSSProperties }) {
  const dock = useStore((s) => s.layout.docks[props.id]);
  const [over, setOver] = useState(false);
  const active = dock.active && dock.panels.includes(dock.active) ? dock.active : dock.panels[0];
  const setActive = (p: PanelId) =>
    setState((s) => ({ layout: { ...s.layout, docks: { ...s.layout.docks, [props.id]: { ...s.layout.docks[props.id], active: p } } } }));
  const close = (p: PanelId) =>
    setState((s) => {
      const d = s.layout.docks[props.id];
      const panels = d.panels.filter((x) => x !== p);
      return { layout: { ...s.layout, docks: { ...s.layout.docks, [props.id]: { panels, active: d.active === p ? panels[0] ?? null : d.active } } } };
    });
  return (
    <div
      className={`dock${over ? ' drop-target' : ''}`}
      style={props.style}
      onDragOver={(e) => {
        if (!draggingPanel) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!draggingPanel) return;
        e.preventDefault();
        movePanel(draggingPanel, props.id);
        draggingPanel = null;
      }}
    >
      <div className="tabs">
        {dock.panels.map((p) => (
          <div
            key={p}
            className={`tab${p === active ? ' active' : ''}`}
            draggable
            title="Drag to another panel area to dock it there"
            onDragStart={(e) => {
              draggingPanel = p;
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', p);
            }}
            onDragEnd={() => (draggingPanel = null)}
            onMouseDown={() => setActive(p)}
          >
            {PANEL_TITLES[p]}
            <span className="x" title="Close panel (reopen from the Window menu)" onMouseDown={(e) => e.stopPropagation()} onClick={() => close(p)}>
              <X />
            </span>
          </div>
        ))}
      </div>
      <div className="body">{active ? props.render(active) : <div className="empty">Drop a panel tab here, or open panels from the Window menu.</div>}</div>
    </div>
  );
}

export function Splitter(props: { dir: 'v' | 'h'; onDrag: (delta: number) => void }) {
  const [drag, setDrag] = useState(false);
  return (
    <div
      className={`splitter-${props.dir}${drag ? ' drag' : ''}`}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        setDrag(true);
        let last = props.dir === 'v' ? e.clientX : e.clientY;
        const move = (ev: PointerEvent) => {
          const cur = props.dir === 'v' ? ev.clientX : ev.clientY;
          props.onDrag(cur - last);
          last = cur;
        };
        const up = () => {
          setDrag(false);
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
    />
  );
}
