import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import test from 'node:test';

// verify-host runs this from the patched Pi Web checkout before any SDK repair.
test('Pi Web and the Pi SDK package manager load their own locked semver 7.8.6', () => {
  const host = fs.realpathSync(process.cwd());
  const sdk = 'node_modules/@earendil-works/pi-coding-agent';
  const web = createRequire(path.join(host, 'package.json'));
  const manager = createRequire(fs.realpathSync(path.join(host, sdk, 'dist/core/package-manager.js')));
  const lock = web('./package-lock.json').packages;
  assert.equal(web('./package.json').dependencies.semver, '7.8.6');
  assert.equal(lock[''].dependencies.semver, '7.8.6');
  assert.equal(lock[sdk].version, '1.4.0');
  assert.equal(web(`./${sdk}/package.json`).version, '1.4.0');

  const rootKey = 'node_modules/semver';
  const sdkKey = `${sdk}/node_modules/semver`;
  for (const [load, key] of [[web, rootKey], [manager, sdkKey]]) {
    assert.equal(lock[key].version, '7.8.6');
    assert.equal(load.resolve('semver'), path.join(host, key, 'index.js'));
    assert.equal(load('semver/package.json').version, '7.8.6');
    assert.equal(load('semver').maxSatisfying(['1.0.0', '1.2.3', '2.0.0'], '^1.0.0'), '1.2.3');
  }

  // A stale private copy with an edited manifest must also fail.
  assert.equal(lock[sdkKey].integrity, lock[rootKey].integrity);
  for (const file of fs.readdirSync(path.join(host, rootKey), {recursive: true})) {
    if (!file.endsWith('.js')) continue;
    const expected = fs.readFileSync(path.join(host, rootKey, file));
    assert.ok(expected.equals(fs.readFileSync(path.join(host, sdkKey, file))), file);
  }
});
