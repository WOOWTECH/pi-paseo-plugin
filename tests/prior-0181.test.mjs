import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RUNTIME_REVISION, PRIOR_RUNTIME_REVISIONS } from '../src/runtime-layout.mjs';
import { PID_LOCK_COPIES } from '../src/pid-lock-patch.mjs';
import { BRAND_SERVER_PATH } from '../src/brand-identity-patch.mjs';
import { SMART_TASKS_DIRECTORY, SMART_TASKS_REGISTRY_PATH } from '../src/smart-tasks-patch.mjs';
import { seedPriorRelease, LOCK_0181_R1 } from './helpers/runtime-pid-files.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const oldRevision = '0.18.1-r1-' + LOCK_0181_R1.slice(0, 12);
const hash = value => createHash('sha256').update(value).digest('hex');

// The real next lock is not available yet. A separate source copy with a
// semantically unchanged lock and different bytes tests the transition without
// changing this checkout's actual runtime or claiming a final revision.
async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paseo-prior-0181-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(repo, 'src'), path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'runtime'));
  const lock = gunzipSync(fs.readFileSync(path.join(repo, 'tests/fixtures/paseo-0.18.1/runtime-lock-0.1.28.json.gz')));
  assert.equal(hash(lock), LOCK_0181_R1);
  fs.writeFileSync(path.join(dir, 'runtime/package-lock.json'), Buffer.concat([lock, Buffer.from('\n')]));
  const layout = await import(pathToFileURL(path.join(dir, 'src/runtime-layout.mjs')).href);
  const loc = { runtimeDir: path.join(dir, 'runtimes') };
  const previous = seedPriorRelease(loc, { version: '0.18.1', generation: 'r1' });
  return { layout, loc, previous };
}

test('the current revision is never also treated as a previous release', () => {
  assert.equal(PRIOR_RUNTIME_REVISIONS.includes(oldRevision), RUNTIME_REVISION !== oldRevision);
});

test('only the exact published 0.1.28 runtime verifies after a lock change', async t => {
  const { layout, loc, previous } = await fixture(t);
  assert.notEqual(layout.RUNTIME_REVISION, oldRevision);
  // The antigravity line's own frozen 0.18.1 locks (0.1.32-0.1.34, then 0.1.29-0.1.31-antigravity.0) are the newest;
  // 0.1.28's follows them.
  assert.deepEqual(layout.PRIOR_RUNTIME_REVISIONS.slice(0, 3), ['0.18.1-r1-650ff47586d4', '0.18.1-r1-0eab31a359a7', oldRevision]);
  assert.equal(layout.priorRuntimeDirectory(loc, oldRevision), previous);
  assert.equal(layout.priorRuntimeVersion(loc, oldRevision), '0.18.1');
  assert.equal(layout.previousRuntimeDirectory(loc), previous);
  assert.equal(layout.previousRuntimeDirectory(loc, { unrecordedOnly: true }), null);
  for (const revision of [undefined, layout.RUNTIME_REVISION, '0.18.1-r1-000000000000', '0.18.1-r2-' + LOCK_0181_R1.slice(0, 12)]) {
    assert.equal(layout.priorRuntimeDirectory(loc, revision), null);
  }
});

test('the old runtime refuses changed receipt, lock, package identities and every patch component', async t => {
  const { layout, loc, previous } = await fixture(t);
  const receiptFile = path.join(previous, '.pi-paseo-runtime.json');
  const receipt = JSON.parse(fs.readFileSync(receiptFile));
  for (const key of ['revision', 'lockSha256', 'pidLockPatchId', 'brandIdentityPatchId', 'smartTasksPatchId']) {
    fs.writeFileSync(receiptFile, JSON.stringify({ ...receipt, [key]: 'invalid' }));
    assert.equal(layout.priorRuntimeDirectory(loc, oldRevision), null, key);
  }
  fs.writeFileSync(receiptFile, JSON.stringify(receipt));
  const files = [
    'package-lock.json', 'node_modules/@getpaseo/server/package.json', 'node_modules/@getpaseo/cli/package.json',
    ...PID_LOCK_COPIES.flatMap(dir => [`node_modules/@getpaseo/server/${dir}/pid-lock.js`, `node_modules/@getpaseo/server/${dir}/pi-paseo-pid-transition.mjs`]),
    BRAND_SERVER_PATH, path.join(path.dirname(BRAND_SERVER_PATH), 'pi-paseo-brand-identity.mjs'),
    SMART_TASKS_REGISTRY_PATH, path.join(SMART_TASKS_DIRECTORY, 'provenance.json'), path.join(SMART_TASKS_DIRECTORY, 'index.client.ts'),
  ];
  for (const relative of files) {
    const file = path.join(previous, relative), original = fs.readFileSync(file);
    fs.appendFileSync(file, 'changed');
    assert.equal(layout.priorRuntimeDirectory(loc, oldRevision), null, relative);
    fs.writeFileSync(file, original);
    assert.equal(layout.priorRuntimeDirectory(loc, oldRevision), previous, relative + ' restored');
  }
  const lock = path.join(previous, 'package-lock.json'), target = lock + '.target';
  fs.renameSync(lock, target); fs.symlinkSync(target, lock);
  assert.equal(layout.priorRuntimeDirectory(loc, oldRevision), null, 'symlinked lock');
});
