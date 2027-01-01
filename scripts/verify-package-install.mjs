#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand } from '../bin/install-host.mjs';

// The packed archive, installed the ways a production host gets it. Since 0.1.30 the Pi SDK is a peer dependency that
// the host provides, so there are three layouts:
//   pi-install  `npm install --legacy-peer-deps` into an empty consumer, as `pi install` does: no SDK is installed, and
//               the package still loads, reports status and runs its postinstall.
//   host-sdk    the same install into a consumer that already has the SDK (a host): the host's SDK files are not changed,
//               and the supervisor finds that SDK.
//   owned-sdk   the package as its own npm project with its development dependencies (`npm install --include=dev` in the
//               extracted archive, like a git checkout or scripts/install.sh): the SDK is inside the package's own
//               node_modules, and postinstall repairs that copy (the nested security checks below).
const SDK = '@earendil-works/pi-coding-agent';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-paseo-production-install-'));
// npm root -g must not find a pi CLI that happens to be installed on this machine.
const emptyPrefix = path.join(temp, 'empty-global-prefix');
fs.mkdirSync(path.join(emptyPrefix, 'lib/node_modules'), { recursive: true });
let stage = 'pack';
const environment = cwd => ({ ...process.env, NODE_ENV: 'production', PI_PASEO_SKIP_POSTINSTALL: '1',
  PI_PASEO_DISCOVERY_ONLY: '1', PI_CODING_AGENT_DIR: path.join(cwd, 'agent'),
  PI_AGENT_DATA_DIR: path.join(cwd, 'agent'), PI_PASEO_STATE_DIR: path.join(cwd, 'state'),
  PI_PASEO_RUNTIME_DIR: path.join(cwd, 'runtime'), npm_config_prefix: emptyPrefix, PI_PASEO_SDK_ROOT: '' });
const npmInstall = (cwd, args) => runCommand('npm', ['install', '--no-audit', '--no-fund', ...args], { cwd, env: environment(cwd) });
const node = (cwd, script, env = {}) => runCommand(process.execPath, ['--input-type=module', '-e', script], { cwd, env: { ...environment(cwd), ...env } });
// Every file, link and mode below dir.
function tree(dir) {
  const hash = crypto.createHash('sha256');
  for (const name of fs.readdirSync(dir, { recursive: true }).map(String).sort()) {
    const file = path.join(dir, name), entry = fs.lstatSync(file);
    hash.update(name + '\0' + entry.mode + '\0');
    if (entry.isSymbolicLink()) hash.update(fs.readlinkSync(file));
    else if (entry.isFile()) hash.update(fs.readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}
function sdkCopies(dir) {
  return fs.readdirSync(dir, { recursive: true }).map(String)
    .filter(name => name.split(path.sep).slice(-2).join('/') === SDK && fs.existsSync(path.join(dir, name, 'package.json')));
}
const loads = plugin => `
  import path from 'node:path';
  import { pathToFileURL } from 'node:url';
  const plugin = ${JSON.stringify(plugin)};
  const load = file => import(pathToFileURL(path.join(plugin, file)).href);
  const api = await load('src/host-api.mjs');
  const s = await api.status();
  if (s.installed || s.daemon.running || typeof api.listModels !== 'function') process.exit(1);
  const { repairSdkDependency } = await load('bin/repair-sdk-dependency.mjs');
  const supervisor = await load('src/supervisor.mjs');
  let sdk;
  try { sdk = await supervisor.piSdk(); } catch (error) { if (error.code !== 'PI_SDK_UNAVAILABLE') throw error; }
  console.log(JSON.stringify({ repair: repairSdkDependency(plugin), sdk: sdk ? typeof sdk.DefaultPackageManager : null }));`;

async function piInstall(archive) {
  stage = 'pi-install';
  const cwd = path.join(temp, 'pi-install');
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ private: true }));
  await npmInstall(cwd, ['--omit=dev', '--legacy-peer-deps', archive]);
  if (sdkCopies(path.join(cwd, 'node_modules')).length) throw new Error('an SDK was installed');
  const plugin = path.join(cwd, 'node_modules/@woowtech/pi-paseo');
  for (const action of ['postinstall', 'status', 'diagnose']) {
    await runCommand(process.execPath, [path.join(plugin, 'bin/cli.mjs'), action], { cwd, env: environment(cwd) });
  }
  const result = JSON.parse(await node(cwd, loads(plugin)));
  if (!result.repair.skipped || result.sdk !== null) throw new Error('unexpected SDK in pi-install');
  return { plugin, cwd };
}

async function hostSdk(archive, piInstalled) {
  stage = 'host-sdk';
  const cwd = path.join(temp, 'host-sdk');
  fs.mkdirSync(cwd);
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'))).packages[`node_modules/${SDK}`].version;
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ private: true, dependencies: { [SDK]: lock } }));
  await npmInstall(cwd, ['--omit=dev', '--legacy-peer-deps']);
  const host = path.join(cwd, 'node_modules', SDK), before = tree(host);
  await npmInstall(cwd, ['--omit=dev', '--legacy-peer-deps', archive]);
  const plugin = path.join(cwd, 'node_modules/@woowtech/pi-paseo');
  await runCommand(process.execPath, [path.join(plugin, 'bin/cli.mjs'), 'postinstall'], { cwd, env: environment(cwd) });
  const result = JSON.parse(await node(cwd, loads(plugin)));
  if (!result.repair.skipped || result.sdk !== 'function') throw new Error('host SDK not used as it is');
  if (tree(host) !== before) throw new Error('the host SDK changed');
  // The pi-install layout has no SDK of its own: a supervisor started by a host finds the host's.
  const viaEnv = JSON.parse(await node(piInstalled.cwd, loads(piInstalled.plugin), { PI_PASEO_SDK_ROOT: host }));
  if (viaEnv.sdk !== 'function') throw new Error('PI_PASEO_SDK_ROOT not used');
  if (tree(host) !== before) throw new Error('the host SDK changed');
}

