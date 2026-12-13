// electron-builder generates the NSIS uninstaller by *executing* a freshly built, unsigned stub installer.
// On PCs with Windows Smart App Control (or WDAC) enabled that execution is blocked ("spawn UNKNOWN").
// electron-builder also ships a pure-JS extractor (UninstallerReader) that reads the uninstaller out of the
// stub without running it; it is normally used only on macOS. This idempotent patch makes Windows builds
// use the extractor too, so packaging works without weakening any system security setting.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const file = 'node_modules/app-builder-lib/out/targets/nsis/NsisTarget.js';
if (!existsSync(file)) {
  console.error(`[patch-builder] ${file} not found`);
  process.exit(1);
}
const src = readFileSync(file, 'utf8');
const needle = 'if ((0, macosVersion_1.isMacOsCatalina)()) {';
const patched = 'if ((0, macosVersion_1.isMacOsCatalina)() || process.platform === "win32") { /* patched: extract uninstaller without executing it */';
if (src.includes(patched)) {
  console.log('[patch-builder] already patched');
} else if (src.includes(needle)) {
  writeFileSync(file, src.replace(needle, patched));
  console.log('[patch-builder] patched NsisTarget.js');
} else {
  console.error('[patch-builder] expected code not found; electron-builder version changed?');
  process.exit(1);
}
