import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import test from 'node:test';

// verify-host runs this from the patched Pi Web checkout before any SDK repair.
// Pi SDK 1.12.0 (Pi Web 0.26.1) ships no npm-shrinkwrap.json and declares semver 7.8.6 exactly (1.11.0 in Pi Web 0.25.0
// declared 7.8.5); the host lock's root semver 7.8.6 plus its override make npm give the SDK the root copy. A private copy, if a lock ever adds one,
// must be the same 7.8.6 bytes.
test('Pi Web and the Pi SDK package manager load their own locked semver 7.8.6', () => {
  const host = fs.realpathSync(process.cwd());
  const sdk = 'node_modules/@earendil-works/pi-coding-agent';
  const web = createRequire(path.join(host, 'package.json'));
  const manager = createRequire(fs.realpathSync(path.join(host, sdk, 'dist/core/package-manager.js')));
  const lock = web('./package-lock.json').packages;
  assert.equal(web('./package.json').dependencies.semver, '7.8.6');
  assert.equal(lock[''].dependencies.semver, '7.8.6');
  assert.equal(lock[sdk].version, '1.12.0');
  assert.equal(web(`./${sdk}/package.json`).version, '1.12.0');

  const rootKey = 'node_modules/semver';
  const sdkKey = `${sdk}/node_modules/semver`;
  const managerKey = lock[sdkKey] ? sdkKey : rootKey;
  for (const [load, key] of [[web, rootKey], [manager, managerKey]]) {
    assert.equal(lock[key].version, '7.8.6');
    assert.equal(fs.realpathSync(load.resolve('semver')), fs.realpathSync(path.join(host, key, 'index.js')));
    assert.equal(load('semver/package.json').version, '7.8.6');
    assert.equal(load('semver').maxSatisfying(['1.0.0', '1.2.3', '2.0.0'], '^1.0.0'), '1.2.3');
  }
  // No other semver below the SDK may be locked at 7.8.5.
  for (const [key, entry] of Object.entries(lock)) if (key.endsWith('/node_modules/semver') && key.startsWith(`${sdk}/`)) assert.equal(entry.version, '7.8.6', key);

  // A stale private copy with an edited manifest must also fail.
  if (managerKey === sdkKey) {
    assert.equal(lock[sdkKey].integrity, lock[rootKey].integrity);
    for (const file of fs.readdirSync(path.join(host, rootKey), {recursive: true})) {
      if (!file.endsWith('.js')) continue;
      const expected = fs.readFileSync(path.join(host, rootKey, file));
      assert.ok(expected.equals(fs.readFileSync(path.join(host, sdkKey, file))), file);
    }
  }
});
