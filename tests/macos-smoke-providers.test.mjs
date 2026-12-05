import test from 'node:test';
import assert from 'node:assert/strict';
import {assertUnavailableProviders} from './helpers/macos-smoke-providers.mjs';

const valid = () => ({
  providers: [{provider:'antigravity', status:'unavailable'}],
  config: {agents:{providers:Object.fromEntries(['claude','codex','pi'].map(p => [p,{enabled:false}]))}},
});

test('macOS provider assertions require all three disabled and missing agy unavailable', () => {
  const check = ({providers, config}) => assertUnavailableProviders(providers, config);
  assert.doesNotThrow(() => check(valid()));
  for (const name of ['claude', 'codex', 'pi']) {
    const fixture = valid(); fixture.config.agents.providers[name].enabled = true;
    assert.throws(() => check(fixture));
    delete fixture.config.agents.providers[name];
    assert.throws(() => check(fixture));
  }
  const disabled = valid(); disabled.config.agents.providers.antigravity = {enabled:false};
  assert.throws(() => check(disabled));
  for (const status of ['ready', 'loading']) {
    const fixture = valid(); fixture.providers[0].status = status;
    assert.throws(() => check(fixture));
  }
  const missing = valid(); missing.providers = []; assert.throws(() => check(missing));
  const duplicate = valid(); duplicate.providers.push(duplicate.providers[0]); assert.throws(() => check(duplicate));
});
