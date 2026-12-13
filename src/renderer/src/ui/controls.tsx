// Reusable UI controls.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check as CheckIcon, ChevronDown, ChevronRight, X } from 'lucide-react';
import type { RGB } from '../core/types';

// ------------------------------------------------------------------------------------------------
// Slider: drag to set, double-click to type. Fires onCommit when the drag ends.
// ------------------------------------------------------------------------------------------------
export function Slider(props: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
  onCommit?: (v: number) => void;
  format?: (v: number) => string;
  disabled?: boolean;
  title?: string;
}) {
  const { value, min = 0, max = 1, step = 0.01, onChange, onCommit, format, disabled, title } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const dragging = useRef(false);
  const last = useRef(value);
  const clamp = (v: number) => {
    const s = Math.round(v / step) * step;
    return Math.min(max, Math.max(min, Number(s.toFixed(6))));
  };
  const fromEvent = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return clamp(min + ((clientX - r.left) / r.width) * (max - min));
  };
  const pct = ((value - min) / (max - min)) * 100;
  const fmt = format ?? ((v: number) => (step >= 1 ? String(Math.round(v)) : v.toFixed(step < 0.01 ? 3 : 2)));
  if (editing) {
    return (
      <div className="slider" title={title}>
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            const v = parseFloat(text);
            if (Number.isFinite(v)) {
              onChange(clamp(v));
              onCommit?.(clamp(v));
            }
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(false);
            e.stopPropagation();
          }}
        />
      </div>
    );
  }
  return (
    <div
      ref={ref}
      className="slider"
      title={title}
      style={disabled ? { opacity: 0.4, pointerEvents: 'none' } : undefined}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        dragging.current = true;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        const v = fromEvent(e.clientX);
        last.current = v;
        onChange(v);
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return;
        const v = fromEvent(e.clientX);
        if (v !== last.current) {
          last.current = v;
          onChange(v);
        }
      }}
      onPointerUp={() => {
        if (dragging.current) onCommit?.(last.current);
        dragging.current = false;
      }}
      onDoubleClick={() => {
        setText(String(value));
        setEditing(true);
      }}
      onWheel={(e) => {
        if (!e.shiftKey) return;
        const v = clamp(value + (e.deltaY < 0 ? step : -step) * (step >= 1 ? 1 : 5));
        onChange(v);
        onCommit?.(v);
      }}
    >
      <div className="fill" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
      <div className="val">{fmt(value)}</div>
    </div>
  );
}

export function Row(props: { label: string; children: ReactNode; title?: string }) {
  return (
    <div className="row" title={props.title}>
      <label>{props.label}</label>
      <div className="ctl">{props.children}</div>
    </div>
  );
}

export function Check(props: { checked: boolean; onChange: (v: boolean) => void; label?: string; title?: string }) {
  return (
    <label className="check" title={props.title}>
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span className="box">{props.checked && <CheckIcon strokeWidth={3} />}</span>
      {props.label}
    </label>
  );
}

