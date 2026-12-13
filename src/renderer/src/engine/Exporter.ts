// Texture export: composites each map at the requested resolution with edge padding and writes PNG / JPG files.
import { engine, type SetGPU } from './Engine';
import { createRT } from './gpu';
import { encodeJPEG, encodePNGAsync, type PngChannels } from './png';
import type { ChannelId } from '../core/types';

export type ExportMap = 'baseColor' | 'roughness' | 'metallic' | 'normal' | 'height' | 'ao' | 'orm';

export const EXPORT_MAPS: { id: ExportMap; label: string; suffix: string }[] = [
  { id: 'baseColor', label: 'Base Color', suffix: 'BaseColor' },
  { id: 'roughness', label: 'Roughness', suffix: 'Roughness' },
  { id: 'metallic', label: 'Metallic', suffix: 'Metallic' },
  { id: 'normal', label: 'Normal', suffix: 'Normal' },
  { id: 'height', label: 'Height', suffix: 'Height' },
  { id: 'ao', label: 'Ambient Occlusion', suffix: 'AO' },
  { id: 'orm', label: 'Packed ORM (AO / Rough / Metal)', suffix: 'ORM' },
];

export interface ExportOptions {
  folder: string;
  projectName: string;
  setIds: string[];
  maps: ExportMap[];
  format: 'png' | 'jpg';
  jpgQuality: number;
  resolution: number | 'native';
  padding: number;
  normalFormat: 'opengl' | 'directx';
  normalFromHeight: boolean;
  normalHeightStrength: number;
}

function sanitize(s: string) {
  return s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'Untitled';
}

function joinPath(folder: string, name: string) {
  return folder.replace(/[\\/]+$/, '') + (folder.includes('/') && !folder.includes('\\') ? '/' : '\\') + name;
}

/** Composites a channel at `res` and returns RGBA8 pixels (rows bottom-up). */
function renderChannel(set: SetGPU, ch: ChannelId, res: number, padding: number): Uint8Array {
  const rt = createRT(res);
  try {
    engine.compositeChannel(set, ch, res, rt, padding);
    return engine.gpu.read(rt);
  } finally {
    rt.dispose();
  }
}

function renderNormal(set: SetGPU, res: number, opts: ExportOptions): Uint8Array {
  const nrt = createRT(res);
  const hrt = createRT(res);
  const out = createRT(res);
  try {
    engine.compositeChannel(set, 'normal', res, nrt, opts.padding);
    if (opts.normalFromHeight) engine.compositeChannel(set, 'height', res, hrt, opts.padding);
    else engine.gpu.fill(hrt, 0.5, 0.5, 0.5, 1);
    engine.normalFromHeight(hrt.texture, nrt.texture, res, out, opts.normalHeightStrength * (res / 512), opts.normalFormat === 'directx');
    return engine.gpu.read(out);
  } finally {
    nrt.dispose();
    hrt.dispose();
    out.dispose();
  }
}

async function renderAO(set: SetGPU, res: number, onProgress?: (f: number) => void): Promise<Uint8Array> {
  if (!set.ao) await engine.bakeAO(set, 128, onProgress);
  const rt = createRT(res);
  try {
    engine.gpu.copy(set.ao!.texture, rt);
    return engine.gpu.read(rt);
  } finally {
    rt.dispose();
  }
}

export async function exportTextures(opts: ExportOptions, onProgress: (label: string, f: number) => void): Promise<string[]> {
  const written: string[] = [];
  const sets = opts.setIds.map((id) => engine.sets.get(id)).filter((s): s is SetGPU => !!s);
  if (!sets.length) throw new Error('No texture set selected for export.');
  if (!opts.maps.length) throw new Error('No map selected for export.');
  const total = sets.length * opts.maps.length;
  let done = 0;
  for (const set of sets) {
    const res = opts.resolution === 'native' ? set.resolution : opts.resolution;
    for (const map of opts.maps) {
      const info = EXPORT_MAPS.find((m) => m.id === map)!;
      onProgress(`${set.name}: ${info.label}`, done / total);
      await new Promise((r) => setTimeout(r, 0));
      let pixels: Uint8Array;
      let channels: PngChannels = 3;
      switch (map) {
        case 'baseColor':
          pixels = renderChannel(set, 'baseColor', res, opts.padding);
          break;
        case 'roughness':
        case 'metallic':
        case 'height':
          pixels = renderChannel(set, map, res, opts.padding);
          channels = 1;
          break;
        case 'normal':
          pixels = renderNormal(set, res, opts);
          break;
        case 'ao':
          pixels = await renderAO(set, res, (f) => onProgress(`${set.name}: baking ambient occlusion`, (done + f) / total));
          channels = 1;
          break;
        case 'orm': {
          const ao = await renderAO(set, res);
          const r = renderChannel(set, 'roughness', res, opts.padding);
          const m = renderChannel(set, 'metallic', res, opts.padding);
          pixels = new Uint8Array(res * res * 4);
          for (let i = 0; i < pixels.length; i += 4) {
            pixels[i] = ao[i];
            pixels[i + 1] = r[i];
            pixels[i + 2] = m[i];
            pixels[i + 3] = 255;
          }
          break;
        }
      }
      const file = joinPath(opts.folder, `${sanitize(opts.projectName)}_${sanitize(set.name)}_${info.suffix}.${opts.format}`);
      const bytes = opts.format === 'png' ? await encodePNGAsync(pixels, res, res, channels, true, 6) : await encodeJPEG(pixels, res, res, opts.jpgQuality, true);
      await window.api.writeFile(file, bytes);
      written.push(file);
      done++;
      onProgress(`${set.name}: ${info.label}`, done / total);
    }
  }
  return written;
}
