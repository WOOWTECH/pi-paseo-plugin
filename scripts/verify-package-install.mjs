#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand } from '../bin/install-host.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-paseo-production-install-'));
async function verifyInstall(archive, cwd, parentPin) {
  fs.mkdirSync(cwd);
  const dependencies = parentPin ? {semver: parentPin} : {};
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({private: true, dependencies}));
  const env = { ...process.env, NODE_ENV: 'production', VERIFY_PARENT_PIN: parentPin, PI_PASEO_SKIP_POSTINSTALL: '1',
    PI_PASEO_DISCOVERY_ONLY: '1', PI_CODING_AGENT_DIR: path.join(cwd, 'agent'),
    PI_AGENT_DATA_DIR: path.join(cwd, 'agent'), PI_PASEO_STATE_DIR: path.join(cwd, 'state'),
    PI_PASEO_RUNTIME_DIR: path.join(cwd, 'runtime') };
  // npm can prune a copy outside its dependency graph on a no-op re-install.
  // Use a fresh Node process to observe what Pi loads after each install.
  for (let attempt = 0; attempt < (parentPin ? 2 : 1); attempt++) {
    // Run postinstall with its opt-out: module imports still exercise runtime peers.
    await runCommand('npm', ['install', '--omit=dev', '--legacy-peer-deps', '--no-audit', '--no-fund', archive], { cwd, env });
    const output = await runCommand(process.execPath, ['--input-type=module', '-e',
      `
      import { createRequire } from 'node:module';
      import fs from 'node:fs';
      import path from 'node:path';
      const api = await import('@woowtech/pi-paseo/host-api');
      const s = await api.status();
      if (s.installed || s.daemon.running || typeof api.listModels !== 'function') process.exit(1);
      const req = createRequire(import.meta.resolve('@woowtech/pi-paseo/host-api'));
      const sdk = req.resolve.paths('@earendil-works/pi-coding-agent')
        .map(p => path.join(p, '@earendil-works/pi-coding-agent'))
        .find(p => fs.existsSync(path.join(p, 'package.json')));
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
      // A consumer install can select a newer Pi SDK than the development lock.
      const managerFile = path.join(sdk, 'dist/core/package-manager.js');
      if (!fs.statSync(managerFile).isFile() || fs.realpathSync(managerFile) !== managerFile) process.exit(1);
      const manager = createRequire(managerFile);
      const checker = path.join(sdk, 'dist/utils/version-check.js');
      if (!fs.statSync(checker).isFile() || createRequire(checker).resolve('semver') !== manager.resolve('semver')) process.exit(1);
      const pin = process.env.VERIFY_PARENT_PIN;
      if (pin && createRequire(import.meta.url)('semver/package.json').version !== pin) process.exit(1);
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
  await verifyInstall(archive, path.join(temp, 'empty'), '');
  await verifyInstall(archive, path.join(temp, 'pinned'), '7.8.5');
  console.log(JSON.stringify({ passed: true, installation: 'production-without-dev-dependencies', daemonStarted: false }));
} catch {
  console.error(JSON.stringify({ passed: false, code: 'PRODUCTION_PACKAGE_CHECK_FAILED' }));
  process.exitCode = 1;
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