export function Seg<T extends string>(props: { value: T; options: { id: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {props.options.map((o) => (
        <button key={o.id} className={o.id === props.value ? 'on' : ''} title={o.title} onClick={() => props.onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Section(props: { title: string; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(props.defaultOpen ?? true);
  return (
    <div className="section">
      <div className="section-head" onClick={() => setOpen(!open)}>
        {open ? <ChevronDown /> : <ChevronRight />}
        <span style={{ flex: 1 }}>{props.title}</span>
        <span onClick={(e) => e.stopPropagation()}>{props.right}</span>
      </div>
      {open && <div className="section-body">{props.children}</div>}
    </div>
  );
}

export function IconBtn(props: { icon: ReactNode; title: string; onClick?: (e: React.MouseEvent) => void; active?: boolean; disabled?: boolean; small?: boolean; label?: string }) {
  return (
    <button
      className={`tbtn${props.small ? ' small' : ''}${props.active ? ' active' : ''}`}
      title={props.title}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.icon}
      {props.label && <span>{props.label}</span>}
    </button>
  );
}

// ------------------------------------------------------------------------------------------------
// Colors
// ------------------------------------------------------------------------------------------------
export function rgbToHex(c: RGB) {
  return '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
}
export function hexToRgb(h: string): RGB | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function rgbToHsv([r, g, b]: RGB): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
    if (h < 0) h += 1;
  }
  return [h, max === 0 ? 0 : d / max, max];
}
function hsvToRgb(h: number, s: number, v: number): RGB {
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const m = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][((i % 6) + 6) % 6];
  return [m[0], m[1], m[2]];
}

const PALETTE = ['#000000', '#3a3a3a', '#7a7a7a', '#bdbdbd', '#ffffff', '#7a1f1f', '#c0392b', '#e67e22', '#f1c40f', '#f5e6c8', '#4a2f1b', '#8b5a2b', '#c49a6c', '#27ae60', '#16a085', '#1f4e79', '#2980b9', '#8e44ad', '#d35400', '#b8b8c8'];

export function ColorSwatch(props: { value: RGB; onChange: (c: RGB) => void; onCommit?: (c: RGB) => void; title?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={ref} className="swatch" title={props.title ?? 'Pick color'} style={{ background: rgbToHex(props.value) }} onClick={() => setOpen(!open)} />
      {open && <ColorPopover anchor={ref.current!} value={props.value} onChange={props.onChange} onClose={(c) => (setOpen(false), props.onCommit?.(c))} />}
    </>
  );
}

function ColorPopover(props: { anchor: HTMLElement; value: RGB; onChange: (c: RGB) => void; onClose: (c: RGB) => void }) {
  const [hsv, setHsv] = useState(() => rgbToHsv(props.value));
  const [hex, setHex] = useState(rgbToHex(props.value));
  const popRef = useRef<HTMLDivElement>(null);
  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const cur = useRef<RGB>(props.value);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => {
    const r = props.anchor.getBoundingClientRect();
    const x = Math.min(window.innerWidth - 250, Math.max(4, r.left));
    const y = r.bottom + 260 > window.innerHeight ? r.top - 262 : r.bottom + 4;
    setPos({ x, y });
  }, [props.anchor]);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node) && e.target !== props.anchor) props.onClose(cur.current);
    };
    window.addEventListener('mousedown', down);
    return () => window.removeEventListener('mousedown', down);
  });
  const set = (h: number, s: number, v: number) => {
    setHsv([h, s, v]);
    const c = hsvToRgb(h, s, v);
    cur.current = c;
    setHex(rgbToHex(c));
    props.onChange(c);
  };
  const dragSV = (e: React.PointerEvent) => {
    const r = svRef.current!.getBoundingClientRect();
    const s = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const v = 1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    set(hsv[0], s, v);
  };
  const dragHue = (e: React.PointerEvent) => {
    const r = hueRef.current!.getBoundingClientRect();
    set(Math.min(0.9999, Math.max(0, (e.clientX - r.left) / r.width)), hsv[1], hsv[2]);
  };
  const hueColor = rgbToHex(hsvToRgb(hsv[0], 1, 1));
  return createPortal(
    <div ref={popRef} className="color-pop" style={{ left: pos.x, top: pos.y }} onKeyDown={(e) => e.stopPropagation()}>
      <div
        ref={svRef}
        className="sv"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hueColor})` }}
        onPointerDown={(e) => ((e.target as HTMLElement).setPointerCapture(e.pointerId), dragSV(e))}
        onPointerMove={(e) => e.buttons & 1 && dragSV(e)}
      >
        <div className="knob" style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%` }} />
      </div>
      <div ref={hueRef} className="hue" onPointerDown={(e) => ((e.target as HTMLElement).setPointerCapture(e.pointerId), dragHue(e))} onPointerMove={(e) => e.buttons & 1 && dragHue(e)}>
        <div className="knob" style={{ left: `${hsv[0] * 100}%` }} />
      </div>
      <div className="fields">
        <div className="swatch" style={{ background: hex, width: 34 }} />
        <input
          type="text"
          value={hex}
          onChange={(e) => {
            setHex(e.target.value);
            const c = hexToRgb(e.target.value);
            if (c) {
              cur.current = c;
              setHsv(rgbToHsv(c));
              props.onChange(c);
            }
          }}
        />
        <button className="btn" onClick={() => props.onClose(cur.current)}>OK</button>
      </div>
      <div className="swatches">
        {PALETTE.map((p) => (
          <div key={p} style={{ background: p }} onClick={() => {
            const c = hexToRgb(p)!;
            cur.current = c;
            setHsv(rgbToHsv(c));
            setHex(p);
            props.onChange(c);
          }} />
        ))}
      </div>
    </div>,
    document.body,
  );
}

