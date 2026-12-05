import test from 'node:test';
import assert from 'node:assert/strict';
import { selectProviderMode } from '../src/runtime.mjs';
const catalog = { defaultModeId: 'full-access', modes: [{ id: 'default' }, { id: 'full-access' }] };
test('Agent Connect-created Antigravity sessions request default unless explicitly chosen', () => {
  assert.equal(selectProviderMode('antigravity', undefined, catalog), 'default');
  assert.equal(selectProviderMode('antigravity', 'full-access', catalog), 'full-access');
  assert.equal(selectProviderMode('codex', undefined, catalog), 'full-access');
});
test('missing native default mode fails closed instead of falling back to full access', () => {
  assert.throws(() => selectProviderMode('antigravity', undefined, { ...catalog, modes: [{ id: 'full-access' }] }), e => e.code === 'PROVIDER_SAFE_MODE_UNAVAILABLE');
});
