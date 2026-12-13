import { useEffect, useState } from 'react';
import { previews } from '../engine/MaterialPreview';
import type { MaterialDef } from '../core/types';

/** Returns a material preview image (data URL), rendering it in the background if needed. */
export function usePreview(def: MaterialDef | null): string | null {
  const [, force] = useState(0);
  useEffect(() => {
    const off = previews.subscribe(() => force((x) => x + 1));
    return () => {
      off();
    };
  }, []);
  return def ? previews.get(def) : null;
}
