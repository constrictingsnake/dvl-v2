// Run the poller in the background on this Mac (a launchd agent).
//   pnpm poller:start | poller:stop | poller:status
import { build } from 'esbuild';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { fileURLToPath } from 'node:url';

const LABEL = 'com.dvl.poller';
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const bundle = `${root}/.local/poller.mjs`;
const plist = `${homedir()}/Library/LaunchAgents/${LABEL}.plist`;
const logFile = `${homedir()}/Library/Logs/dvl-poller.log`;
const domain = `gui/${userInfo().uid}`;
const isLoaded = () => spawnSync('launchctl', ['print', `${domain}/${LABEL}`]).status === 0;

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const plistText = () => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>${[process.execPath, bundle, root].map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(logFile)}</string>
</dict>
</plist>
`;

const buildBundle = () =>
  build({
    entryPoints: [`${root}/src/local.ts`],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: ['firebase-admin/*'],
  });

function stop() {
  if (isLoaded()) execFileSync('launchctl', ['bootout', `${domain}/${LABEL}`]);
  rmSync(plist, { force: true });
}

const command = process.argv[2];
if (command === 'build') {
  await buildBundle();
} else if (command === 'start') {
  const key = `${root}/.service-account.local`;
  if (!existsSync(key)) throw new Error(`missing ${key}`);
  chmodSync(key, 0o600);
  stop();
  await buildBundle();
  // One check in the foreground first, so a bad key fails here, not in a log.
  execFileSync(process.execPath, [bundle, root, '--once'], { stdio: 'inherit' });
  writeFileSync(plist, plistText());
  execFileSync('launchctl', ['bootstrap', domain, plist]);
  console.log(`Poller running in the background. Log: ${logFile}`);
} else if (command === 'stop') {
  stop();
  console.log('Poller stopped.');
} else if (command === 'status') {
  console.log(isLoaded() ? 'running' : 'not running');
  if (existsSync(logFile)) {
    console.log(readFileSync(logFile, 'utf8').trim().split('\n').slice(-10).join('\n'));
  }
} else if (command === 'plist') {
  process.stdout.write(plistText());
} else {
  throw new Error('usage: local-poller.mjs start | stop | status');
}