// ------------------------------------------------------------------------------------------------
// Menus
// ------------------------------------------------------------------------------------------------
export interface MenuItem {
  label?: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  separator?: boolean;
  header?: string;
  icon?: ReactNode;
  action?: () => void;
  submenu?: MenuItem[];
}

export function DropdownMenu(props: { items: MenuItem[]; x: number; y: number; onClose: () => void; onHoverRoot?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: props.x, y: props.y });
  const [sub, setSub] = useState<{ idx: number; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.min(props.x, window.innerWidth - r.width - 4), y: Math.min(props.y, window.innerHeight - r.height - 4) });
  }, [props.x, props.y]);
  return (
    <div ref={ref} className="dropdown" style={{ left: pos.x, top: pos.y }} onMouseDown={(e) => e.stopPropagation()}>
      {props.items.map((it, i) => {
        if (it.separator) return <div key={i} className="sep" />;
        if (it.header) return <div key={i} className="header">{it.header}</div>;
        return (
          <div
            key={i}
            className={`item${it.disabled ? ' disabled' : ''}${sub?.idx === i ? ' active' : ''}`}
            onMouseEnter={(e) => {
              if (it.submenu) {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setSub({ idx: i, x: r.right - 2, y: r.top - 4 });
              } else setSub(null);
            }}
            onClick={() => {
              if (it.disabled || it.submenu) return;
              props.onClose();
              it.action?.();
            }}
          >
            <span className="check">{it.checked ? <CheckIcon size={13} /> : it.icon}</span>
            <span className="label">{it.label}</span>
            {it.shortcut && <span className="shortcut">{it.shortcut}</span>}
            {it.submenu && <ChevronRight size={13} />}
          </div>
        );
      })}
      {sub && props.items[sub.idx]?.submenu && <DropdownMenu items={props.items[sub.idx].submenu!} x={sub.x} y={sub.y} onClose={props.onClose} />}
    </div>
  );
}

/** Context menu helper: returns [element, open(event, items)] */
export function useContextMenu(): [ReactNode, (e: React.MouseEvent, items: MenuItem[]) => void] {
  const [state, setState] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  useEffect(() => {
    if (!state) return;
    const close = () => setState(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
    };
  }, [state]);
  const el = state ? createPortal(<DropdownMenu items={state.items} x={state.x} y={state.y} onClose={() => setState(null)} />, document.body) : null;
  return [
    el,
    (e, items) => {
      e.preventDefault();
      e.stopPropagation();
      setState({ x: e.clientX, y: e.clientY, items });
    },
  ];
}

// ------------------------------------------------------------------------------------------------
// Modal
// ------------------------------------------------------------------------------------------------
export function Modal(props: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal" style={{ width: props.width ?? 520 }} onKeyDown={(e) => e.stopPropagation()}>
        <div className="mhead">
          <span>{props.title}</span>
          <span className="sp" />
          <button className="tbtn small" onClick={props.onClose} title="Close">
            <X />
          </button>
        </div>
        <div className="mbody">{props.children}</div>
        {props.footer && <div className="mfoot">{props.footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
