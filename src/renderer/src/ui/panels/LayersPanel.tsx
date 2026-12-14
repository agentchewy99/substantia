import { useEffect, useState } from 'react';
import { Eye, EyeOff, ChevronDown, ChevronRight, Brush, PaintBucket, Folder, FolderOpen, Copy, Trash2, SquareDashed, Plus, Layers as LayersIcon } from 'lucide-react';
import { useStore, setLayerProps } from '../../state/store';
import * as A from '../../state/actions';
import { BLEND_MODES, type BlendMode, type Layer } from '../../core/types';
import { IconBtn, Slider, useContextMenu, type MenuItem } from '../controls';
import { usePreview } from '../hooks';
import { editSticker } from '../../state/stickers';

type DropPos = 'above' | 'below' | 'inside';
let dragId: string | null = null;

export function LayersPanel() {
  const doc = useStore((s) => s.doc);
  const activeSetId = useStore((s) => s.activeSetId);
  const activeId = useStore((s) => s.activeLayerId);
  const paintTarget = useStore((s) => s.paintTarget);
  const [menu, openMenu] = useContextMenu();
  const set = doc?.textureSets.find((t) => t.id === activeSetId) ?? null;
  const active = set && activeId ? findIn(set.layers, activeId) : null;

  if (!doc || !set) return <div className="empty">No project open.</div>;

  const layerMenu = (l: Layer): MenuItem[] => [
    ...(l.type === 'paint' && l.sticker ? [{ label: 'Move / Resize Sticker', shortcut: 'T', action: () => void editSticker(l.id) }, { separator: true }] : []),
    { label: 'Rename', action: () => document.dispatchEvent(new CustomEvent('tf-rename', { detail: l.id })) },
    { label: 'Duplicate', shortcut: 'Ctrl+J', action: () => A.duplicateLayer(l.id) },
    { label: 'Delete', shortcut: 'Del', action: () => A.deleteLayer(l.id) },
    { label: 'Group into Folder', shortcut: 'Ctrl+G', action: () => A.groupIntoFolder(l.id) },
    { separator: true },
    { label: l.visible ? 'Hide' : 'Show', action: () => setLayerProps(l.id, { visible: !l.visible }, l.visible ? 'Hide Layer' : 'Show Layer') },
    { label: 'Clear Layer Pixels', disabled: l.type !== 'paint', action: () => (A.selectLayer(l.id, 'content'), A.clearLayer(l.id)) },
    ...(l.type === 'fill' ? [{ label: 'Save Material to Library…', action: () => A.saveFillLayerAsMaterial(l.id) }] : []),
    { separator: true },
    { label: 'Add White Mask', disabled: !!l.mask, action: () => (A.selectLayer(l.id), A.addMask(l.id, 'white')) },
    { label: 'Add Black Mask', disabled: !!l.mask, action: () => (A.selectLayer(l.id), A.addMask(l.id, 'black')) },
    { label: 'Add Mask from AO', disabled: !!l.mask, action: () => (A.selectLayer(l.id), A.addMask(l.id, 'ao')) },
    { label: l.mask?.enabled ? 'Disable Mask' : 'Enable Mask', disabled: !l.mask, action: () => setLayerProps(l.id, (x) => void (x.mask && (x.mask.enabled = !x.mask.enabled)), 'Toggle Mask') },
    { label: 'Invert Mask', disabled: !l.mask, action: () => A.invertMaskPixels(l.id) },
    { label: 'Remove Mask', disabled: !l.mask, action: () => A.removeMask(l.id) },
  ];

  return (
    <div>
      <div className="panel-toolbar">
        <IconBtn small icon={<Brush />} title="New paint layer (Ctrl+Shift+N)" onClick={A.addPaintLayer} />
        <IconBtn small icon={<PaintBucket />} title="New fill layer with the selected material (Ctrl+Shift+F)" onClick={() => A.addFillLayer()} />
        <IconBtn small icon={<Folder />} title="New folder" onClick={A.addFolder} />
        <IconBtn
          small
          icon={<SquareDashed />}
          title="Add mask"
          disabled={!active}
          onClick={(e) =>
            active &&
            openMenu(e, [
              { label: 'Add White Mask', disabled: !!active.mask, action: () => A.addMask(active.id, 'white') },
              { label: 'Add Black Mask', disabled: !!active.mask, action: () => A.addMask(active.id, 'black') },
              { label: 'Add Mask from AO', disabled: !!active.mask, action: () => A.addMask(active.id, 'ao') },
              { separator: true },
              { label: 'Remove Mask', disabled: !active.mask, action: () => A.removeMask(active.id) },
            ])
          }
        />
        <span className="grow" />
        <IconBtn small icon={<Copy />} title="Duplicate layer (Ctrl+J)" disabled={!active} onClick={() => active && A.duplicateLayer(active.id)} />
        <IconBtn small icon={<Trash2 />} title="Delete layer (Del)" disabled={!active} onClick={() => active && A.deleteLayer(active.id)} />
      </div>
      {active && (
        <div className="layer-props-row">
          <select
            value={active.blend}
            title="Blend mode"
            onChange={(e) => setLayerProps(active.id, { blend: e.target.value as BlendMode }, 'Blend Mode')}
          >
            {BLEND_MODES.map((b) => (
              <option key={b.id} value={b.id}>{b.label}</option>
            ))}
          </select>
          <Slider
            value={active.opacity}
            title="Layer opacity"
            onChange={(v) => setLayerProps(active.id, { opacity: v }, 'Layer Opacity', `opacity:${active.id}`)}
            format={(v) => `${Math.round(v * 100)}%`}
          />
        </div>
      )}
      <div className="layers" onContextMenu={(e) => openMenu(e, [
        { label: 'New Paint Layer', action: A.addPaintLayer },
        { label: 'New Fill Layer', action: () => A.addFillLayer() },
        { label: 'New Folder', action: A.addFolder },
      ])}>
        {set.layers.length === 0 && (
          <div className="empty">
            <LayersIcon size={28} style={{ opacity: 0.4 }} />
            <p>No layers. Add a paint layer to start painting, or a fill layer to apply a material.</p>
            <button className="btn" onClick={A.addPaintLayer}><Plus /> Add Paint Layer</button>
          </div>
        )}
        <LayerList layers={set.layers} depth={0} activeId={activeId} paintTarget={paintTarget} openMenu={(e, l) => openMenu(e, layerMenu(l))} />
      </div>
      {menu}
    </div>
  );
}

