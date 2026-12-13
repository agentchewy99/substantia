// Publishes a new Substantia version.
//
//   node scripts/release.mjs [patch|minor|major|x.y.z] [--notes "text"] [--local] [--no-wait]
//
// 1. bumps the version in package.json (patch by default)
// 2. checks that the project type-checks and builds
// 3. commits, creates an annotated tag vX.Y.Z (its message becomes the release notes) and pushes both
// 4. GitHub Actions (.github/workflows/release.yml) builds the installer in the cloud and publishes the
//    GitHub Release that installed apps update from; this script follows that run until it finishes.
//    With --local the installer is built and uploaded from this PC instead (slow on limited upload speeds).
// Requires the GitHub CLI to be signed in (`gh auth login`); its token is read at run time and never stored.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
process.chdir(root);

// Tools may be portable installs that are not on PATH.
const TOOLS = process.env.SUBSTANTIA_TOOLS ?? 'C:\\Users\\agent\\tools';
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
const flag = (f) => args.includes(f);
const notesIdx = args.indexOf('--notes');
const notes = notesIdx >= 0 ? args[notesIdx + 1] : '';
const bump = args.find((a, i) => !a.startsWith('--') && i !== notesIdx + 1) ?? 'patch';

// 1. Version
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
if (out('git', ['tag', '-l', `v${next}`])) throw new Error(`Tag v${next} already exists.`);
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

// 2. Make sure it builds before anything is tagged
run(node, ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json']);
run(node, ['scripts/build-main.mjs']);
run(node, ['node_modules/vite/bin/vite.js', 'build']);

// 3. Commit, annotated tag (message = release notes), push
const message = notes || `Substantia v${next}`;
run('git', ['add', '-A']);
run('git', ['commit', '-m', `Release v${next}`, '-m', message]);
run('git', ['tag', '-a', `v${next}`, '-m', message]);
run('git', ['push', 'origin', 'HEAD']);
run('git', ['push', 'origin', `v${next}`]);

// 4. Publish
if (flag('--local')) {
  run(node, ['scripts/patch-builder.mjs']);
  run(node, ['node_modules/electron-builder/cli.js', '--win', '--publish', 'always', `-c.releaseInfo.releaseNotes=${message}`], {
    env: { ...process.env, GH_TOKEN: token },
  });
  console.log(`\nPublished Substantia v${next} from this PC.`);
} else {
  console.log('\nGitHub Actions is now building and publishing the release in the cloud.');
  if (!flag('--no-wait')) {
    // Give GitHub a moment to register the run started by the tag push, then follow it.
    let runId = '';
    for (let i = 0; i < 20 && !runId; i++) {
      spawnSync(node, ['-e', 'setTimeout(()=>{},3000)']);
      const list = JSON.parse(out('gh', ['run', 'list', '--workflow', 'release.yml', '--limit', '5', '--json', 'databaseId,headBranch,event']));
      runId = String(list.find((r) => r.headBranch === `v${next}`)?.databaseId ?? '');
    }
    if (runId) run('gh', ['run', 'watch', runId, '--exit-status', '--interval', '15']);
    else console.log('Could not find the workflow run; check the Actions tab on GitHub.');
  }
  console.log(`\nSubstantia v${next}: https://github.com/${pkg.build.publish[0].owner}/${pkg.build.publish[0].repo}/releases/tag/v${next}`);
}
