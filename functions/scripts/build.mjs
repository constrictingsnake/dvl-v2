// Bundles the Functions into dist/, which is what firebase.json deploys.
// Cloud Build can't resolve pnpm's `workspace:*` deps, so @dvl/* code is inlined
// here and dist/ gets its own package.json listing only the real npm deps.
import { build } from 'esbuild';
import { copyFile, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(await readFile(`${root}/package.json`, 'utf8'));

await rm(`${root}/dist`, { recursive: true, force: true });

const { metafile } = await build({
  entryPoints: [`${root}/src/index.ts`],
  outfile: `${root}/dist/index.js`,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: true,
  metafile: true,
  external: ['firebase-admin', 'firebase-admin/*', 'firebase-functions', 'firebase-functions/*'],
});

// Only our own source belongs in the bundle. A node_modules input means shared
// code was imported through a package index and dragged in the web SDK.
const leaked = Object.keys(metafile.inputs).filter((path) => path.includes('node_modules'));
if (leaked.length > 0) throw new Error(`unexpected bundled deps:\n${leaked.join('\n')}`);

await writeFile(
  `${root}/dist/package.json`,
  JSON.stringify(
    {
      name: 'dvl-functions',
      private: true,
      main: 'index.js',
      engines: pkg.engines,
      dependencies: pkg.dependencies,
    },
    null,
    2,
  ),
);

// The Firebase CLI looks for the Functions SDK in <source>/node_modules only.
// firebase.json excludes the link on deploy; Cloud Build installs its own.
await symlink('../node_modules', `${root}/dist/node_modules`, 'dir');

// Local emulator secrets (gitignored; firebase.json excludes *.local on deploy).
if (existsSync(`${root}/.secret.local`)) {
  await copyFile(`${root}/.secret.local`, `${root}/dist/.secret.local`);
}
