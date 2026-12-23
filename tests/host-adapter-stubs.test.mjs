import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The Pi Web host's lib/paseo-name.test.mjs (added by host/adapter.patch) runs this package's src/host-api.mjs and
// src/runtime.mjs, activate() included, in a VM with stubs for some of their modules. That patch is frozen (its sha256
// pairs this package with the Omnigent and Native releases), so the package has to keep working with those stubs: a
// name runtime.mjs needs from a stubbed module that the stub does not provide is undefined there (0.1.29 used
// PROVIDER_PACKAGES from provider-launchers). CI's host job runs it with a full Pi Web checkout; this runs the same test
// file on its own (it needs only node and typescript), so `npm test` catches that first.
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function addedFile(patch, file) {
  const start = patch.indexOf(`+++ b/${file}\n`);
  assert.notEqual(start, -1, `${file} is in host/adapter.patch`);
  const lines = [];
  for (const line of patch.slice(patch.indexOf('\n', start) + 1).split('\n')) {
    if (line.startsWith('diff --git ')) break;
    if (line.startsWith('+')) lines.push(line.slice(1));
    else assert.ok(line.startsWith('@@') || line === '' || line === '\\ No newline at end of file', `${file} is a new file in the patch`);
  }
  return lines.join('\n') + '\n';
}

test('the host adapter\'s paseo-name test, which runs activate() with its own module stubs, passes against this package', t => {
  const patch = fs.readFileSync(path.join(root, 'host/adapter.patch'), 'utf8');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-paseo-host-stubs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'lib'));
  fs.writeFileSync(path.join(dir, 'lib/paseo-name.test.mjs'), addedFile(patch, 'lib/paseo-name.test.mjs'));
  // Its `import ts from "typescript"` resolves from the host checkout; here this package's own typescript.
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  // Without NODE_TEST_CONTEXT, which would make that `node --test` a child reporter of this one.
  const { NODE_TEST_CONTEXT: _parent, ...env } = process.env;
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', 'lib/paseo-name.test.mjs'], {
    cwd: dir, encoding: 'utf8', timeout: 120000, env: { ...env, PI_PASEO_PLUGIN_ROOT: root, NODE_OPTIONS: '' },
  });
  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /^# pass 1$/m, output.slice(-4000));
  assert.match(output, /^# fail 0$/m, output.slice(-4000));
  assert.equal(result.status, 0);
});
