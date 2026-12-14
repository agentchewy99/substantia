// On-screen handles for placing an image sticker: drag to move, corners to scale, top knob to rotate,
// wheel to resize. The projection itself is previewed live on the model.
import { useRef } from 'react';
import { Check, X, FlipHorizontal2, RotateCw } from 'lucide-react';
import { useStore } from '../state/store';
import { applySticker, cancelSticker, updateSticker } from '../state/stickers';
import { Slider } from './controls';

type Mode = 'move' | 'scale' | 'rotate';

export function StickerOverlay() {
  const st = useStore((s) => s.sticker);
  const rootRef = useRef<HTMLDivElement>(null);
  if (!st) return null;
  const w = st.half * st.aspect * 2;
  const h = st.half * 2;

  const begin = (e: React.PointerEvent, mode: Mode) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* not an active pointer (synthetic input) */
    }
    const root = rootRef.current!.getBoundingClientRect();
    const start = { ...st, px: e.clientX - root.left, py: e.clientY - root.top };
    const startDist = Math.max(4, Math.hypot(start.px - st.cx, start.py - st.cy));
    const move = (ev: PointerEvent) => {
      const px = ev.clientX - root.left;
      const py = ev.clientY - root.top;
      if (mode === 'move') {
        updateSticker({ cx: start.cx + (px - start.px), cy: start.cy + (py - start.py) });
      } else if (mode === 'scale') {
        const d = Math.max(4, Math.hypot(px - start.cx, py - start.cy));
        updateSticker({ half: Math.min(5000, Math.max(4, (start.half * d) / startDist)) });
      } else {
        let a = (Math.atan2(py - start.cy, px - start.cx) * 180) / Math.PI + 90;
        if (ev.shiftKey) a = Math.round(a / 15) * 15;
        a = ((a + 540) % 360) - 180;
        updateSticker({ angle: a });
      }
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const onWheel = (e: React.WheelEvent) => {
    e.stopPropagation();
    updateSticker({ half: Math.min(5000, Math.max(4, st.half * Math.exp(-e.deltaY * 0.0012))) });
  };

  return (
    <div ref={rootRef} className="sticker-root">
      <div
        className="sticker-ui sticker-box"
        style={{ left: st.cx, top: st.cy, width: w, height: h, transform: `translate(-50%, -50%) rotate(${st.angle}deg)` }}
        onPointerDown={(e) => begin(e, 'move')}
        onWheel={onWheel}
        onDoubleClick={() => applySticker()}
        title="Drag to move · corners to scale · top knob to rotate · wheel to resize · double-click or Enter to apply"
      >
        <img src={st.url} draggable={false} style={{ transform: st.flipX ? 'scaleX(-1)' : undefined }} />
        {(['nw', 'ne', 'sw', 'se'] as const).map((c) => (
          <div key={c} className={`sticker-handle ${c}`} onPointerDown={(e) => begin(e, 'scale')} />
        ))}
        <div className="sticker-rot-line" />
        <div className="sticker-rot" onPointerDown={(e) => begin(e, 'rotate')} title="Drag to rotate (Shift snaps to 15°)">
          <RotateCw size={11} />
        </div>
      </div>
      <div className="sticker-ui sticker-bar" onPointerDown={(e) => e.stopPropagation()}>
        <span
          className="nm"
          title={st.editing ? 'Moving re-projects the image into this layer. Parts removed with the eraser come back; use a mask to hide parts permanently.' : st.name}
        >
          {st.editing ? 'Moving sticker' : 'Sticker'}: {st.name}
        </span>
        <span className="muted">Opacity</span>
        <span style={{ width: 110, display: 'flex' }}>
          <Slider value={st.opacity} onChange={(v) => updateSticker({ opacity: v })} format={(v) => `${Math.round(v * 100)}%`} />
        </span>
        <span className="muted">Angle</span>
        <span style={{ width: 90, display: 'flex' }}>
          <Slider value={st.angle} min={-180} max={180} step={1} onChange={(v) => updateSticker({ angle: v })} format={(v) => `${v}°`} />
        </span>
        <button className={`tbtn small${st.flipX ? ' active' : ''}`} title="Flip horizontally" onClick={() => updateSticker({ flipX: !st.flipX })}>
          <FlipHorizontal2 />
        </button>
        <button className="btn primary" onClick={() => applySticker()} title="Keep the sticker (Enter)">
          <Check /> Apply
        </button>
        <button className="btn" onClick={() => cancelSticker()} title="Remove the sticker (Esc)">
          <X /> Cancel
        </button>
      </div>
    </div>
  );
}
