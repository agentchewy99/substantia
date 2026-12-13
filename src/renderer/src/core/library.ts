import { BUILTIN_MATERIALS } from './materials';
import type { MaterialDef } from './types';
import { getState } from '../state/store';

export function allMaterials(): MaterialDef[] {
  return [...BUILTIN_MATERIALS, ...getState().customMaterials];
}

export function materialById(id: string | null | undefined): MaterialDef | null {
  if (!id) return null;
  return allMaterials().find((m) => m.id === id) ?? null;
}
