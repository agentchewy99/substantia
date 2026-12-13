import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../state/store';
import { buildMenus } from './commands';
import { DropdownMenu } from './controls';
import { AppLogo } from './icons';

export function TitleBar() {
  const doc = useStore((s) => s.doc);
  const dirty = useStore((s) => s.dirty);
  useStore((s) => s.historyTick);
  useStore((s) => s.recent);
  useStore((s) => s.view);
  useStore((s) => s.layout);
  useStore((s) => s.activeLayerId);
  useStore((s) => s.tool);
  useStore((s) => s.update);
  const [open, setOpen] = useState<{ idx: number; x: number; y: number } | null>(null);
  const menus = buildMenus();

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', key);
    };
  }, [open]);

  const openAt = (idx: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setOpen({ idx, x: r.left, y: r.bottom });
  };

  return (
    <div className="titlebar">
      <div className="logo">
        <AppLogo />
      </div>
      <div className="menubar">
        {menus.map((m, i) => (
          <div
            key={m.label}
            className={`menu-root${open?.idx === i ? ' open' : ''}`}
            onMouseDown={(e) => {
              e.stopPropagation();
              if (open?.idx === i) setOpen(null);
              else openAt(i, e.currentTarget);
            }}
            onMouseEnter={(e) => open && open.idx !== i && openAt(i, e.currentTarget)}
          >
            {m.label}
          </div>
        ))}
      </div>
      <div className="title">
        {doc ? `${doc.name}${dirty ? ' •' : ''}` : 'No Project'} &nbsp;&mdash;&nbsp; Substantia
      </div>
      {open && createPortal(<DropdownMenu items={menus[open.idx].items} x={open.x} y={open.y} onClose={() => setOpen(null)} />, document.body)}
    </div>
  );
}
