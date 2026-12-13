// Project file format (.sproj): a zip container holding project.json, the source model and all layer textures as PNG.
import { zip, unzipSync, strToU8, strFromU8 } from 'fflate';
import { engine } from '../engine/Engine';
import { encodePNGAsync, decodePNG } from '../engine/png';
import { CHANNELS, walkLayers, type ModelSourceInfo, type ProjectDoc, type ViewSettings } from '../core/types';
import type { ModelBundle } from '../../../shared/api';

export const PROJECT_FORMAT = 'substantia-project';
export const PROJECT_VERSION = 1;

export interface ProjectManifest {
  format: string;
  version: number;
  app: string;
  saved: number;
  doc: ProjectDoc;
  model: ModelSourceInfo;
  modelFile: { name: string; ext: string; extras: string[] } | null;
  view: Partial<ViewSettings>;
  textures: { key: string; file: string; size: number }[];
  ao: { setId: string; file: string; size: number }[];
}

export interface LoadedProject {
  manifest: ProjectManifest;
  bundle: ModelBundle | null;
  textures: Map<string, { size: number; rgba: Uint8Array }>;
  ao: Map<string, { size: number; rgba: Uint8Array }>;
}

export async function serializeProject(
  doc: ProjectDoc,
  model: ModelSourceInfo,
  bundle: ModelBundle | null,
  view: ViewSettings,
  appVersion: string,
  onProgress?: (f: number) => void,
): Promise<Uint8Array> {
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  const textures: ProjectManifest['textures'] = [];
  const ao: ProjectManifest['ao'] = [];
  const keys: string[] = [];
  for (const ts of doc.textureSets) {
    walkLayers(ts.layers, (l) => {
      for (const ch of CHANNELS) if (engine.getResource(engine.channelKey(l.id, ch))) keys.push(engine.channelKey(l.id, ch));
      if (l.mask && engine.getResource(l.mask.id)) keys.push(l.mask.id);
    });
  }
  let i = 0;
  for (const key of keys) {
    const rt = engine.getResource(key)!;
    const px = engine.gpu.read(rt);
    const file = `textures/${key.replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
    files[file] = [await encodePNGAsync(px, rt.width, rt.height, 4, true, 6), { level: 0 }];
    textures.push({ key, file, size: rt.width });
    onProgress?.(++i / (keys.length + 1));
  }
  for (const ts of doc.textureSets) {
    const set = engine.sets.get(ts.id);
    if (set?.ao) {
      const px = engine.gpu.read(set.ao);
      const file = `ao/${ts.id}.png`;
      files[file] = [await encodePNGAsync(px, set.ao.width, set.ao.height, 1, true, 6), { level: 0 }];
      ao.push({ setId: ts.id, file, size: set.ao.width });
    }
  }
  let modelFile: ProjectManifest['modelFile'] = null;
  if (model.kind === 'file' && bundle) {
    files[`model/${bundle.name}`] = bundle.data;
    const extras: string[] = [];
    Object.entries(bundle.extras).forEach(([uri, data], idx) => {
      files[`model/extras/${idx}`] = data;
      extras.push(uri);
    });
    modelFile = { name: bundle.name, ext: bundle.ext, extras };
  }
  const manifest: ProjectManifest = {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    app: appVersion,
    saved: Date.now(),
    doc,
    model,
    modelFile,
    view: { ...view, displayMode: 'material' },
    textures,
    ao,
  };
  files['project.json'] = strToU8(JSON.stringify(manifest));
  const out = await new Promise<Uint8Array>((resolve, reject) => zip(files, { level: 6 }, (err, data) => (err ? reject(err) : resolve(data))));
  onProgress?.(1);
  return out;
}

export function parseProject(data: Uint8Array): LoadedProject {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(data);
  } catch {
    throw new Error('The file is not a valid Substantia project (corrupt or not a .sproj archive).');
  }
  const mj = entries['project.json'];
  if (!mj) throw new Error('The project file is missing project.json.');
  let manifest: ProjectManifest;
  try {
    manifest = JSON.parse(strFromU8(mj)) as ProjectManifest;
  } catch {
    throw new Error('The project manifest is corrupt.');
  }
  if (manifest.format !== PROJECT_FORMAT) throw new Error('This file is not a Substantia project.');
  if (manifest.version > PROJECT_VERSION) throw new Error('This project was saved by a newer version of Substantia.');
  if (!manifest.doc?.textureSets?.length) throw new Error('The project contains no texture sets.');
  let bundle: ModelBundle | null = null;
  if (manifest.model.kind === 'file') {
    const mf = manifest.modelFile;
    const bytes = mf ? entries[`model/${mf.name}`] : undefined;
    if (!mf || !bytes) throw new Error('The project file is missing its embedded model.');
    const extras: Record<string, Uint8Array> = {};
    mf.extras.forEach((uri, idx) => {
      const e = entries[`model/extras/${idx}`];
      if (e) extras[uri] = e;
    });
    bundle = { name: mf.name, ext: mf.ext, data: bytes, extras };
  }
  const textures = new Map<string, { size: number; rgba: Uint8Array }>();
  for (const t of manifest.textures) {
    const f = entries[t.file];
    if (!f) continue;
    const img = decodePNG(f, true);
    textures.set(t.key, { size: img.width, rgba: img.rgba });
  }
  const ao = new Map<string, { size: number; rgba: Uint8Array }>();
  for (const a of manifest.ao ?? []) {
    const f = entries[a.file];
    if (!f) continue;
    const img = decodePNG(f, true);
    ao.set(a.setId, { size: img.width, rgba: img.rgba });
  }
  return { manifest, bundle, textures, ao };
}