function findIn(layers: Layer[], id: string): Layer | null {
  for (const l of layers) {
    if (l.id === id) return l;
    if (l.type === 'folder') {
      const r = findIn(l.children, id);
      if (r) return r;
    }
  }
  return null;
}

function LayerList(props: { layers: Layer[]; depth: number; activeId: string | null; paintTarget: string; openMenu: (e: React.MouseEvent, l: Layer) => void }) {
  return (
    <>
      {props.layers.map((l) => (
        <LayerRow key={l.id} layer={l} {...props} />
      ))}
    </>
  );
}

function LayerRow(props: { layer: Layer; depth: number; activeId: string | null; paintTarget: string; openMenu: (e: React.MouseEvent, l: Layer) => void }) {
  const { layer: l, depth } = props;
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(l.name);
  const [drop, setDrop] = useState<DropPos | null>(null);
  const sel = props.activeId === l.id;
  const maskTarget = sel && (props.paintTarget === 'mask' || l.type !== 'paint') && !!l.mask;
  const preview = usePreview(l.type === 'fill' ? l.material : null);

  const startRename = () => {
    setName(l.name);
    setRenaming(true);
  };
  useRenameListener(l.id, startRename);

  const sub = l.type === 'fill' ? `Fill · ${l.material.name}` : l.type === 'folder' ? `Folder · ${l.children.length} layer(s)` : l.sticker ? 'Sticker · T to move' : 'Paint';
  const blend = l.blend !== 'normal' ? ` · ${BLEND_MODES.find((b) => b.id === l.blend)?.label}` : '';

  return (
    <>
      <div
        className={`layer${sel ? ' sel' : ''}${l.visible ? '' : ' hidden-layer'}${drop ? ` drop-${drop}` : ''}`}
        style={{ paddingLeft: depth * 16 }}
        draggable={!renaming}
        onDragStart={(e) => {
          dragId = l.id;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', l.id);
        }}
        onDragEnd={() => (dragId = null)}
        onDragOver={(e) => {
          if (!dragId || dragId === l.id) return;
          e.preventDefault();
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const y = (e.clientY - r.top) / r.height;
          setDrop(l.type === 'folder' && y > 0.3 && y < 0.7 ? 'inside' : y < 0.5 ? 'above' : 'below');
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={(e) => {
          e.preventDefault();
          if (dragId && drop) A.moveLayer(dragId, l.id, drop);
          setDrop(null);
          dragId = null;
        }}
        onMouseDown={() => A.selectLayer(l.id, l.type === 'paint' ? 'content' : l.mask ? 'mask' : 'content')}
        onContextMenu={(e) => {
          A.selectLayer(l.id, l.type === 'paint' ? 'content' : 'mask');
          props.openMenu(e, l);
        }}
        onDoubleClick={startRename}
      >
        <span
          className={`eye${l.visible ? '' : ' off'}`}
          title={l.visible ? 'Hide layer' : 'Show layer'}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setLayerProps(l.id, { visible: !l.visible }, l.visible ? 'Hide Layer' : 'Show Layer')}
        >
          {l.visible ? <Eye /> : <EyeOff />}
        </span>
        {l.type === 'folder' ? (
          <span
            className="twisty"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => setLayerProps(l.id, (x) => void (x.type === 'folder' && (x.expanded = !x.expanded)), 'Toggle Folder')}
          >
            {l.expanded ? <ChevronDown /> : <ChevronRight />}
          </span>
        ) : (
          <span className="twisty" />
        )}
        <span
          className={`thumb${sel && !maskTarget ? ' target' : ''}`}
          title="Layer content"
          onMouseDown={(e) => {
            e.stopPropagation();
            A.selectLayer(l.id, 'content');
          }}
        >
          {l.type === 'fill' ? preview ? <img src={preview} /> : <PaintBucket /> : l.type === 'folder' ? l.expanded ? <FolderOpen /> : <Folder /> : l.sticker ? <img src={l.sticker.image} style={{ objectFit: 'contain' }} /> : <Brush />}
        </span>
        {l.mask && (
          <span
            className={`thumb mask${maskTarget ? ' target' : ''}`}
            title={`Mask${l.mask.enabled ? '' : ' (disabled)'}${l.mask.inverted ? ' (inverted)' : ''} - click to paint on the mask`}
            style={{ opacity: l.mask.enabled ? 1 : 0.4, background: l.mask.inverted ? '#ddd' : '#111' }}
            onMouseDown={(e) => {
              e.stopPropagation();
              A.selectLayer(l.id, 'mask');
            }}
          >
            <SquareDashed style={{ color: l.mask.inverted ? '#222' : '#ddd' }} />
          </span>
        )}
        <span className="info">
          {renaming ? (
            <input
              type="text"
              autoFocus
              value={name}
              onMouseDown={(e) => e.stopPropagation()}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => {
                A.renameLayer(l.id, name);
                setRenaming(false);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setRenaming(false);
              }}
            />
          ) : (
            <>
              <span className="nm">{l.name}</span>
              <span className="sub">{sub}{blend}</span>
            </>
          )}
        </span>
        <span className="opac">{Math.round(l.opacity * 100)}%</span>
      </div>
      {l.type === 'folder' && l.expanded && <LayerList layers={l.children} depth={depth + 1} activeId={props.activeId} paintTarget={props.paintTarget} openMenu={props.openMenu} />}
    </>
  );
}

/** Lets the context menu start renaming a specific row. */
function useRenameListener(id: string, fn: () => void) {
  useEffect(() => {
    const h = (e: Event) => {
      if ((e as CustomEvent).detail === id) fn();
    };
    document.addEventListener('tf-rename', h);
    return () => document.removeEventListener('tf-rename', h);
  });
}
