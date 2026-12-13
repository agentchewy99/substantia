// Publishes a new Substantia version:
//   1. bumps the version in package.json (patch by default: node scripts/release.mjs [patch|minor|major|x.y.z] [--notes "text"])
//   2. commits and pushes the source code to GitHub, tagged vX.Y.Z
//   3. builds the installer and publishes it as a GitHub Release (installed apps update from there)
// Requires the GitHub CLI to be signed in (`gh auth login`); its token is read at run time and never stored.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
process.chdir(root);

// Tools may be portable installs that are not on PATH.
const TOOLS = 'C:\\Users\\agent\\tools';
const extraPath = [`${TOOLS}\\git\\cmd`, `${TOOLS}\\gh\\bin`, path.dirname(process.execPath)].filter(existsSync);
process.env.PATH = [...extraPath, process.env.PATH].join(path.delimiter);

const node = process.execPath;
const run = (cmd, args, opts = {}) => {
  console.log(`\n> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: false, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args[0] ?? ''} failed (exit ${r.status ?? r.error?.message})`);
};
const out = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();

const args = process.argv.slice(2);
const notesIdx = args.indexOf('--notes');
const notes = notesIdx >= 0 ? args[notesIdx + 1] : '';
const bump = args.find((a, i) => !a.startsWith('--') && i !== notesIdx + 1) ?? 'patch';

// 1. Version bump
const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const [ma, mi, pa] = pkg.version.split('.').map(Number);
const next =
  bump === 'major' ? `${ma + 1}.0.0`
  : bump === 'minor' ? `${ma}.${mi + 1}.0`
  : bump === 'patch' ? `${ma}.${mi}.${pa + 1}`
  : /^\d+\.\d+\.\d+$/.test(bump) ? bump
  : null;
if (!next) throw new Error(`Unknown version bump "${bump}"`);
const token = out('gh', ['auth', 'token']);
if (!token) throw new Error('GitHub CLI is not signed in. Run: gh auth login');
console.log(`Releasing Substantia ${pkg.version} -> ${next}`);
pkg.version = next;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
const lockPath = path.join(root, 'package-lock.json');
if (existsSync(lockPath)) {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  lock.version = next;
  if (lock.packages?.['']) lock.packages[''].version = next;
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
}

// 2. Build first, so a broken build never gets tagged
run(node, ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json']);
run(node, ['scripts/build-main.mjs']);
run(node, ['node_modules/vite/bin/vite.js', 'build']);
run(node, ['scripts/patch-builder.mjs']);

// 3. Commit, tag and push the source
run('git', ['add', '-A']);
run('git', ['commit', '-m', `Release v${next}${notes ? `\n\n${notes}` : ''}`]);
run('git', ['tag', `v${next}`]);
run('git', ['push', 'origin', 'HEAD']);
run('git', ['push', 'origin', `v${next}`]);

// 4. Package and publish the GitHub Release (installer + latest.yml + blockmap)
const ebArgs = ['node_modules/electron-builder/cli.js', '--win', '--publish', 'always'];
if (notes) ebArgs.push(`-c.releaseInfo.releaseNotes=${notes}`);
run(node, ebArgs, { env: { ...process.env, GH_TOKEN: token } });

console.log(`\nPublished Substantia v${next}. Installed copies will find it at their next update check.`);
