import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Viewport } from '../engine/Viewport';
import { Painter } from '../engine/Painter';
import { StickerProjector } from '../engine/Sticker';
import { StickerOverlay } from './StickerOverlay';
import { engine } from '../engine/Engine';
import { runtime } from '../engine/runtime';
import { useStore, getState, setState, activeLayer, toast } from '../state/store';
import { CHANNELS, CHANNEL_LABEL, type ChannelId } from '../core/types';
import { Seg } from './controls';

export function ViewportView() {
  const hostRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [orbiting, setOrbiting] = useState(false);
  const [ch2d, setCh2d] = useState<ChannelId>('baseColor');
  const tool = useStore((s) => s.tool);
  const brush = useStore((s) => s.brush);
  const view = useStore((s) => s.view);
  const paintTarget = useStore((s) => s.paintTarget);
  const doc = useStore((s) => s.doc);
  const activeLayerId = useStore((s) => s.activeLayerId);
  const layer = doc ? activeLayer() : null;
  const set = doc?.textureSets.find((t) => t.id === getState().activeSetId);

  useEffect(() => {
    const host = hostRef.current!;
    let vp: Viewport;
    try {
      vp = new Viewport(host);
    } catch (e) {
      setFailed((e as Error).message);
      return;
    }
    const painter = new Painter(vp);
    const sticker = new StickerProjector(vp);
    runtime.viewport = vp;
    runtime.painter = painter;
    runtime.sticker = sticker;
    engine.beforeFrame = () => {
      vp.tick();
      sticker.tick();
    };
    const canvas = vp.renderer.domElement;

    const ctxLost = (e: Event) => {
      e.preventDefault();
      setFailed('The graphics device was lost (GPU reset or driver crash). Save is not possible from this state; your last autosave can be recovered after restarting.');
    };
    canvas.addEventListener('webglcontextlost', ctxLost);

    let envDrag: { x: number; rot: number } | null = null;
    let painting = false;
    const PAINT_TOOLS = ['paint', 'erase'];

    const onDownCapture = (e: PointerEvent) => {
      const s = getState();
      if (s.view.displayMode === 'uv2d') return;
      // Sticker handles and toolbar handle their own pointer input.
      if ((e.target as HTMLElement | null)?.closest('.sticker-ui')) return;
      // Decide what the orbit controls may do before they see the event.
      const c = vp.controls;
      c.mouseButtons.LEFT = (e.altKey ? THREE.MOUSE.ROTATE : null) as unknown as THREE.MOUSE;
      c.mouseButtons.RIGHT = (e.altKey ? THREE.MOUSE.DOLLY : THREE.MOUSE.ROTATE) as THREE.MOUSE;
      if (e.button === 2 && e.shiftKey) {
        c.enabled = false;
        envDrag = { x: e.clientX, rot: s.view.envRotation };
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        return;
      }
      c.enabled = true;
      // While a sticker is being placed, left clicks on the model don't paint (orbit/pan/zoom still work).
      if (s.sticker && e.button === 0 && !e.altKey) return;
      if (e.button === 0 && !e.altKey) {
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          /* pointer may not be active (e.g. synthetic events) */
        }
        canvas.focus();
        try {
          painting = painter.pointerDown(e);
        } catch (err) {
          console.error(err);
          toast(`Painting failed: ${(err as Error).message}`, 'error');
          painting = false;
        }
      } else if (e.button !== 0 || e.altKey) setOrbiting(true);
    };
    const onMove = (e: PointerEvent) => {
      const s = getState();
      const cur = cursorRef.current;
      if (cur) {
        const r = canvas.getBoundingClientRect();
        const show = PAINT_TOOLS.includes(s.tool) && s.view.displayMode !== 'uv2d' && !s.sticker;
        cur.style.display = show ? 'block' : 'none';
        cur.style.left = `${e.clientX - r.left}px`;
        cur.style.top = `${e.clientY - r.top}px`;
      }
      if (envDrag) {
        const rot = envDrag.rot + (e.clientX - envDrag.x) * 0.5;
        setState((st) => ({ view: { ...st.view, envRotation: ((rot % 360) + 540) % 360 - 180 } }));
        return;
      }
      if (painting) {
        try {
          painter.pointerMove(e);
        } catch (err) {
          console.error(err);
          painting = false;
          painter.pointerUp();
        }
      } else if (s.tool === 'picker' && e.buttons === 1) painter.pickColor(e.clientX, e.clientY);
    };
    const onUp = () => {
      if (envDrag) {
        envDrag = null;
        vp.controls.enabled = true;
      }
      if (painting) {
        painting = false;
        try {
          painter.pointerUp();
        } catch (err) {
          console.error(err);
          toast(`Painting failed: ${(err as Error).message}`, 'error');
        }
      }
      setOrbiting(false);
    };
    const onLeave = () => {
      if (cursorRef.current) cursorRef.current.style.display = 'none';
    };
    const noCtx = (e: Event) => e.preventDefault();
    host.addEventListener('pointerdown', onDownCapture, { capture: true });
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('contextmenu', noCtx);
    return () => {
      host.removeEventListener('pointerdown', onDownCapture, { capture: true });
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('contextmenu', noCtx);
      canvas.removeEventListener('webglcontextlost', ctxLost);
    };
  }, []);

  useEffect(() => {
    runtime.viewport?.applyDisplayMode();
  }, [activeLayerId, paintTarget, doc]);

  useEffect(() => {
    if (view.displayMode === 'uv2d') runtime.viewport?.set2DChannel(ch2d);
  }, [ch2d, view.displayMode, doc]);

  if (failed) {
    return (
      <div className="viewport" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 30 }}>
        <div style={{ maxWidth: 520 }}>
          <h3>3D viewport unavailable</h3>
          <p className="muted">{failed}</p>
          <p className="muted">Substantia needs WebGL 2 with floating point render targets. Update your graphics driver and restart the application.</p>
        </div>
      </div>
    );
  }

  const size = brush.size;
  const target = layer && (paintTarget === 'mask' || layer.type !== 'paint') ? 'mask' : 'layer';
  return (
    <div ref={hostRef} className={`viewport tool-${tool}${orbiting ? ' orbiting' : ''}`}>
      <div ref={cursorRef} className={`brush-cursor${brush.type === 'square' ? ' square' : ''}`} style={{ width: size, height: size, transform: `translate(-50%,-50%) rotate(${-brush.angle}deg)` }}>
        {brush.hardness < 0.95 && <div className="inner" style={{ width: size * Math.max(0.05, brush.hardness), height: size * Math.max(0.05, brush.hardness) }} />}
      </div>
      <div className="vp-overlay">
        {set && <span className="vp-badge">{set.name} &middot; {set.resolution}px</span>}
        {layer && (
          <span className={`vp-badge${target === 'mask' ? ' mask' : ''}`}>
            {target === 'mask' ? `Mask of "${layer.name}"` : `Layer "${layer.name}"`}
          </span>
        )}
        {view.displayMode !== 'material' && <span className="vp-badge">View: {view.displayMode === 'uv2d' ? '2D UV' : view.displayMode}</span>}
      </div>
      <StickerOverlay />
      {view.displayMode === 'uv2d' && (
        <div className="vp-2d-bar">
          <Seg<ChannelId> value={ch2d} onChange={setCh2d} options={CHANNELS.map((c) => ({ id: c, label: CHANNEL_LABEL[c] }))} />
        </div>
      )}
      <div className="vp-help">
        {view.displayMode === 'uv2d'
          ? '2D view: drag to pan, wheel to zoom (painting happens in the 3D view)'
          : 'Left: paint · Right/Alt+Left: orbit · Middle: pan · Wheel: zoom · Shift+Right: rotate light'}
      </div>
    </div>
  );
}