async function ownedSdk(archive) {
  stage = 'owned-sdk';
  const cwd = path.join(temp, 'owned-sdk');
  fs.mkdirSync(cwd);
  await runCommand('tar', ['-xzf', archive, '-C', cwd, '--strip-components=1']);
  const env = environment(cwd);
  // npm can prune a copy outside its dependency graph on a no-op re-install.
  // Use a fresh Node process to observe what Pi loads after each install.
  for (let attempt = 0; attempt < 2; attempt++) {
    await npmInstall(cwd, ['--include=dev']);
    const sdk = path.join(cwd, 'node_modules', SDK);
    if (!fs.lstatSync(sdk).isDirectory()) throw new Error('no owned SDK copy');
    const output = await runCommand(process.execPath, ['--input-type=module', '-e',
      `
      import { createRequire } from 'node:module';
      import fs from 'node:fs';
      import path from 'node:path';
      const cwd = ${JSON.stringify(cwd)};
      const { repairSdkDependency, ownedSdk } = await import(path.join(cwd, 'bin/repair-sdk-dependency.mjs'));
      if (ownedSdk(cwd) !== path.join(cwd, 'node_modules/${SDK}') || !repairSdkDependency(cwd).patched) process.exit(1);
      const api = await import(path.join(cwd, 'src/host-api.mjs'));
      const s = await api.status();
      if (s.installed || s.daemon.running || typeof api.listModels !== 'function') process.exit(1);
      const req = createRequire(path.join(cwd, 'package.json'));
      const sdk = path.join(cwd, 'node_modules/${SDK}');
      const sr = createRequire(path.join(sdk, 'package.json'));
      const br = createRequire(sr.resolve('minimatch'));
      if (JSON.parse(fs.readFileSync(br.resolve('brace-expansion/package.json'))).version !== '5.1.6' ||
          sr('minimatch').braceExpand('{a,b}').join() !== 'a,b') process.exit(1);
      for (const [name, major, minor, patch] of [['cross-spawn', 7, 1, 2], ['ws', 8, 23, 4]]) {
        const v = JSON.parse(fs.readFileSync(sr.resolve(name + '/package.json'))).version.split('.').map(Number);
        if (v[0] !== major || v[1] < minor || (v[1] === minor && v[2] < patch)) process.exit(1);
      }
      const mv = JSON.parse(fs.readFileSync(sr.resolve('minimatch/package.json'))).version.split('.').map(Number);
      if (mv[0] < 11 || (mv[0] === 11 && mv[1] === 0 && mv[2] < 25) ||
          sr('minimatch').minimatch('extensions/keep.ts', 'extensions/*.ts') !== true) process.exit(1);
      // Without a lockfile npm can select a newer Pi SDK than the development lock.
      const managerFile = path.join(sdk, 'dist/core/package-manager.js');
      if (!fs.statSync(managerFile).isFile() || fs.realpathSync(managerFile) !== managerFile) process.exit(1);
      const manager = createRequire(managerFile);
      const checker = path.join(sdk, 'dist/utils/version-check.js');
      if (!fs.statSync(checker).isFile() || createRequire(checker).resolve('semver') !== manager.resolve('semver')) process.exit(1);
      const loaded = path.dirname(manager.resolve('semver/package.json'));
      if (manager.resolve('semver') !== path.join(loaded, 'index.js')) process.exit(1);
      if (manager('semver/package.json').version === '7.8.6') {
        const source = path.dirname(req.resolve('semver/package.json'));
        const js = dir => fs.readdirSync(dir, {recursive: true}).filter(f => f.endsWith('.js')).sort();
        const expected = js(source);
        if (!expected.length || JSON.stringify(js(loaded)) !== JSON.stringify(expected)) process.exit(1);
        for (const file of expected) {
          if (!fs.readFileSync(path.join(loaded, file)).equals(fs.readFileSync(path.join(source, file)))) process.exit(1);
        }
      }
      if (req('semver/package.json').version !== '7.8.6' ||
          !req('semver').satisfies(manager('semver/package.json').version, '^7.8.6') ||
          manager('semver').maxSatisfying(['1.0.0', '1.2.3', '2.0.0'], '^1.0.0') !== '1.2.3') process.exit(1);
      console.log('PRODUCTION_PACKAGE_OK');`], { cwd, env });
    if (output !== 'PRODUCTION_PACKAGE_OK') throw new Error('PRODUCTION_PACKAGE_CHECK_FAILED');
  }
}
try {
  const [pack] = JSON.parse(await runCommand('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', temp], { cwd: root, env: process.env }));
  const archive = path.join(temp, pack.filename);
  const piInstalled = await piInstall(archive);
  await hostSdk(archive, piInstalled);
  await ownedSdk(archive);
  console.log(JSON.stringify({ passed: true, installation: 'packed-archive',
    layouts: ['pi-install', 'host-sdk', 'owned-sdk'], hostSdkUnchanged: true, daemonStarted: false }));
} catch {
  console.error(JSON.stringify({ passed: false, code: 'PRODUCTION_PACKAGE_CHECK_FAILED', stage }));
  process.exitCode = 1;
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
