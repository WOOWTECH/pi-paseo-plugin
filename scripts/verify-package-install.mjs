#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { runCommand } from '../bin/install-host.mjs';

// The Pi SDK is a peer that the host provides (0.1.34-antigravity.0): Pi 1.11 warns about a host-provided package in
// "dependencies". Three installs of the packed release:
//  - git/npm, as Pi installs packages (--legacy-peer-deps): no SDK at all; the plugin still loads and reports status.
//  - below a host that has its own SDK: postinstall leaves every byte of that SDK alone, and the plugin uses it.
//  - scripts/install.sh (npm ci --include=dev from the release lock): the only layout with an SDK copy the plugin owns,
//    so the only one where the nested-package security repairs apply and are checked.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-paseo-production-install-'));
const SDK = '@earendil-works/pi-coding-agent';
const devSdkVersion = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'))).packages[`node_modules/${SDK}`].version;
const envFor = cwd => ({ ...process.env, NODE_ENV: 'production', PI_PASEO_SKIP_POSTINSTALL: '1', PI_PASEO_DISCOVERY_ONLY: '1',
  PI_CODING_AGENT_DIR: path.join(cwd, 'agent'), PI_AGENT_DATA_DIR: path.join(cwd, 'agent'), PI_PASEO_STATE_DIR: path.join(cwd, 'state'),
  PI_PASEO_RUNTIME_DIR: path.join(cwd, 'runtime'),
  // No global SDK of this machine may stand in for the one under test.
  npm_config_prefix: path.join(cwd, 'empty-global-prefix') });
function treeSha256(dir) {
  const hash = createHash('sha256');
  for (const file of fs.readdirSync(dir, { recursive: true }).sort()) {
    const full = path.join(dir, file), entry = fs.lstatSync(full);
    hash.update(file + '\0' + (entry.isSymbolicLink() ? 'l:' + fs.readlinkSync(full) : entry.isFile() ? 'f:' : 'd:') + '\0');
    if (entry.isFile()) hash.update(fs.readFileSync(full));
  }
  return hash.digest('hex');
}
// Run in a fresh Node process, from `cwd`, against the plugin at `plugin`: what Pi loads after the install.
const probe = (cwd, plugin, body) => runCommand(process.execPath, ['--input-type=module', '-e', `
  import fs from 'node:fs';
  import path from 'node:path';
  import { createRequire } from 'node:module';
  import { pathToFileURL } from 'node:url';
  const plugin = ${JSON.stringify(plugin)};
  const api = await import(pathToFileURL(path.join(plugin, 'src/host-api.mjs')).href);
  const s = await api.status();
  if (s.installed || s.daemon.running || typeof api.listModels !== 'function') process.exit(1);
  ${body}
  console.log('PRODUCTION_PACKAGE_OK');`], { cwd, env: envFor(cwd) });
const settings = cwd => { fs.mkdirSync(path.join(cwd, 'agent'), { recursive: true }); fs.writeFileSync(path.join(cwd, 'agent/settings.json'), '{"packages":[]}'); };

