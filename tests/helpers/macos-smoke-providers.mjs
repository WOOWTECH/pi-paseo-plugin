import assert from 'node:assert/strict';

// Daemon status omits enabled in Paseo 0.18.1; check its persisted configuration
// rather than treating the status adapter's default as an observed setting.
export function assertUnavailableProviders(providers, config) {
  const configured = config.agents?.providers || {};
  for (const name of ['claude', 'codex', 'pi']) {
    assert.equal(configured[name]?.enabled, false, `${name} fixture must remain disabled`);
  }
  assert.notEqual(configured.antigravity?.enabled, false, 'Antigravity must keep its upstream default');
  const matches = providers.filter(row => row.provider === 'antigravity');
  assert.equal(matches.length, 1, 'expected exactly one Antigravity provider');
  assert.equal(matches[0].status, 'unavailable', 'Antigravity without agy must be unavailable');
}
