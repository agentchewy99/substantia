// Development runner: starts the Vite dev server for the renderer, builds main/preload, launches Electron.
import { createServer } from 'vite';
import { spawn, execSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');

execSync('node scripts/build-main.mjs', { cwd: root, stdio: 'inherit' });

const server = await createServer({ configFile: path.join(root, 'vite.config.mts') });
await server.listen();
const url = server.resolvedUrls.local[0];
console.log('[dev] renderer at', url);

const electronPath = require('electron');
const child = spawn(electronPath, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, SUBSTANTIA_DEV_URL: url },
});
child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});

