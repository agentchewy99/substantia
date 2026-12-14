// Holds the live viewport / painter instances once the 3D view is mounted.
import type { Viewport } from './Viewport';
import type { Painter } from './Painter';
import type { StickerProjector } from './Sticker';

export const runtime: { viewport: Viewport | null; painter: Painter | null; sticker: StickerProjector | null } = {
  viewport: null,
  painter: null,
  sticker: null,
};