async function verifyWithoutSdk(archive, cwd) {
  fs.mkdirSync(cwd); settings(cwd);
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ private: true }));
  await runCommand('npm', ['install', '--omit=dev', '--legacy-peer-deps', '--no-audit', '--no-fund', archive], { cwd, env: envFor(cwd) });
  const plugin = path.join(cwd, 'node_modules/@woowtech/pi-paseo');
  if (fs.existsSync(path.join(cwd, 'node_modules', SDK)) || fs.existsSync(path.join(plugin, 'node_modules', SDK))) throw new Error('UNEXPECTED_SDK');
  const output = await probe(cwd, plugin, `
    const { packageEnabled } = await import(pathToFileURL(path.join(plugin, 'src/supervisor.mjs')).href);
    try { await packageEnabled(); process.exit(1); } catch (error) { if (error.code !== 'PI_SDK_UNAVAILABLE') process.exit(1); }`);
  if (output !== 'PRODUCTION_PACKAGE_OK') throw new Error('PRODUCTION_PACKAGE_CHECK_FAILED');
}
async function verifyBelowHost(archive, cwd) {
  fs.mkdirSync(cwd); settings(cwd);
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ private: true }));
  await runCommand('npm', ['install', '--no-audit', '--no-fund', `${SDK}@${devSdkVersion}`], { cwd, env: envFor(cwd) });
  const sdk = path.join(cwd, 'node_modules', SDK), before = treeSha256(sdk);
  // Scripts run: the plugin's postinstall (its SDK repair) sees the host's SDK above it.
  await runCommand('npm', ['install', '--omit=dev', '--legacy-peer-deps', '--no-audit', '--no-fund', archive], { cwd, env: envFor(cwd) });
  if (treeSha256(sdk) !== before) throw new Error('HOST_SDK_MODIFIED');
  const plugin = path.join(cwd, 'node_modules/@woowtech/pi-paseo');
  const output = await probe(cwd, plugin, `
    const { packageEnabled } = await import(pathToFileURL(path.join(plugin, 'src/supervisor.mjs')).href);
    if (await packageEnabled() !== false) process.exit(1);`);
  if (output !== 'PRODUCTION_PACKAGE_OK' || treeSha256(sdk) !== before) throw new Error('PRODUCTION_PACKAGE_CHECK_FAILED');
}
async function verifyOwnedCopy(archive, cwd) {
  fs.mkdirSync(cwd); settings(cwd);
  await runCommand('tar', ['-xzf', archive, '-C', cwd], { cwd, env: process.env });
  const plugin = path.join(cwd, 'package');
  fs.copyFileSync(path.join(root, 'package-lock.json'), path.join(plugin, 'package-lock.json'));
  await runCommand('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], { cwd: plugin, env: { ...envFor(cwd), NODE_ENV: 'development' } });
  const output = await probe(cwd, plugin, `
    const { ownedSdk } = await import(pathToFileURL(path.join(plugin, 'bin/repair-sdk-dependency.mjs')).href);
    const sdk = ownedSdk(plugin);
    if (sdk !== path.join(plugin, 'node_modules/${SDK}')) process.exit(1);
    const req = createRequire(path.join(plugin, 'package.json'));
    const sr = createRequire(path.join(sdk, 'package.json'));
    const br = createRequire(sr.resolve('minimatch'));
    if (JSON.parse(fs.readFileSync(br.resolve('brace-expansion/package.json'))).version !== '5.0.12' ||
        sr('minimatch').braceExpand('{a,b}').join() !== 'a,b') process.exit(1);
    for (const [name, major, minor, patch] of [['cross-spawn', 7, 1, 2], ['ws', 8, 23, 0]]) {
      const v = JSON.parse(fs.readFileSync(sr.resolve(name + '/package.json'))).version.split('.').map(Number);
      if (v[0] !== major || v[1] < minor || (v[1] === minor && v[2] < patch)) process.exit(1);
    }
    const mv = JSON.parse(fs.readFileSync(sr.resolve('minimatch/package.json'))).version.split('.').map(Number);
    if (mv[0] < 11 || (mv[0] === 11 && mv[1] === 0 && mv[2] < 8) ||
        sr('minimatch').minimatch('extensions/keep.ts', 'extensions/*.ts') !== true) process.exit(1);
    const managerFile = path.join(sdk, 'dist/core/package-manager.js');
    if (!fs.statSync(managerFile).isFile() || fs.realpathSync(managerFile) !== managerFile) process.exit(1);
    const manager = createRequire(managerFile);
    const checker = path.join(sdk, 'dist/utils/version-check.js');
    if (!fs.statSync(checker).isFile() || createRequire(checker).resolve('semver') !== manager.resolve('semver')) process.exit(1);
    const loaded = path.dirname(manager.resolve('semver/package.json'));
    if (manager.resolve('semver') !== path.join(loaded, 'index.js')) process.exit(1);
    const source = path.dirname(req.resolve('semver/package.json'));
    const js = dir => fs.readdirSync(dir, {recursive: true}).filter(f => f.endsWith('.js')).sort();
    const expected = js(source);
    if (!expected.length || JSON.stringify(js(loaded)) !== JSON.stringify(expected)) process.exit(1);
    for (const file of expected) {
      if (!fs.readFileSync(path.join(loaded, file)).equals(fs.readFileSync(path.join(source, file)))) process.exit(1);
    }
    if (req('semver/package.json').version !== '7.8.6' || manager('semver/package.json').version !== '7.8.6' ||
        manager('semver').maxSatisfying(['1.0.0', '1.2.3', '2.0.0'], '^1.0.0') !== '1.2.3') process.exit(1);
    const { packageEnabled } = await import(pathToFileURL(path.join(plugin, 'src/supervisor.mjs')).href);
    if (await packageEnabled() !== false) process.exit(1);`);
  if (output !== 'PRODUCTION_PACKAGE_OK') throw new Error('PRODUCTION_PACKAGE_CHECK_FAILED');
}
const checks = {};
try {
  const [pack] = JSON.parse(await runCommand('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', temp], { cwd: root, env: process.env }));
  const archive = path.join(temp, pack.filename);
  const manifest = JSON.parse(await runCommand('tar', ['-xzOf', archive, 'package/package.json'], { cwd: temp, env: process.env }));
  if (manifest.dependencies?.[SDK] || manifest.optionalDependencies?.[SDK] || manifest.peerDependencies?.[SDK] !== '*') throw new Error('SDK_NOT_A_PEER');
  await verifyWithoutSdk(archive, path.join(temp, 'no-sdk')); checks.withoutSdk = 'passed';
  await verifyBelowHost(archive, path.join(temp, 'host')); checks.hostSdkUntouched = 'passed';
  await verifyOwnedCopy(archive, path.join(temp, 'owned')); checks.ownedSdkRepaired = 'passed';
  console.log(JSON.stringify({ passed: true, installation: 'production-without-dev-dependencies', checks, daemonStarted: false }));
} catch (error) {
  console.error(JSON.stringify({ passed: false, code: /^[A-Z][A-Z_]+$/.test(error?.message) ? error.message : 'PRODUCTION_PACKAGE_CHECK_FAILED', checks }));
  process.exitCode = 1;
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
