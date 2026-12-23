// Pins validated on a test host, checked against https://registry.npmjs.org before shipping.
// Its own module: runtime.mjs reads it directly, so the Pi Web host's tests, which stub provider-launchers.mjs with only
// resolveProviderLaunchers and configureProviders (host/adapter.patch, frozen), still run runtime.mjs.
export const PROVIDER_PACKAGES = Object.freeze({
  claude: Object.freeze({ name: '@anthropic-ai/claude-code', version: '2.1.270' }),
  codex: Object.freeze({ name: '@openai/codex', version: '0.162.1' }),
  pi: Object.freeze({ name: '@earendil-works/pi-coding-agent', version: '1.0.0' }),
});
